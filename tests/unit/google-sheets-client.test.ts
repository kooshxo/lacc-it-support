import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { accessToken } = vi.hoisted(() => ({ accessToken: vi.fn() }));
vi.mock("@/lib/google-sheets/authentication", () => ({ googleSheetsAccessToken: accessToken }));
vi.mock("@/lib/config/runtime-safety", () => ({ assertSafeSpreadsheetConfiguration: vi.fn() }));

import { updateGoogleSheetIntakeRow } from "@/lib/google-sheets/client";

describe("Google Sheets API errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GOOGLE_SHEETS_SPREADSHEET_ID", "synthetic-spreadsheet");
    vi.stubEnv("GOOGLE_SHEETS_TAB_NAME", "TICKETS");
    accessToken.mockResolvedValue("synthetic-access-token");
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("logs safe Google API diagnostics for write errors without response messages", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
      error: {
        code: 400,
        status: "INVALID_ARGUMENT",
        message: "contains private ticket content",
        errors: [{ reason: "badRequest", domain: "global" }],
      },
    }), { status: 400 }));

    await expect(updateGoogleSheetIntakeRow(43, [["S", "RESOLVED"]]))
      .rejects.toThrow("Google Sheets could not complete the ticket request. Contact IT support.");

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 400,
      apiStatus: "INVALID_ARGUMENT",
      apiReason: "badRequest",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private ticket content");
  });

  it("omits unrecognized Google API diagnostic values", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
      error: {
        status: "PRIVATE_VALUE",
        message: "sensitive response text",
        errors: [{ reason: "private@example.com" }],
        details: [{
          "@type": "type.googleapis.com/google.rpc.BadRequest",
          fieldViolations: [{ field: "privateTicketText", description: "sensitive field text" }],
        }],
      },
    }), { status: 400 }));

    await expect(updateGoogleSheetIntakeRow(43, [["S", "RESOLVED"]])).rejects.toThrow();

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 400,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("sensitive response text");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private@example.com");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("privateTicketText");
  });

  it("logs the rejected API field without logging its description", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
      error: {
        status: "INVALID_ARGUMENT",
        details: [{
          "@type": "type.googleapis.com/google.rpc.BadRequest",
          fieldViolations: [{ field: "data[0].range", description: "contains private ticket data" }],
        }],
      },
    }), { status: 400 }));

    await expect(updateGoogleSheetIntakeRow(44, [["S", "RESOLVED"]])).rejects.toThrow();

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 400,
      apiStatus: "INVALID_ARGUMENT",
      apiReason: "badRequest",
      apiField: "data[0].range",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("contains private ticket data");
  });

  it("preserves the generic error when Google returns a non-JSON response", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("not-json", { status: 502 }));

    await expect(updateGoogleSheetIntakeRow(43, [["S", "RESOLVED"]]))
      .rejects.toThrow("Google Sheets could not complete the ticket request. Contact IT support.");

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 502,
    });
  });
});
