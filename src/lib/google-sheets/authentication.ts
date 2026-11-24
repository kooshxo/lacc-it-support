import "server-only";

import { getVercelOidcToken } from "@vercel/oidc";
import { IdentityPoolClient } from "google-auth-library";
import { WorkbookUnavailableError } from "@/lib/excel/repository";
import { refreshGoogleSheetsAccessToken, type GoogleSheetsOAuthConfig } from "./oauth";

const SPREADSHEET_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SERVICE_ACCOUNT_PROJECT = "lacc-it-support-sheets";
const SERVICE_ACCOUNT_PROJECT_NUMBER = "1035281132771";
const WORKLOAD_IDENTITY_POOL = "lacc-vercel-production";
const WORKLOAD_IDENTITY_PROVIDER = "vercel-production";

type WorkloadIdentityConfig = {
  projectId: string;
  projectNumber: string;
  poolId: string;
  providerId: string;
  serviceAccountEmail: string;
};

type AuthClient = {
  getAccessToken(): Promise<{ token?: string | null }>;
  credentials?: { expiry_date?: number | null };
};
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
    config.projectNumber !== SERVICE_ACCOUNT_PROJECT_NUMBER ||
    config.poolId !== WORKLOAD_IDENTITY_POOL ||
    config.providerId !== WORKLOAD_IDENTITY_PROVIDER ||
    config.serviceAccountEmail !== `lacc-sheets-runtime@${SERVICE_ACCOUNT_PROJECT}.iam.gserviceaccount.com`
  ) throw new Error("invalid");
  return config;
}

/**
 * The external-account configuration is assembled exclusively from fixed,
 * allowlisted Google endpoints and the Vercel OIDC supplier. Constructing the
 * concrete client avoids google-auth-library's fromJSON warning for untrusted
 * downloaded credential files.
 */
export function createFederatedGoogleClient(config: WorkloadIdentityConfig, scopes: string[]): AuthClient {
  const validatedConfig = workloadIdentityConfig({
    GCP_PROJECT_ID: config.projectId,
    GCP_PROJECT_NUMBER: config.projectNumber,
    GCP_WORKLOAD_IDENTITY_POOL_ID: config.poolId,
    GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID: config.providerId,
    GCP_SERVICE_ACCOUNT_EMAIL: config.serviceAccountEmail,
  });
  if (scopes.length !== 1 || scopes[0] !== SPREADSHEET_SCOPE) throw new Error("invalid_scope");

  const audience = `//iam.googleapis.com/projects/${validatedConfig.projectNumber}/locations/global/workloadIdentityPools/${validatedConfig.poolId}/providers/${validatedConfig.providerId}`;
  return new IdentityPoolClient({
    type: "external_account",
    audience,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${validatedConfig.serviceAccountEmail}:generateAccessToken`,
    subject_token_supplier: { getSubjectToken: () => getVercelOidcToken() },
    scopes,
  });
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
    // Legacy OAuth is an explicit non-production compatibility path only. It
    // is never inferred from missing configuration and is never available in
    // a Production deployment.
    if (configured === "oauth" && (env.VERCEL_ENV === "preview" || env.NODE_ENV === "development")) return "oauth";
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
        const now = Date.now();
        const credentialExpiry = client.credentials?.expiry_date;
        // Keep the wrapper cache inside the library's actual token expiry. The
        // Google auth client refreshes the federated credential when the next
        // getAccessToken() call observes its eager-refresh window.
        const expiresAt = typeof credentialExpiry === "number" && Number.isFinite(credentialExpiry)
          ? credentialExpiry - 60_000
          : now + 50 * 60 * 1000;
        return { value: response.token, expiresAt };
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
