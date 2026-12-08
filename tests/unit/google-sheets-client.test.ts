import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { accessToken } = vi.hoisted(() => ({ accessToken: vi.fn() }));
vi.mock("@/lib/google-sheets/authentication", () => ({ googleSheetsAccessToken: accessToken }));
vi.mock("@/lib/config/runtime-safety", () => ({ assertSafeSpreadsheetConfiguration: vi.fn() }));

import { updateGoogleSheetIntakeRow } from "@/lib/google-sheets/client";
import { ticketMetadataVersion } from "@/lib/google-sheets/version";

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

  it("does not log Google API status or response details for write errors", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "contains private ticket content",
            errors: [{ reason: "badRequest", domain: "global" }],
          },
        }),
        { status: 400 },
      ),
    );

    await expect(updateGoogleSheetIntakeRow(43, [["S", "RESOLVED"]])).rejects.toThrow(
      "Google Sheets could not complete the ticket request. Contact IT support.",
    );

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 400,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("INVALID_ARGUMENT");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("badRequest");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private ticket content");
  });

  it("omits unrecognized Google API diagnostic values", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            status: "PRIVATE_VALUE",
            message: "sensitive response text",
            errors: [{ reason: "private@example.com" }],
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.BadRequest",
                fieldViolations: [{ field: "privateTicketText", description: "sensitive field text" }],
              },
            ],
          },
        }),
        { status: 400 },
      ),
    );

    await expect(updateGoogleSheetIntakeRow(43, [["S", "RESOLVED"]])).rejects.toThrow();

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 400,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("sensitive response text");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private@example.com");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("privateTicketText");
  });

  it("does not log rejected API field paths or descriptions", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            status: "INVALID_ARGUMENT",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.BadRequest",
                fieldViolations: [{ field: "data[0].range", description: "contains private ticket data" }],
              },
            ],
          },
        }),
        { status: 400 },
      ),
    );

    await expect(updateGoogleSheetIntakeRow(44, [["S", "RESOLVED"]])).rejects.toThrow();

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 400,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("contains private ticket data");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("data[0].range");
  });

  it("preserves the generic error when Google returns a non-JSON response", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("not-json", { status: 502 }));

    await expect(updateGoogleSheetIntakeRow(43, [["S", "RESOLVED"]])).rejects.toThrow(
      "Google Sheets could not complete the ticket request. Contact IT support.",
    );

    expect(console.error).toHaveBeenCalledWith("google_sheets_api_request_failed", {
      operation: "write",
      httpStatus: 502,
    });
  });

  it("checks the current version using the legacy Resolution Details value when the new column is blank", async () => {
    const headers = [
      "Timestamp",
      "LACC work email",
      "Resolved ?",
      "Staff Resolved",
      "Ticket ID",
      "Status",
      "Resolved At",
      "Resolution Details",
      "Last Updated At",
      "Resolution Notes",
    ];
    const values = [
      "12/4/2026 12:00:00",
      "person@example.org",
      "FALSE",
      "Tech A",
      "ticket-43",
      "IN_PROGRESS",
      "",
      "Old resolution",
      "12/4/2026 12:10:00",
      "",
    ];
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [headers] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [values] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ totalUpdatedCells: 1 })));

    await updateGoogleSheetIntakeRow(43, [["W", "Updated resolution"]], {
      timestamp: values[0],
      email: values[1],
      ticketId: values[4],
      version: ticketMetadataVersion(43, [values[8], values[5], values[6], values[7], values[3], values[2]]),
    });

    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("checks row identity and version against the Production response headers", async () => {
    const headers = [
      "Z\u0001 ",
      "Full Name / Nombre y apellido",
      "Extension # / # de extensión",
      "LACC's Cellphone contact # / # de celular del Centro para contacto",
      "LACC's e-mail / Correo Electrónico del LACC",
      "In which department do you work?",
      "In which site is the support needed? / En que edificio se necesita el soporte?",
      "Please provide us with more detail of your request?",
      "Please check all IT needs",
      "Your supervisor's LACC's e-mail",
      "Was it solved?",
      "Type of propblem?",
      "How did the problem was solved?",
      "",
      "please inidcate the date of when the case was solved",
      "Completed with time Stamp",
      "",
      "Staff working the request",
      "Ticket Number",
    ];
    const values = [
      "12/4/2026 12:00:00",
      "Requester",
      "1234",
      "302-555-0100",
      "requester@example.invalid",
      "Operations",
      "Main Building",
      "No Wi-Fi",
      "Laptop",
      "supervisor@example.invalid",
      "FALSE",
      "Network",
      "Reset adapter",
      "",
      "",
      "12/4/2026 12:10:00",
      "",
      "Tech A",
      "ticket-43",
    ];
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [headers] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [values] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ totalUpdatedCells: 1 })));

    await updateGoogleSheetIntakeRow(43, [["K", "TRUE"]], {
      timestamp: values[0],
      email: values[4],
      ticketId: values[18],
      version: ticketMetadataVersion(43, [values[15], "", values[14], values[12], values[17], values[10]]),
    });

    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
