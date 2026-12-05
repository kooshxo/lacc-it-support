import "server-only";
import { WorkbookUnavailableError } from "@/lib/excel/repository";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const AUTH_VARIABLES = [
  "GOOGLE_SHEETS_CLIENT_ID",
  "GOOGLE_SHEETS_CLIENT_SECRET",
  "GOOGLE_SHEETS_REFRESH_TOKEN",
] as const;

const SAFE_PROVIDER_ERRORS = new Set([
  "invalid_client",
  "invalid_grant",
  "invalid_scope",
  "unauthorized_client",
  "temporarily_unavailable",
  "server_error",
]);

export type GoogleSheetsOAuthFailureCode =
  | "GOOGLE_SHEETS_OAUTH_CONFIG_MISSING"
  | "GOOGLE_SHEETS_OAUTH_CLIENT_ID_INVALID"
  | "GOOGLE_SHEETS_OAUTH_INVALID_CLIENT"
  | "GOOGLE_SHEETS_OAUTH_INVALID_GRANT"
  | "GOOGLE_SHEETS_OAUTH_SCOPE_INVALID"
  | "GOOGLE_SHEETS_OAUTH_CLIENT_UNAUTHORIZED"
  | "GOOGLE_SHEETS_OAUTH_PROVIDER_UNAVAILABLE"
  | "GOOGLE_SHEETS_OAUTH_PROVIDER_ERROR"
  | "GOOGLE_SHEETS_OAUTH_NETWORK_ERROR"
  | "GOOGLE_SHEETS_OAUTH_RESPONSE_INVALID";

export class GoogleSheetsOAuthError extends WorkbookUnavailableError {
  constructor(readonly code: GoogleSheetsOAuthFailureCode) {
    super("Ticket spreadsheet authentication is unavailable. Contact IT support.");
    this.name = "GoogleSheetsOAuthError";
  }
}

export type GoogleSheetsOAuthConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export type SafeOAuthLogger = (event: string, fields: Record<string, string | number>) => void;

function report(logger: SafeOAuthLogger, code: GoogleSheetsOAuthFailureCode, fields: Record<string, string | number> = {}) {
  logger("google_sheets_oauth_failure", { code, ...fields });
}

export function readGoogleSheetsOAuthConfig(
  env: Record<string, string | undefined> = process.env,
  logger: SafeOAuthLogger = (event, fields) => console.error(event, fields),
): GoogleSheetsOAuthConfig {
  const values = AUTH_VARIABLES.map((key) => [key, env[key]?.trim()] as const);
  const missing = values.filter(([, value]) => !value).map(([key]) => key);
  if (missing.length) {
    report(logger, "GOOGLE_SHEETS_OAUTH_CONFIG_MISSING", { missingVariables: missing.join(",") });
    throw new GoogleSheetsOAuthError("GOOGLE_SHEETS_OAUTH_CONFIG_MISSING");
  }

  const config = Object.fromEntries(values) as Record<(typeof AUTH_VARIABLES)[number], string>;
  if (!/^[^\s]+\.apps\.googleusercontent\.com$/.test(config.GOOGLE_SHEETS_CLIENT_ID)) {
    report(logger, "GOOGLE_SHEETS_OAUTH_CLIENT_ID_INVALID");
    throw new GoogleSheetsOAuthError("GOOGLE_SHEETS_OAUTH_CLIENT_ID_INVALID");
  }

  return {
    clientId: config.GOOGLE_SHEETS_CLIENT_ID,
    clientSecret: config.GOOGLE_SHEETS_CLIENT_SECRET,
    refreshToken: config.GOOGLE_SHEETS_REFRESH_TOKEN,
  };
}

function classifyProviderError(error: unknown): GoogleSheetsOAuthFailureCode {
  switch (error) {
    case "invalid_client": return "GOOGLE_SHEETS_OAUTH_INVALID_CLIENT";
    case "invalid_grant": return "GOOGLE_SHEETS_OAUTH_INVALID_GRANT";
    case "invalid_scope": return "GOOGLE_SHEETS_OAUTH_SCOPE_INVALID";
    case "unauthorized_client": return "GOOGLE_SHEETS_OAUTH_CLIENT_UNAUTHORIZED";
    case "temporarily_unavailable":
    case "server_error": return "GOOGLE_SHEETS_OAUTH_PROVIDER_UNAVAILABLE";
    default: return "GOOGLE_SHEETS_OAUTH_PROVIDER_ERROR";
  }
}

export async function refreshGoogleSheetsAccessToken(options: {
  config?: GoogleSheetsOAuthConfig;
  env?: Record<string, string | undefined>;
  fetcher?: typeof fetch;
  logger?: SafeOAuthLogger;
} = {}): Promise<{ accessToken: string; expiresInSeconds: number }> {
  const logger = options.logger ?? ((event, fields) => console.error(event, fields));
  const fetcher = options.fetcher ?? fetch;
  const config = options.config ?? readGoogleSheetsOAuthConfig(options.env, logger);

  let response: Response;
  try {
    response = await fetcher(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: "refresh_token",
      }),
      cache: "no-store",
    });
  } catch {
    report(logger, "GOOGLE_SHEETS_OAUTH_NETWORK_ERROR");
    throw new GoogleSheetsOAuthError("GOOGLE_SHEETS_OAUTH_NETWORK_ERROR");
  }

  const payload = await response.json().catch(() => null) as {
    access_token?: unknown;
    expires_in?: unknown;
    error?: unknown;
  } | null;

  if (!response.ok) {
    const providerError = typeof payload?.error === "string" && SAFE_PROVIDER_ERRORS.has(payload.error)
      ? payload.error
      : "unknown";
    const code = classifyProviderError(providerError);
    report(logger, code, { httpStatus: response.status, providerError });
    throw new GoogleSheetsOAuthError(code);
  }

  if (typeof payload?.access_token !== "string" || !payload.access_token) {
    report(logger, "GOOGLE_SHEETS_OAUTH_RESPONSE_INVALID", { httpStatus: response.status });
    throw new GoogleSheetsOAuthError("GOOGLE_SHEETS_OAUTH_RESPONSE_INVALID");
  }

  return {
    accessToken: payload.access_token,
    expiresInSeconds: typeof payload.expires_in === "number" && payload.expires_in > 0 ? payload.expires_in : 3600,
  };
}
