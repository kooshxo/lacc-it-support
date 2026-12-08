import { beforeEach, describe, expect, it, vi } from "vitest";

const { getActor, getDetail } = vi.hoisted(() => ({ getActor: vi.fn(), getDetail: vi.fn() }));
vi.mock("@/lib/authz", () => ({ getOptionalEmployee: getActor }));
vi.mock("@/lib/excel", () => ({ getRepository: () => ({ getTicketByNumber: getDetail }) }));

import { GET } from "@/app/api/tickets/[ticketNumber]/route";

const employee = {
  employeeUid: "employee",
  email: "employee@example.invalid",
  displayName: "Employee",
  departmentUid: "",
  locationUid: "",
  role: "EMPLOYEE" as const,
  active: true,
};
const technician = { ...employee, employeeUid: "technician", email: "tech@example.invalid", role: "IT_AGENT" as const };
const detail = {
  ticket: {
    ticketUid: "ticket",
    ticketNumber: "GS-2",
    operationUid: "",
    requesterUid: "employee",
    requesterEmail: employee.email,
    requesterName: "Test Requester",
    subject: "Request",
    description: "",
    category: "Other",
    priority: "P3" as const,
    status: "NEW" as const,
    assigneeUid: "",
    departmentUid: "",
    locationUid: "",
    assetUid: "",
    impact: "ONE" as const,
    workBlocked: false,
    workaroundAvailable: false,
    createdAt: "",
    updatedAt: "",
    resolvedAt: "",
    version: 1,
    submittedFields: [{ label: "Phone", value: "302-555-0100", section: "contact" as const, link: "tel" as const }],
  },
  messages: [],
  events: [],
  attachments: [],
};

describe("ticket detail API submitted fields", () => {
  beforeEach(() => {
    getActor.mockReset();
    getDetail.mockReset().mockResolvedValue(detail);
  });

  it("does not return source form contact fields to employees", async () => {
    getActor.mockResolvedValue(employee);
    const response = await GET(new Request("https://portal.invalid/api/tickets/GS-2"), {
      params: Promise.resolve({ ticketNumber: "GS-2" }),
    });

    expect(response.status).toBe(200);
    expect((await response.json()).ticket.submittedFields).toBeUndefined();
  });

  it("returns source form fields to authorized IT staff", async () => {
    getActor.mockResolvedValue(technician);
    const response = await GET(new Request("https://portal.invalid/api/tickets/GS-2"), {
      params: Promise.resolve({ ticketNumber: "GS-2" }),
    });

    expect((await response.json()).ticket.submittedFields).toEqual(detail.ticket.submittedFields);
  });
});
