import type { Ticket } from "./models";
import { canonicalTicketStatus, isExplicitTicketStatus } from "./ticket-status";

const empty = new Set(["", "n/a", "na", "none", "null", "undefined", "tbd", "-", "—"]);

export function normalizedSourceValue(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function hasRealSourceValue(value: unknown): boolean {
  return !empty.has(normalizedSourceValue(value));
}

export function isCompletionValue(value: unknown): boolean {
  return ["yes", "y", "true", "checked", "solved", "completed", "complete", "done"].includes(normalizedSourceValue(value));
}

export function isValidSourceDate(value: unknown): boolean {
  if (!hasRealSourceValue(value)) return false;
  const parsed = new Date(String(value).trim());
  return !Number.isNaN(parsed.valueOf());
}

/** Current explicit status wins over source-era completion markers, which may predate a reopen. */
export function isTicketResolved(ticket: Pick<Ticket, "status" | "sourceSolvedValue" | "sourceSolvedDate" | "completionTimestamp" | "historicalStaff" | "reopenedAt">): boolean {
  if (isExplicitTicketStatus(ticket.status)) {
    if (canonicalTicketStatus(ticket.status) === "RESOLVED") return true;
    if (isValidSourceDate(ticket.reopenedAt)) return false;
  }
  return isCompletionValue(ticket.sourceSolvedValue) || isValidSourceDate(ticket.sourceSolvedDate) || isValidSourceDate(ticket.completionTimestamp) || hasRealSourceValue(ticket.historicalStaff);
}

export function effectiveCompletedBy(ticket: Pick<Ticket, "status" | "completedBy" | "historicalStaff" | "sourceSolvedValue" | "sourceSolvedDate" | "completionTimestamp" | "reopenedAt">): string {
  if (!isTicketResolved(ticket)) return "";
  const completedBy = ticket.completedBy?.trim() ?? "";
  if (completedBy) return completedBy;
  const historical = ticket.historicalStaff?.trim() ?? "";
  return hasRealSourceValue(historical) && !/^it staff(?:\s*\(shared account\))?$/i.test(historical) ? historical : "";
}
