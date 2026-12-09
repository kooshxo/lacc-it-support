import { describe, expect, it } from "vitest";
import { isTicketResolved } from "@/lib/domain/resolution";
import type { Ticket } from "@/lib/domain/models";

const ticket = (overrides: Partial<Ticket> = {}): Ticket => ({ ticketUid:"t",ticketNumber:"T-1",operationUid:"o",requesterUid:"r",requesterEmail:"r@example.org",requesterName:"Requester",subject:"Subject",description:"Description",category:"Other",priority:"P3",status:"NEW",assigneeUid:"",departmentUid:"",locationUid:"",assetUid:"",impact:"ONE",workBlocked:false,workaroundAvailable:true,createdAt:"2026-10-01T12:00:00.000Z",updatedAt:"2026-10-01T12:00:00.000Z",resolvedAt:"",version:1,sourceSolvedValue:"",sourceSolvedDate:"",completionTimestamp:"",historicalStaff:"",...overrides });

describe("Google Sheet historical completion signals", () => {
  it.each(["Yes", "TRUE", " checked ", "Solved", "Done"])("resolves completion value %s", (value) => expect(isTicketResolved(ticket({ sourceSolvedValue: value }))).toBe(true));
  it("resolves an unchecked/blank checkbox when historical staff is present", () => expect(isTicketResolved(ticket({ historicalStaff: " Dominic " }))).toBe(true));
  it("resolves a valid completion date without a technician", () => expect(isTicketResolved(ticket({ sourceSolvedDate: "2026-09-15T14:00:00Z" }))).toBe(true));
  it("keeps a genuinely untouched ticket active", () => expect(isTicketResolved(ticket())).toBe(false));
  it("ignores whitespace and placeholder staff values", () => expect(isTicketResolved(ticket({ historicalStaff: "  N/A  " }))).toBe(false));
  it("treats explicit reopen state as active while preserving legacy completion fields", () => expect(isTicketResolved(ticket({ status:"IN_PROGRESS",sourceSolvedValue:"Yes",historicalStaff:"Previous technician",reopenedAt:"2026-11-01T12:00:00.000Z",resolvedAt:"" }))).toBe(false));
});
