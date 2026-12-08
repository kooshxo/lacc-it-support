import "server-only";

import { WorkbookUnavailableError } from "@/lib/excel/repository";
import { assertSafeSpreadsheetConfiguration } from "@/lib/config/runtime-safety";
import { parseGoogleFormsTimestamp } from "./time";
import { ticketMetadataVersion } from "./version";
import { googleSheetsAccessToken } from "./authentication";

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new WorkbookUnavailableError(`Google Sheets setting ${name} is not configured.`);
  return value;
};

const sheetName = () => process.env.GOOGLE_SHEETS_TAB_NAME ?? "your-sheet-tab";
const spreadsheetId = () => required("GOOGLE_SHEETS_SPREADSHEET_ID");
const historicalSpreadsheetId = "1pDvb5W1FajPdE4paro-AzJDfr9mI2lCgNad8GXH34EM";
const safeApiStatuses = new Set([
  "ALREADY_EXISTS", "CANCELLED", "DEADLINE_EXCEEDED", "FAILED_PRECONDITION", "INTERNAL", "INVALID_ARGUMENT",
  "NOT_FOUND", "OUT_OF_RANGE", "PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "UNAUTHENTICATED", "UNAVAILABLE", "UNKNOWN",
]);
const safeApiReasons = new Set([
  "accessNotConfigured", "authError", "backendError", "badRequest", "forbidden", "insufficientPermissions",
  "quotaExceeded", "rateLimitExceeded", "userRateLimitExceeded",
]);
const safeWriteFieldPath = /^(?:valueInputOption|data(?:\[\d{1,3}\])?(?:\.(?:range|values(?:\[\d{1,3}\]){0,2}))?)$/;
const columnLetter = (index: number) => { let n = index + 1, result = ""; while (n > 0) { const r = (n - 1) % 26; result = String.fromCharCode(65 + r) + result; n = Math.floor((n - 1) / 26); } return result; };

function safeGoogleApiErrorFields(payload: unknown): Record<string, string> {
  if (!payload || typeof payload !== "object" || !("error" in payload)) return {};
  const error = (payload as { error?: unknown }).error;
  if (!error || typeof error !== "object") return {};
  const apiError = error as { status?: unknown; errors?: unknown; details?: unknown };
  const fields: Record<string, string> = {};
  if (typeof apiError.status === "string" && safeApiStatuses.has(apiError.status)) fields.apiStatus = apiError.status;
  if (Array.isArray(apiError.errors)) {
    const reason = apiError.errors
      .map((item) => item && typeof item === "object" && "reason" in item ? (item as { reason?: unknown }).reason : undefined)
      .find((item): item is string => typeof item === "string" && safeApiReasons.has(item));
    if (reason) fields.apiReason = reason;
  }
  if (Array.isArray(apiError.details)) {
    for (const detail of apiError.details) {
      if (!detail || typeof detail !== "object") continue;
      const item = detail as { "@type"?: unknown; fieldViolations?: unknown };
      if (item["@type"] !== "type.googleapis.com/google.rpc.BadRequest" || !Array.isArray(item.fieldViolations)) continue;
      const field = item.fieldViolations
        .map((violation) => violation && typeof violation === "object" && "field" in violation ? (violation as { field?: unknown }).field : undefined)
        .find((candidate): candidate is string => typeof candidate === "string" && safeWriteFieldPath.test(candidate));
      if (field) {
        fields.apiReason ??= "badRequest";
        fields.apiField = field;
        break;
      }
    }
  }
  return fields;
}

function assertWritableSpreadsheet() {
  try { assertSafeSpreadsheetConfiguration(); }
  catch (error) { throw new WorkbookUnavailableError(error instanceof Error ? error.message : "Unsafe Google Sheets configuration."); }
}
const rowLocks = new Map<string, Promise<void>>();

async function withRowLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = rowLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  rowLocks.set(key, current);
  await previous;
  try { return await operation(); }
  finally { release(); if (rowLocks.get(key) === current) rowLocks.delete(key); }
}

async function request(path: string, init: RequestInit = {}) {
  try { assertSafeSpreadsheetConfiguration(); }
  catch (error) { throw new WorkbookUnavailableError(error instanceof Error ? error.message : "Unsafe Google Sheets configuration."); }
  const token = await googleSheetsAccessToken();
  let response: Response;
  try {
    response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId())}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
      cache: "no-store",
    });
  } catch {
    const operation = init.method === "POST" ? "write" : "read";
    console.error("google_sheets_api_request_failed", { operation, failure: "network_error" });
    throw new WorkbookUnavailableError("Google Sheets could not complete the ticket request. Contact IT support.");
  }
  if (!response.ok) {
    const operation = init.method === "POST" ? "write" : "read";
    const payload = await response.json().catch(() => undefined);
    console.error("google_sheets_api_request_failed", {
      operation,
      httpStatus: response.status,
      ...safeGoogleApiErrorFields(payload),
    });
    throw new WorkbookUnavailableError("Google Sheets could not complete the ticket request. Contact IT support.");
  }
  return response;
}

/** Read-only access to the historical requester source. Passwords and writes are never exposed. */
export async function readHistoricalRequesterRows() {
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${historicalSpreadsheetId}/values/${encodeURIComponent("IT support request!A1:E")}`, {
    headers: { Authorization: `Bearer ${await googleSheetsAccessToken()}` },
    cache: "no-store",
  });
  if (!response.ok) throw new WorkbookUnavailableError(`Historical requester lookup failed (${response.status}).`);
  const payload = await response.json() as { values?: unknown[][] };
  return payload.values ?? [];
}

/** Read native data-validation choices from a bounded spreadsheet column. Read-only. */
export async function readGoogleSheetValidationOptions(id: string, range: string): Promise<string[]> {
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}?includeGridData=true&ranges=${encodeURIComponent(range)}&fields=sheets(data(rowData(values(dataValidation(condition(values(userEnteredValue)))))))`, {
    headers: { Authorization: `Bearer ${await googleSheetsAccessToken()}` },
    cache: "no-store",
  });
  if (!response.ok) throw new WorkbookUnavailableError(`Google Sheets staff validation lookup failed (${response.status}).`);
  const payload = await response.json() as { sheets?: Array<{ data?: Array<{ rowData?: Array<{ values?: Array<{ dataValidation?: { condition?: { values?: Array<{ userEnteredValue?: string }> } } }> }> }> }> };
  const options = new Set<string>();
  for (const grid of payload.sheets?.flatMap((sheet) => sheet.data ?? []) ?? []) {
    for (const row of grid.rowData ?? []) {
      for (const cell of row.values ?? []) {
        for (const value of cell.dataValidation?.condition?.values ?? []) {
          if (value.userEnteredValue?.trim()) options.add(value.userEnteredValue.trim());
        }
      }
    }
  }
  return [...options];
}

export async function readGoogleSheetStaffValidationOptions(): Promise<string[]> {
  const response = await request("?fields=sheets(properties(title),tables(tableId,range,columnProperties(columnName,columnIndex,columnType,dataValidationRule(condition(type,values(userEnteredValue))))))");
  const payload = await response.json() as { sheets?: Array<{ properties?: { title?: string }; tables?: Array<{ columnProperties?: Array<{ columnName?: string; columnType?: string; dataValidationRule?: { condition?: { type?: string; values?: Array<{ userEnteredValue?: string }> } } }> }> }> };
  const options = new Set<string>();
  for (const sheet of payload.sheets ?? []) {
    if (sheet.properties?.title !== sheetName()) continue;
    for (const table of sheet.tables ?? []) {
      for (const column of table.columnProperties ?? []) {
        if (column.columnName?.trim().toLowerCase() !== "staff resolved") continue;
        if (column.columnType !== "DROPDOWN" || column.dataValidationRule?.condition?.type !== "ONE_OF_LIST") continue;
        for (const value of column.dataValidationRule.condition.values ?? []) {
          if (value.userEnteredValue?.trim()) options.add(value.userEnteredValue.trim());
        }
      }
    }
  }
  return [...options];
}

export async function readGoogleSheetIntakeRows() {
  const range = `${sheetName()}!A2:Z`;
  const response = await request(`/values/${encodeURIComponent(range)}`);
  const payload = await response.json() as { values?: unknown[][] };
  return payload.values ?? [];
}

export async function readGoogleSheetValues(range: string): Promise<unknown[][]> {
  const response = await request(`/values/${encodeURIComponent(range)}`);
  const payload = await response.json() as { values?: unknown[][] };
  return payload.values ?? [];
}

export async function readGoogleSheetIntakeTable() {
  const range = `${sheetName()}!A1:Z`;
  const response = await request(`/values/${encodeURIComponent(range)}`);
  const payload = await response.json() as { values?: unknown[][] };
  const values = payload.values ?? [];
  return { headers: values[0] ?? [], rows: values.slice(1) };
}

export async function updateGoogleSheetIntakeRow(row: number, updates: Array<[string, string]>, expected?: { timestamp: string; email: string; ticketId?: string; version?: number }) {
  assertWritableSpreadsheet();
  return withRowLock(`${spreadsheetId()}:${sheetName()}:${row}`, async () => {
    if (expected) {
      const headerResponse = await request(`/values/${encodeURIComponent(`${sheetName()}!A1:Z1`)}`);
      const headers = ((await headerResponse.json()) as { values?: unknown[][] }).values?.[0] ?? [];
      const currentResponse = await request(`/values/${encodeURIComponent(`${sheetName()}!A${row}:Z${row}`)}`);
      const current = ((await currentResponse.json()) as { values?: unknown[][] }).values?.[0] ?? [];
      const normalized = headers.map((header) => String(header ?? "").trim().toLowerCase());
      const find = (test: (value: string) => boolean) => normalized.findIndex(test);
      const timestampHeaderIndex = find((value) => value.startsWith("timestamp"));
      // The Production response sheet's timestamp header is malformed in column A.
      const timestampIndex = timestampHeaderIndex >= 0 ? timestampHeaderIndex : normalized[0] === "z\u0001" ? 0 : -1;
      const emailIndex = find((value) => value.includes("lacc work email") || value.startsWith("lacc's e-mail"));
      const ticketIdIndex = find((value) => value === "ticket id" || value === "ticket number");
      const resolvedIndex = find((value) => value.startsWith("resolved") || value.startsWith("was it solved"));
      const staffIndex = find((value) => value.startsWith("staff resolved") || value.startsWith("staff working the request"));
      const statusIndex = normalized.indexOf("status");
      const resolvedAtIndex = find((value) => value === "resolved at" || value.startsWith("please in"));
      const notesIndex = find((value) => value === "resolution notes" || value.startsWith("how did the problem"));
      const detailsIndex = normalized.indexOf("resolution details");
      const resolutionValue = String(current[notesIndex] ?? "").trim() || String(current[detailsIndex] ?? "").trim();
      const updatedAtIndex = find((value) => value === "last updated at" || value.startsWith("completed with time"));
      const currentTimestamp = String(current[timestampIndex] ?? "").trim();
      const currentEmail = String(current[emailIndex] ?? "").trim().toLowerCase();
      const currentTicketId = String(current[ticketIdIndex] ?? "").trim();
      const currentVersion = ticketMetadataVersion(row, [String(current[updatedAtIndex] ?? "").trim(), String(current[statusIndex] ?? "").trim(), String(current[resolvedAtIndex] ?? "").trim(), resolutionValue, String(current[staffIndex] ?? "").trim(), String(current[resolvedIndex] ?? "").trim()]);
      const expectedTimestamp = parseGoogleFormsTimestamp(expected.timestamp)?.getTime();
      const actualTimestamp = parseGoogleFormsTimestamp(currentTimestamp)?.getTime();
      if (!currentTimestamp || !currentEmail || (Number.isFinite(expectedTimestamp) && Number.isFinite(actualTimestamp) && expectedTimestamp !== actualTimestamp) || currentEmail !== expected.email.trim().toLowerCase() || (expected.ticketId && currentTicketId && expected.ticketId !== currentTicketId) || (expected.version !== undefined && currentVersion !== expected.version)) {
        throw new WorkbookUnavailableError("The spreadsheet row changed identity; refresh before saving.");
      }
    }
    await request("/values:batchUpdate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data: updates.map(([column, value]) => ({ range: `${sheetName()}!${column}${row}`, values: [[value]] })),
      }),
    });
  });
}

export { columnLetter };
