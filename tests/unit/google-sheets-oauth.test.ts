import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  GoogleSheetsOAuthError,
  readGoogleSheetsOAuthConfig,
  refreshGoogleSheetsAccessToken,
} from "@/lib/google-sheets/oauth";

const config = {
  clientId: "test-client.apps.googleusercontent.com",
  clientSecret: "never-log-this-client-secret",
  refreshToken: "never-log-this-refresh-token",
};

describe("Google Sheets OAuth", () => {
  it("rejects incomplete configuration before contacting Google and logs only missing variable names", () => {
    const logger = vi.fn();

    expect(() => readGoogleSheetsOAuthConfig({
      GOOGLE_SHEETS_CLIENT_ID: config.clientId,
      GOOGLE_SHEETS_CLIENT_SECRET: config.clientSecret,
    }, logger)).toThrowError(GoogleSheetsOAuthError);

    expect(logger).toHaveBeenCalledWith("google_sheets_oauth_failure", {
      code: "GOOGLE_SHEETS_OAUTH_CONFIG_MISSING",
      missingVariables: "GOOGLE_SHEETS_REFRESH_TOKEN",
    });
    expect(JSON.stringify(logger.mock.calls)).not.toContain(config.clientSecret);
  });

  it.each([
    ["invalid_client", "GOOGLE_SHEETS_OAUTH_INVALID_CLIENT"],
    ["invalid_grant", "GOOGLE_SHEETS_OAUTH_INVALID_GRANT"],
  ] as const)("distinguishes %s without returning provider details to the client", async (providerError, expectedCode) => {
    const logger = vi.fn();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      error: providerError,
      error_description: "provider detail must never be logged or returned",
    }), { status: 401 }));

    const failedRefresh = refreshGoogleSheetsAccessToken({ config, fetcher, logger });
    await expect(failedRefresh).rejects.toMatchObject({
      code: expectedCode,
      message: "Ticket spreadsheet authentication is unavailable. Contact IT support.",
    });
    expect(logger).toHaveBeenCalledWith("google_sheets_oauth_failure", {
      code: expectedCode,
      httpStatus: 401,
      providerError,
    });
    expect(JSON.stringify(logger.mock.calls)).not.toContain(config.clientSecret);
    expect(JSON.stringify(logger.mock.calls)).not.toContain(config.refreshToken);
    expect(JSON.stringify(logger.mock.calls)).not.toContain("provider detail");
  });

  it("returns a successful access token and expiry without logging token material", async () => {
    const logger = vi.fn();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ access_token: "ephemeral-access-token", expires_in: 3600 }), { status: 200 }));

    await expect(refreshGoogleSheetsAccessToken({ config, fetcher, logger })).resolves.toEqual({
      accessToken: "ephemeral-access-token",
      expiresInSeconds: 3600,
    });
    expect(logger).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.mock.calls)).not.toContain("ephemeral-access-token");
  });

  it("turns transport failures into a sanitized, actionable server event", async () => {
    const logger = vi.fn();
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("secret-bearing low-level transport message"));

    await expect(refreshGoogleSheetsAccessToken({ config, fetcher, logger })).rejects.toMatchObject({
      code: "GOOGLE_SHEETS_OAUTH_NETWORK_ERROR",
      message: "Ticket spreadsheet authentication is unavailable. Contact IT support.",
    });
    expect(logger).toHaveBeenCalledWith("google_sheets_oauth_failure", {
      code: "GOOGLE_SHEETS_OAUTH_NETWORK_ERROR",
    });
    expect(JSON.stringify(logger.mock.calls)).not.toContain("secret-bearing");
  });
});
