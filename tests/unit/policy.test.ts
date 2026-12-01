import { describe, expect, it } from "vitest";
import {
  canAccessAdmin,
  canCreateMessage,
  canReadTicket,
  canManageTickets,
  suggestedPriority,
} from "@/lib/domain/policy";
import type { Employee, Ticket } from "@/lib/domain/models";

const technician: Employee = {
  employeeUid: "a",
  email: "a@thelatincenter.org",
  displayName: "A",
  departmentUid: "",
  locationUid: "",
  role: "TECHNICIAN",
  active: true,
};
const admin: Employee = { ...technician, employeeUid: "admin", role: "ADMIN" };
const superAdmin: Employee = { ...technician, employeeUid: "super", role: "SUPER_ADMIN" };
const ticket: Ticket = {
  ticketUid: "t",
  ticketNumber: "LACC-2026-ABC",
  operationUid: "o",
  requesterUid: "a",
  requesterEmail: technician.email,
  requesterName: "A",
  subject: "Subject",
  description: "Description",
  category: "Other",
  priority: "P3",
  status: "NEW",
  assigneeUid: "",
  departmentUid: "",
  locationUid: "",
  assetUid: "",
  impact: "ONE",
  workBlocked: false,
  workaroundAvailable: true,
  createdAt: "",
  updatedAt: "",
  resolvedAt: "",
  version: 1,
};

describe("authorization policy", () => {
  it("allows all authorized staff roles to read and manage tickets", () => {
    expect(canReadTicket({ ...technician, employeeUid: "other" }, ticket)).toBe(true);
    expect(canManageTickets(technician)).toBe(true);
    expect(canManageTickets(admin)).toBe(true);
    expect(canManageTickets(superAdmin)).toBe(true);
  });
  it("allows staff to submit public replies and internal notes but not legacy employee replies", () => {
    expect(canCreateMessage(technician, ticket, "PUBLIC_REPLY")).toBe(true);
    expect(canCreateMessage(technician, ticket, "INTERNAL_NOTE")).toBe(true);
    expect(canCreateMessage(technician, ticket, "EMPLOYEE_REPLY")).toBe(false);
  });
  it("limits the administration area to admin roles", () => {
    expect(canAccessAdmin(technician)).toBe(false);
    expect(canAccessAdmin(admin)).toBe(true);
    expect(canAccessAdmin(superAdmin)).toBe(true);
  });
});

describe("priority suggestion", () => {
  it("reserves P1 for broad blocking outages", () => {
    expect(suggestedPriority({ impact: "MANY", workBlocked: true, workaroundAvailable: false })).toBe("P1");
    expect(suggestedPriority({ impact: "ONE", workBlocked: true, workaroundAvailable: false })).toBe("P2");
  });
});
