import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { createFederatedGoogleClient, createGoogleSheetsTokenProvider } from "@/lib/google-sheets/authentication";

const productionWifEnv = {
  VERCEL_ENV: "production",
  GOOGLE_SHEETS_AUTH_MODE: "service_account_wif",
  GCP_PROJECT_ID: "lacc-it-support-sheets",
  GCP_PROJECT_NUMBER: "1035281132771",
  GCP_SERVICE_ACCOUNT_EMAIL: "lacc-sheets-runtime@lacc-it-support-sheets.iam.gserviceaccount.com",
  GCP_WORKLOAD_IDENTITY_POOL_ID: "lacc-vercel-production",
  GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID: "vercel-production",
};

describe("Google Sheets authentication mode", () => {
  it("uses restricted Vercel workload identity for Production without a private key", async () => {
    const getAccessToken = vi.fn().mockResolvedValue({ token: "short-lived-federated-token" });
    const createFederatedClient = vi.fn(() => ({ getAccessToken }));
    const refreshOAuth = vi.fn();
    const provider = createGoogleSheetsTokenProvider({
      env: {
        ...productionWifEnv,
      },
      createFederatedClient,
      refreshOAuth,
      logger: vi.fn(),
    });

    await expect(provider()).resolves.toBe("short-lived-federated-token");
    expect(createFederatedClient).toHaveBeenCalledWith({
      projectId: "lacc-it-support-sheets",
      projectNumber: "1035281132771",
      serviceAccountEmail: "lacc-sheets-runtime@lacc-it-support-sheets.iam.gserviceaccount.com",
      poolId: "lacc-vercel-production",
      providerId: "vercel-production",
    }, ["https://www.googleapis.com/auth/spreadsheets"]);
    expect(refreshOAuth).not.toHaveBeenCalled();
  });

  it("fails closed when the workload identity project or service account is not the dedicated LACC identity", async () => {
    const secretValue = "unexpected-account@other-project.iam.gserviceaccount.com";
    const logger = vi.fn();
    const provider = createGoogleSheetsTokenProvider({
      env: {
        ...productionWifEnv,
        GCP_PROJECT_ID: "other-project",
        GCP_SERVICE_ACCOUNT_EMAIL: secretValue,
        GCP_WORKLOAD_IDENTITY_POOL_ID: "lacc-vercel-production",
        GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID: "vercel-production",
      },
      logger,
      createFederatedClient: vi.fn(),
    });

    await expect(provider()).rejects.toMatchObject({ message: "Ticket spreadsheet authentication is not configured. Contact IT support." });
    expect(JSON.stringify(logger.mock.calls)).not.toContain(secretValue);
  });

  it("fails closed in Production unless restricted workload identity mode is explicitly enabled", async () => {
    const refreshOAuth = vi.fn();
    const logger = vi.fn();
    const provider = createGoogleSheetsTokenProvider({ env: { VERCEL_ENV: "production", GOOGLE_SHEETS_CLIENT_ID: "oauth-id" }, refreshOAuth, logger });

    await expect(provider()).rejects.toMatchObject({ message: "Ticket spreadsheet authentication is not configured. Contact IT support." });
    expect(refreshOAuth).not.toHaveBeenCalled();
    expect(logger).toHaveBeenCalledWith("google_sheets_auth_configuration_error", { code: "production_service_account_required" });
  });

  it("retains OAuth compatibility in Preview deployments", async () => {
    const refreshOAuth = vi.fn().mockResolvedValue({ accessToken: "preview-token", expiresInSeconds: 3600 });
    const provider = createGoogleSheetsTokenProvider({ env: { VERCEL_ENV: "preview", GOOGLE_SHEETS_AUTH_MODE: "oauth" }, refreshOAuth, logger: vi.fn() });

    await expect(provider()).resolves.toBe("preview-token");
    expect(refreshOAuth).toHaveBeenCalledTimes(1);
  });

  it("rejects legacy key-based credentials in Production", async () => {
    const refreshOAuth = vi.fn();
    const logger = vi.fn();
    const provider = createGoogleSheetsTokenProvider({
      env: { VERCEL_ENV: "production", GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON: "private-key-material" },
      refreshOAuth,
      logger,
    });

    await expect(provider()).rejects.toMatchObject({ message: "Ticket spreadsheet authentication is not configured. Contact IT support." });
    expect(refreshOAuth).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.mock.calls)).not.toContain("private-key-material");
  });

  it("shares one in-flight token exchange and caches the access token", async () => {
    const getAccessToken = vi.fn().mockResolvedValue({ token: "ephemeral-test-token" });
    const provider = createGoogleSheetsTokenProvider({
      env: {
        ...productionWifEnv,
      },
      createFederatedClient: vi.fn(() => ({ getAccessToken })),
      logger: vi.fn(),
    });

    await expect(Promise.all([provider(), provider()])).resolves.toEqual(["ephemeral-test-token", "ephemeral-test-token"]);
    await provider();
    expect(getAccessToken).toHaveBeenCalledTimes(1);
  });

  it("renews federated credentials before their reported expiration", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-23T12:00:00.000Z"));
    const getAccessToken = vi.fn(async () => {
      client.credentials.expiry_date = Date.now() + 60 * 60 * 1000;
      return { token: `short-lived-token-${getAccessToken.mock.calls.length}` };
    });
    const client = { credentials: { expiry_date: 0 }, getAccessToken };
    const refreshOAuth = vi.fn();
    const provider = createGoogleSheetsTokenProvider({
      env: productionWifEnv,
      createFederatedClient: vi.fn(() => client),
      refreshOAuth,
      logger: vi.fn(),
    });

    try {
      await expect(provider()).resolves.toBe("short-lived-token-1");
      vi.setSystemTime(Date.now() + 58 * 60 * 1000 + 31_000);
      await expect(provider()).resolves.toBe("short-lived-token-2");
      expect(getAccessToken).toHaveBeenCalledTimes(2);
      expect(refreshOAuth).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sanitizes federated authentication failures and does not try legacy OAuth", async () => {
    const logger = vi.fn();
    const refreshOAuth = vi.fn();
    const provider = createGoogleSheetsTokenProvider({
      env: productionWifEnv,
      createFederatedClient: vi.fn(() => ({ getAccessToken: vi.fn().mockRejectedValue(new Error("private response detail")) })),
      refreshOAuth,
      logger,
    });

    await expect(provider()).rejects.toMatchObject({ message: "Ticket spreadsheet authentication is unavailable. Contact IT support." });
    expect(logger).toHaveBeenCalledWith("google_sheets_workload_identity_auth_failed", { code: "workload_identity_auth_failed" });
    expect(refreshOAuth).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.mock.calls)).not.toContain("private response detail");
  });

  it.each([undefined, "oauth", "unknown"])("does not fall back to OAuth in Production when auth mode is %s", async (mode) => {
    const refreshOAuth = vi.fn();
    const env = { ...productionWifEnv, GOOGLE_SHEETS_AUTH_MODE: mode };
    const provider = createGoogleSheetsTokenProvider({ env, refreshOAuth, logger: vi.fn() });

    await expect(provider()).rejects.toMatchObject({ message: "Ticket spreadsheet authentication is not configured. Contact IT support." });
    expect(refreshOAuth).not.toHaveBeenCalled();
  });

  it("constructs a fixed workload identity configuration without the library fromJSON warning", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const client = createFederatedGoogleClient({
        projectId: "lacc-it-support-sheets",
        projectNumber: "1035281132771",
        poolId: "lacc-vercel-production",
        providerId: "vercel-production",
        serviceAccountEmail: "lacc-sheets-runtime@lacc-it-support-sheets.iam.gserviceaccount.com",
      }, ["https://www.googleapis.com/auth/spreadsheets"]);
      expect(client).toBeTruthy();
      expect(warning).not.toHaveBeenCalled();
    } finally {
      warning.mockRestore();
    }
  });
});
