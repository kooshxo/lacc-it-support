import { describe, expect, it } from "vitest";
import { ticketStatuses } from "@/lib/domain/models";
import { canonicalTicketStatus, ticketStatusLabel } from "@/lib/domain/ticket-status";

describe("simplified ticket statuses", () => {
  it("exposes only Received and Solved as staff-selectable statuses", () => {
    expect(ticketStatuses).toEqual(["NEW", "RESOLVED"]);
  });

  it.each([
    ["NEW", "NEW"],
    ["IN_PROGRESS", "NEW"],
    ["ASSIGNED", "NEW"],
    ["WAITING_ON_USER", "NEW"],
    ["WAITING_ON_VENDOR", "NEW"],
    ["CLOSED", "RESOLVED"],
  ])("maps legacy %s to %s without rewriting it", (legacy, expected) => {
    expect(canonicalTicketStatus(legacy)).toBe(expected);
  });

  it("uses plain user-facing labels", () => {
    expect(["NEW", "IN_PROGRESS", "RESOLVED", "CLOSED"].map(ticketStatusLabel)).toEqual(["Received", "Received", "Solved", "Solved"]);
  });
});
