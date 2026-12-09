import "server-only";
import type { AttachmentRecord, Employee, HealthCheck, Priority, Ticket, TicketDetail, TicketEvent, TicketMessage, TicketStatus } from "@/lib/domain/models";
import { canManageTickets, canReadTicket } from "@/lib/domain/policy";
import type { MessageCreateInput, TicketCreateInput, TicketUpdateInput } from "@/lib/domain/schemas";
import { columnLetter, readGoogleSheetIntakeTable, updateGoogleSheetIntakeRow } from "./client";
import { AuthorizationError, ConflictError, NotFoundError, type TicketFilter, type TicketRepository, WorkbookUnavailableError } from "@/lib/excel/repository";
import { canonicalTicketStatus } from "@/lib/domain/ticket-status";
import { parseGoogleFormsTimestamp } from "./time";
import { ticketMetadataVersion } from "./version";
import { submittedWithinLast14Days } from "@/lib/domain/ticket-date";

const field = (row: unknown[], index: number | undefined) => String(index === undefined ? "" : row[index] ?? "").trim();
const asDate = parseGoogleFormsTimestamp;
const statusFor = (status: string, solved: string): TicketStatus => {
  if (status) {
    const normalized = canonicalTicketStatus(status);
    if (normalized === "RESOLVED" || normalized === "NEW") return normalized;
  }
  return String(solved).toLowerCase() === "true" || String(solved).toLowerCase() === "yes" ? "RESOLVED" : "NEW";
};

type Columns = Record<string, number | undefined>;
function columns(headers: unknown[]): Columns {
  const normalized = headers.map((h) => String(h ?? "").trim().toLowerCase());
  const find = (test: (value: string) => boolean, required = true) => {
    const index = normalized.findIndex(test);
    if (required && index < 0) throw new WorkbookUnavailableError("The TICKETS sheet is missing a required header.");
    return index < 0 ? undefined : index;
  };
  return {
    // The Production response sheet's timestamp header is malformed in column A.
    timestamp: find((v) => v.startsWith("timestamp"), false) ?? (normalized[0] === "z\u0001" ? 0 : find((v) => v.startsWith("timestamp"))),
    email: find((v) => v.includes("lacc work email") || v.startsWith("lacc's e-mail")),
    department: find((v) => v.startsWith("department") || v.startsWith("in which department"), false),
    phone: find((v) => v.startsWith("phone") || v.startsWith("lacc's cellphone"), false),
    extension: find((v) => v.startsWith("extension"), false),
    category: find((v) => v.startsWith("type of problem") || v.startsWith("type of propblem"), false) ?? find((v) => v.startsWith("what do you need"), false),
    problem: find((v) => v.startsWith("describe your problem") || v.startsWith("please provide us with more detail"), false),
    access: find((v) => v.startsWith("describe the badge"), false),
    site: find((v) => v.startsWith("site / building") || v.startsWith("in which site"), false),
    name: find((v) => v.startsWith("requester full name") || v.startsWith("full name"), false),
    supervisorEmail: find((v) => v.startsWith("your supervisor"), false),
    resolved: find((v) => v === "resolved" || v === "resolved?" || v === "resolved ?" || v.startsWith("was it solved"), false),
    staff: find((v) => v.startsWith("staff resolved") || v.startsWith("staff working the request"), false),
    ticketId: find((v) => v === "ticket id" || v === "ticket number", false),
    status: find((v) => v === "status", false),
    resolvedAt: find((v) => v === "resolved at" || v.startsWith("please in"), false),
    resolvedAtIso: find((v) => v === "resolved at iso", false),
    resolution: find((v) => v === "resolution notes" || v.startsWith("how did the problem"), false),
    legacyResolution: find((v) => v === "resolution details", false),
    updatedAt: find((v) => v === "last updated at" || v.startsWith("completed with time"), false),
  };
}

function submittedFields(headers: unknown[], row: unknown[], c: Columns): NonNullable<Ticket["submittedFields"]> {
  const workflowField = /^(?:was it solved\??|resolved\??|status|staff resolved|staff working the request|ticket id|ticket number|resolved at|please in|resolved at iso|completed with time|last updated at|resolution details|resolution notes|how did the problem)/;
  return headers.flatMap((rawHeader, index) => {
    const value = field(row, index);
    const header = String(rawHeader ?? "").trim().toLowerCase();
    if (!value || index === c.timestamp || workflowField.test(header)) return [];
    const textLabel = header.split(" / ")[0].replace(/[?.:]+$/, "").trim();
    let label = textLabel.charAt(0).toUpperCase() + textLabel.slice(1);
    let section: NonNullable<Ticket["submittedFields"]>[number]["section"] = "other";
    let link: "tel" | "mailto" | undefined;
    if (header.startsWith("full name") || header.startsWith("requester full name")) { label = "Full name"; section = "contact"; }
    else if (header.startsWith("lacc's e-mail") || header.includes("lacc work email")) { label = "Work email"; section = "contact"; link = "mailto"; }
    else if (header.startsWith("lacc's cellphone") || header.startsWith("phone")) { label = "Phone"; section = "contact"; link = "tel"; }
    else if (header.startsWith("extension")) { label = "Extension"; section = "contact"; }
    else if (header.startsWith("your supervisor")) { label = "Supervisor email"; section = "contact"; link = "mailto"; }
    else if (header.startsWith("department") || header.startsWith("in which department")) { label = "Department"; section = "location"; }
    else if (header.startsWith("site / building") || header.startsWith("in which site")) { label = "Location"; section = "location"; }
    else if (header.startsWith("what do you need") || header.includes("check all it needs")) { label = "Requested IT needs"; section = "request"; }
    else if (header.startsWith("describe your problem") || header.startsWith("please provide us with more detail")) { label = "Request details"; section = "request"; }
    else if (header.startsWith("type of problem") || header.startsWith("type of propblem")) { label = "Request type"; section = "request"; }
    else if (header.startsWith("describe the badge")) { label = "Access details"; section = "request"; }
    else section = "other";
    return [{ label, value, section, ...(link ? { link } : {}) }];
  });
}

type IntakeTicket = Ticket & { sourceRow: number };

function ticketFrom(row: unknown[], sourceRow: number, c: Columns, headers: unknown[]): IntakeTicket | null {
  const created = asDate(field(row, c.timestamp));
  if (!created) return null;
  const requesterEmail = field(row, c.email).toLowerCase();
  const detail = [field(row, c.problem), field(row, c.access)].filter(Boolean).join("\n");
  const needs = field(row, c.category);
  const solved = field(row, c.resolved);
  const status = field(row, c.status);
  const resolvedAt = field(row, c.resolvedAtIso) || field(row, c.resolvedAt);
  const resolutionNotes = field(row, c.resolution) || field(row, c.legacyResolution);
  const staff = field(row, c.staff);
  const ticket: IntakeTicket = {
    sourceRow,
    ticketUid: field(row, c.ticketId) || `google-row-${sourceRow}`,
    ticketNumber: `GS-${sourceRow}`,
    operationUid: "",
    requesterUid: requesterEmail || `requester-${sourceRow}`,
    requesterEmail,
    requesterName: field(row, c.name) || requesterEmail || "Unidentified requester",
    subject: needs || detail.slice(0, 100) || "IT support request",
    description: detail,
    category: needs || "General IT",
    priority: "P3" as Priority,
    status: statusFor(status, solved),
    assigneeUid: "",
    departmentUid: field(row, c.department),
    locationUid: field(row, c.site),
    assetUid: "",
    impact: "ONE",
    workBlocked: false,
    workaroundAvailable: false,
    createdAt: created.toISOString(),
    updatedAt: field(row, c.updatedAt) || created.toISOString(),
    resolvedAt: resolvedAt && asDate(resolvedAt) ? asDate(resolvedAt)!.toISOString() : "",
    version: ticketMetadataVersion(sourceRow, [field(row, c.updatedAt), field(row, c.status), field(row, c.resolvedAt), field(row, c.resolution) || field(row, c.legacyResolution), field(row, c.staff), field(row, c.resolved)]),
    completedBy: staff,
    historicalStaff: staff,
    resolutionNotes,
    sourceSolvedValue: solved,
    sourceSolvedDate: resolvedAt,
    completionTimestamp: resolvedAt,
    submittedFields: submittedFields(headers, row, c),
  };
  ticket.status = statusFor(status, solved);
  return ticket;
}

export class GoogleSheetTicketRepository implements TicketRepository {
  private async tickets() { const table = await readGoogleSheetIntakeTable(); const c = columns(table.headers); return table.rows.map((row, index) => ticketFrom(row, index + 2, c, table.headers)).filter((ticket): ticket is IntakeTicket => ticket !== null); }

  async getEmployeeByEmail(email: string): Promise<Employee | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    return { employeeUid: normalized, email: normalized, displayName: process.env.DEMO_STAFF_NAME ?? "IT Staff", departmentUid: "IT", locationUid: "LACC", role: "ADMIN", active: true };
  }

  async listTickets(filter: TicketFilter = {}) {
    let tickets = (await this.tickets()).filter((ticket) => submittedWithinLast14Days(ticket.createdAt));
    if (filter.requesterUid || filter.requesterEmail) tickets = tickets.filter((ticket) => ticket.requesterUid === filter.requesterUid || Boolean(filter.requesterEmail && ticket.requesterEmail === filter.requesterEmail.toLowerCase()));
    if (filter.status) tickets = tickets.filter((ticket) => ticket.status === filter.status);
    if (filter.assigneeUid) tickets = tickets.filter((ticket) => ticket.assigneeUid === filter.assigneeUid);
    if (filter.query) { const query = filter.query.toLowerCase(); tickets = tickets.filter((ticket) => [ticket.ticketNumber, ticket.requesterName, ticket.requesterEmail, ticket.subject, ticket.description, ticket.category, ticket.departmentUid, ticket.locationUid].some((value) => value.toLowerCase().includes(query))); }
    return tickets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getTicketByNumber(ticketNumber: string, actor: Employee): Promise<TicketDetail | null> {
    const ticket = (await this.tickets()).find((item) => item.ticketNumber === ticketNumber);
    if (!ticket || !submittedWithinLast14Days(ticket.createdAt)) return null;
    if (!canReadTicket(actor, ticket) && !canManageTickets(actor)) throw new AuthorizationError();
    return { ticket, messages: [], events: [], attachments: [] };
  }

  async createTicket(input: TicketCreateInput, requester: Employee): Promise<Ticket> { void input; void requester; throw new WorkbookUnavailableError("New requests are submitted through the LACC IT request form."); }
  async addMessage(ticketUid: string, input: MessageCreateInput, actor: Employee): Promise<TicketMessage> { void ticketUid; void input; void actor; throw new WorkbookUnavailableError("Messages are not stored in the source request form."); }
  async addAttachment(record: AttachmentRecord, actor: Employee): Promise<void> { void record; void actor; throw new WorkbookUnavailableError("Attachments are not stored in the source request form."); }
  async listEvents(ticketUid: string): Promise<TicketEvent[]> { void ticketUid; return []; }

  async updateTicket(ticketUid: string, input: TicketUpdateInput, actor: Employee): Promise<Ticket> {
    if (!canManageTickets(actor)) throw new AuthorizationError();
    const ticket = (await this.tickets()).find((item) => item.ticketUid === ticketUid);
    if (!ticket) throw new NotFoundError();
    if (ticket.version !== input.expectedVersion) throw new ConflictError();
    const nextStatus = canonicalTicketStatus(input.status ?? ticket.status);
    const now = new Date().toISOString();
    const staff = input.completedBy?.trim() ?? ticket.completedBy ?? "";
    const table = await readGoogleSheetIntakeTable();
    const c = columns(table.headers);
    if (nextStatus === "RESOLVED" && ticket.status !== "RESOLVED" && !input.resolutionNotes?.trim()) throw new WorkbookUnavailableError("Add resolution notes before marking the ticket as Solved.");
    if (nextStatus === "RESOLVED" && c.resolution === undefined) throw new WorkbookUnavailableError("The TICKETS sheet is missing the Resolution Notes column. Contact IT support.");
    if (input.resolutionNotes !== undefined && c.resolution === undefined && input.resolutionNotes.trim() !== ticket.resolutionNotes?.trim()) throw new WorkbookUnavailableError("The TICKETS sheet is missing the Resolution Notes column. Contact IT support.");
    if (c.status === undefined && c.resolved === undefined) throw new WorkbookUnavailableError("The TICKETS sheet is missing a required header.");
    if (nextStatus === "RESOLVED" && c.staff === undefined) throw new WorkbookUnavailableError("The TICKETS sheet is missing a required header.");
    const updates: Array<[string, string]> = [];
    const addUpdate = (index: number | undefined, value: string) => {
      if (index !== undefined) updates.push([columnLetter(index), value]);
    };
    addUpdate(c.status, nextStatus);
    addUpdate(c.updatedAt, now);
    if (nextStatus === "RESOLVED") {
      addUpdate(c.resolved, "TRUE");
      addUpdate(c.staff, staff);
      addUpdate(c.resolvedAt, now);
      addUpdate(c.resolvedAtIso, now);
    } else {
      addUpdate(c.resolved, "FALSE");
      addUpdate(c.resolvedAt, "");
      addUpdate(c.resolvedAtIso, "");
      if (input.completedBy !== undefined) addUpdate(c.staff, staff);
    }
    if (input.resolutionNotes !== undefined) addUpdate(c.resolution, input.resolutionNotes);
    await updateGoogleSheetIntakeRow(ticket.sourceRow, updates, { timestamp: ticket.createdAt, email: ticket.requesterEmail, ticketId: ticket.ticketUid.startsWith("google-row-") ? undefined : ticket.ticketUid, version: ticket.version });
    return { ...ticket, status: nextStatus, completedBy: staff, resolutionNotes: input.resolutionNotes ?? ticket.resolutionNotes, updatedAt: now, resolvedAt: nextStatus === "RESOLVED" ? now : "", version: ticketMetadataVersion(ticket.sourceRow, [now, nextStatus, nextStatus === "RESOLVED" ? now : "", input.resolutionNotes ?? ticket.resolutionNotes ?? "", staff, nextStatus === "RESOLVED" ? "TRUE" : "FALSE"]) };
  }

  async healthCheck(): Promise<HealthCheck> {
    const started = Date.now();
    try { await this.tickets(); return { status: "healthy", backend: "google", workbookReadable: true, workbookWritable: true, schemaVersion: "Google form intake", missingTables: [], problems: [], checkedAt: new Date().toISOString(), latencyMs: Date.now() - started }; }
    catch (error) { return { status: "unconfigured", backend: "google", workbookReadable: false, workbookWritable: false, schemaVersion: null, missingTables: [], problems: [error instanceof Error ? error.message : "Google Sheets check failed."], checkedAt: new Date().toISOString(), latencyMs: Date.now() - started }; }
  }
}
