import "server-only";

import { getVercelOidcToken } from "@vercel/oidc";
import { ExternalAccountClient } from "google-auth-library";
import { WorkbookUnavailableError } from "@/lib/excel/repository";
import { refreshGoogleSheetsAccessToken, type GoogleSheetsOAuthConfig } from "./oauth";

const SPREADSHEET_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SERVICE_ACCOUNT_PROJECT = "lacc-it-support-sheets";

type WorkloadIdentityConfig = {
  projectId: string;
  projectNumber: string;
  poolId: string;
  providerId: string;
  serviceAccountEmail: string;
};

type AuthClient = { getAccessToken(): Promise<{ token?: string | null }> };
type Token = { value: string; expiresAt: number };

export type GoogleSheetsAuthDependencies = {
  env?: Record<string, string | undefined>;
  refreshOAuth?: (config?: GoogleSheetsOAuthConfig) => Promise<{ accessToken: string; expiresInSeconds: number }>;
  createFederatedClient?: (config: WorkloadIdentityConfig, scopes: string[]) => AuthClient;
  logger?: (event: string, fields: Record<string, string>) => void;
};

function workloadIdentityConfig(env: Record<string, string | undefined>): WorkloadIdentityConfig {
  const config: WorkloadIdentityConfig = {
    projectId: env.GCP_PROJECT_ID ?? "",
    projectNumber: env.GCP_PROJECT_NUMBER ?? "",
    poolId: env.GCP_WORKLOAD_IDENTITY_POOL_ID ?? "",
    providerId: env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID ?? "",
    serviceAccountEmail: env.GCP_SERVICE_ACCOUNT_EMAIL ?? "",
  };
  if (
    config.projectId !== SERVICE_ACCOUNT_PROJECT ||
    !/^\d+$/.test(config.projectNumber) ||
    !/^[a-z][a-z0-9-]{2,31}$/.test(config.poolId) ||
    !/^[a-z][a-z0-9-]{2,31}$/.test(config.providerId) ||
    !config.serviceAccountEmail.endsWith(`@${SERVICE_ACCOUNT_PROJECT}.iam.gserviceaccount.com`)
  ) throw new Error("invalid");
  return config;
}

function createFederatedGoogleClient(config: WorkloadIdentityConfig, scopes: string[]): AuthClient {
  const audience = `//iam.googleapis.com/projects/${config.projectNumber}/locations/global/workloadIdentityPools/${config.poolId}/providers/${config.providerId}`;
  const client = ExternalAccountClient.fromJSON({
    type: "external_account",
    audience,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${config.serviceAccountEmail}:generateAccessToken`,
    subject_token_supplier: { getSubjectToken: () => getVercelOidcToken() },
    scopes,
  });
  if (!client) throw new Error("client_unavailable");
  return client;
}

export function createGoogleSheetsTokenProvider(dependencies: GoogleSheetsAuthDependencies = {}): () => Promise<string> {
  const env = dependencies.env ?? process.env;
  const logger = dependencies.logger ?? ((event, fields) => console.error(event, fields));
  const refreshOAuth = dependencies.refreshOAuth ?? ((config) => refreshGoogleSheetsAccessToken({ config }));
  const createFederatedClient = dependencies.createFederatedClient ?? createFederatedGoogleClient;

  let client: AuthClient | undefined;
  let token: Token | undefined;
  let pending: Promise<Token> | undefined;

  const mode = () => {
    const configured = env.GOOGLE_SHEETS_AUTH_MODE;
    if (env.VERCEL_ENV === "production" && configured !== "service_account_wif") {
      logger("google_sheets_auth_configuration_error", { code: "production_service_account_required" });
      throw new WorkbookUnavailableError("Ticket spreadsheet authentication is not configured. Contact IT support.");
    }
    if (configured === "service_account_wif") return "service_account_wif";
    if (configured === "oauth" || (!configured && env.VERCEL_ENV !== "production")) return "oauth";
    logger("google_sheets_auth_configuration_error", { code: "auth_mode_invalid" });
    throw new WorkbookUnavailableError("Ticket spreadsheet authentication is not configured. Contact IT support.");
  };

  const refresh = async (): Promise<Token> => {
    if (mode() === "service_account_wif") {
      try {
        const config = workloadIdentityConfig(env);
        client ??= createFederatedClient(config, [SPREADSHEET_SCOPE]);
        const response = await client.getAccessToken();
        if (!response.token) throw new Error("token_missing");
        return { value: response.token, expiresAt: Date.now() + 50 * 60 * 1000 };
      } catch {
        logger("google_sheets_workload_identity_auth_failed", { code: "workload_identity_auth_failed" });
        throw new WorkbookUnavailableError("Ticket spreadsheet authentication is unavailable. Contact IT support.");
      }
    }

    const refreshed = await refreshOAuth();
    return {
      value: refreshed.accessToken,
      expiresAt: Date.now() + Math.max(60, refreshed.expiresInSeconds - 60) * 1000,
    };
  };

  return async () => {
    if (mode() === "service_account_wif" && !client) {
      try { workloadIdentityConfig(env); }
      catch {
        logger("google_sheets_auth_configuration_error", { code: "workload_identity_config_invalid" });
        throw new WorkbookUnavailableError("Ticket spreadsheet authentication is not configured. Contact IT support.");
      }
    }
    if (token && token.expiresAt > Date.now() + 30_000) return token.value;
    if (!pending) pending = refresh().then((next) => { token = next; return next; }).finally(() => { pending = undefined; });
    return (await pending).value;
  };
}

let productionProvider: (() => Promise<string>) | undefined;

export function googleSheetsAccessToken(): Promise<string> {
  productionProvider ??= createGoogleSheetsTokenProvider();
  return productionProvider();
}
