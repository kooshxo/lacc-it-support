import { randomUUID } from "node:crypto";
import type { AttachmentRecord, Employee, HealthCheck, Ticket, TicketEvent, TicketMessage } from "@/lib/domain/models";
import { canCreateMessage, canManageTickets, canReadTicket, suggestedPriority } from "@/lib/domain/policy";
import type { MessageCreateInput, TicketCreateInput, TicketUpdateInput } from "@/lib/domain/schemas";
import { ticketNumberFromUid } from "@/lib/domain/ticket-number";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  type TicketFilter,
  type TicketRepository,
} from "./repository";

const people: Employee[] = [
  {
    employeeUid: "emp-demo",
    email: "employee@thelatincenter.org",
    displayName: "María Rivera",
    departmentUid: "Family Services",
    locationUid: "Main Building",
    role: "TECHNICIAN",
    active: true,
  },
  {
    employeeUid: "agent-demo",
    email: "agent@thelatincenter.org",
    displayName: "Daniel Ortiz",
    departmentUid: "IT",
    locationUid: "Main Building",
    role: "TECHNICIAN",
    active: true,
  },
  {
    employeeUid: "admin-demo",
    email: "admin@thelatincenter.org",
    displayName: "Alex Morgan",
    departmentUid: "IT",
    locationUid: "Main Building",
    role: "ADMIN",
    active: true,
  },
];
const now = new Date();
const tickets: Ticket[] = [
  {
    ticketUid: "ticket-demo-1",
    ticketNumber: "LACC-2026-8F2A7C",
    operationUid: "00000000-0000-4000-8000-000000000001",
    requesterUid: "emp-demo",
    requesterEmail: people[0].email,
    requesterName: people[0].displayName,
    subject: "Laptop cannot connect to Wi-Fi",
    description: "The laptop disconnects from the staff Wi-Fi every few minutes and I cannot finish client notes.",
    category: "Internet / Wi-Fi",
    priority: "P2",
    status: "IN_PROGRESS",
    assigneeUid: "agent-demo",
    departmentUid: "Family Services",
    locationUid: "Main Building",
    assetUid: "LACC-LT-104",
    impact: "ONE",
    workBlocked: true,
    workaroundAvailable: false,
    createdAt: new Date(now.getTime() - 36e5 * 4).toISOString(),
    updatedAt: new Date(now.getTime() - 36e5).toISOString(),
    resolvedAt: "",
    version: 2,
  },
  {
    ticketUid: "ticket-demo-2",
    ticketNumber: "LACC-2026-3D91B4",
    operationUid: "00000000-0000-4000-8000-000000000002",
    requesterUid: "another-employee",
    requesterEmail: "other@thelatincenter.org",
    requesterName: "Another Employee",
    subject: "Printer queue is paused",
    description: "Second floor printer queue shows paused for several staff members.",
    category: "Printer / Scanner",
    priority: "P2",
    status: "NEW",
    assigneeUid: "",
    departmentUid: "Education",
    locationUid: "Main Building",
    assetUid: "PRN-2F-01",
    impact: "SEVERAL",
    workBlocked: false,
    workaroundAvailable: true,
    createdAt: new Date(now.getTime() - 36e5 * 2).toISOString(),
    updatedAt: new Date(now.getTime() - 36e5 * 2).toISOString(),
    resolvedAt: "",
    version: 1,
  },
];
const messages: TicketMessage[] = [
  {
    messageUid: "msg-demo-public",
    operationUid: "00000000-0000-4000-8000-000000000010",
    ticketUid: "ticket-demo-1",
    authorUid: "agent-demo",
    authorName: "Daniel Ortiz",
    type: "PUBLIC_REPLY",
    body: "I’m checking the wireless profile. Please keep the laptop powered on.",
    createdAt: new Date(now.getTime() - 36e5).toISOString(),
  },
  {
    messageUid: "msg-demo-internal",
    operationUid: "00000000-0000-4000-8000-000000000011",
    ticketUid: "ticket-demo-1",
    authorUid: "agent-demo",
    authorName: "Daniel Ortiz",
    type: "INTERNAL_NOTE",
    body: "Device may still have the retired SSID profile.",
    createdAt: new Date(now.getTime() - 30e5).toISOString(),
  },
];
const events: TicketEvent[] = [];

export class FixtureTicketRepository implements TicketRepository {
  readonly legacyCompletions = new Map<string, { solved: "Yes"; completedAt: string; staff: string }>();
  async getEmployeeByEmail(email: string) {
    return people.find((person) => person.email === email.toLowerCase() && person.active) ?? null;
  }
  async listTickets(filter: TicketFilter = {}) {
    const q = filter.query?.toLowerCase();
    return tickets
      .filter(
        (t) =>
          (!filter.requesterUid || t.requesterUid === filter.requesterUid) &&
          (!filter.status || t.status === filter.status) &&
          (!filter.assigneeUid || t.assigneeUid === filter.assigneeUid) &&
          (!q ||
            [t.ticketNumber, t.subject, t.description, t.requesterName, t.category].some((v) =>
              v.toLowerCase().includes(q),
            )),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async getTicketByNumber(ticketNumber: string, actor: Employee) {
    const ticket = tickets.find((t) => t.ticketNumber === ticketNumber);
    if (!ticket) return null;
    if (!canReadTicket(actor, ticket)) throw new AuthorizationError();
    const visible = messages.filter((m) => m.ticketUid === ticket.ticketUid);
    return {
      ticket,
      messages: visible,
      events: events.filter((e) => e.ticketUid === ticket.ticketUid),
      attachments: [],
    };
  }
  async createTicket(input: TicketCreateInput, requester: Employee) {
    const replay = tickets.find((t) => t.operationUid === input.operationUid);
    if (replay) return replay;
    const ticketUid = randomUUID();
    const createdAt = new Date().toISOString();
    const ticket: Ticket = {
      ticketUid,
      ticketNumber: ticketNumberFromUid(ticketUid),
      operationUid: input.operationUid,
      requesterUid: requester.employeeUid,
      requesterEmail: requester.email,
      requesterName: requester.displayName,
      subject: input.subject,
      description: input.description,
      category: input.category,
      priority: suggestedPriority(input),
      status: "NEW",
      assigneeUid: "",
      departmentUid: requester.departmentUid,
      locationUid: input.locationUid || requester.locationUid,
      assetUid: input.assetUid,
      impact: input.impact,
      workBlocked: input.workBlocked,
      workaroundAvailable: input.workaroundAvailable,
      createdAt,
      updatedAt: createdAt,
      resolvedAt: "",
      version: 1,
    };
    tickets.push(ticket);
    return ticket;
  }
  async updateTicket(ticketUid: string, input: TicketUpdateInput, actor: Employee) {
    if (!canManageTickets(actor)) throw new AuthorizationError();
    const index = tickets.findIndex((t) => t.ticketUid === ticketUid);
    if (index < 0) throw new NotFoundError();
    const current = tickets[index];
    if (current.version !== input.expectedVersion) throw new ConflictError();
    const updatedAt = new Date().toISOString();
    const updated: Ticket = {
      ...current,
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.assigneeUid !== undefined ? { assigneeUid: input.assigneeUid } : {}),
      updatedAt,
      resolvedAt: input.status === "RESOLVED" ? updatedAt : current.resolvedAt,
      version: current.version + 1,
    };
    tickets[index] = updated;
    if (input.status === "RESOLVED" || input.status === "CLOSED")
      this.legacyCompletions.set(current.ticketNumber, {
        solved: "Yes",
        completedAt: updatedAt,
        staff: actor.displayName,
      });
    return updated;
  }
  async addMessage(ticketUid: string, input: MessageCreateInput, actor: Employee) {
    const ticket = tickets.find((t) => t.ticketUid === ticketUid);
    if (!ticket) throw new NotFoundError();
    if (!canCreateMessage(actor, ticket, input.type)) throw new AuthorizationError();
    const replay = messages.find((m) => m.operationUid === input.operationUid);
    if (replay) return replay;
    const message = {
      messageUid: randomUUID(),
      operationUid: input.operationUid,
      ticketUid,
      authorUid: actor.employeeUid,
      authorName: actor.displayName,
      type: input.type,
      body: input.body,
      createdAt: new Date().toISOString(),
    };
    messages.push(message);
    return message;
  }
  async addAttachment(record: AttachmentRecord, actor: Employee) {
    void record;
    void actor;
  }
  async listEvents(ticketUid: string) {
    return events.filter((event) => event.ticketUid === ticketUid);
  }
  async healthCheck(): Promise<HealthCheck> {
    return {
      status: "healthy",
      backend: "fixture",
      workbookReadable: true,
      workbookWritable: true,
      schemaVersion: "1.0.0-demo",
      missingTables: [],
      problems: ["Fixture backend is for local testing only and is blocked in production."],
      checkedAt: new Date().toISOString(),
      latencyMs: 0,
    };
  }
}
