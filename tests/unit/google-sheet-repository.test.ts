import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { readTable, updateRow } = vi.hoisted(() => ({ readTable: vi.fn(), updateRow: vi.fn() }));
vi.mock("@/lib/google-sheets/client", () => ({ readGoogleSheetIntakeTable: readTable, updateGoogleSheetIntakeRow: updateRow, columnLetter: (index: number) => { let n = index + 1, result = ""; while (n > 0) { const r = (n - 1) % 26; result = String.fromCharCode(65 + r) + result; n = Math.floor((n - 1) / 26); } return result; } }));

import { GoogleSheetTicketRepository } from "@/lib/google-sheets/repository";

const headers = ["Timestamp", "LACC work email / Correo electrónico del LACC", "Department / Departamento", "Phone", "Extension", "What do you need? / ¿Qué necesita?", "Badge", "Badge name", "Describe your problem / Describa su problema", "Describe the badge or access you need", "Existing badge", "Site / building where help is needed", "Full name", "Site / building", "Requester Full Name / Nombre completo del solicitante", "Resolved ?", "Staff Resolved", "Ticket ID", "Status", "Resolved At", "Resolution Details", "Last Updated At"];
const recentSubmission = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();
const oldSubmission = () => new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
const row = (timestamp: string, overrides: Record<number, string> = []) => {
  const values = Array(22).fill("") as string[]; values[0] = timestamp; values[1] = "person@thelatincenter.org"; values[2] = "ECS"; values[5] = "Other / Otro"; values[8] = "Laptop issue"; values[11] = "Main Building"; values[12] = "Access person"; values[15] = "FALSE";
  for (const [key, value] of Object.entries(overrides)) values[Number(key)] = value;
  return values;
};
const productionHeaders = ["Z\u0001 ", "Full Name / Nombre y apellido", "Extension # / # de extensión", "LACC's Cellphone contact # / # de celular del Centro para contacto", "LACC's e-mail / Correo Electrónico del LACC", "In which department do you work?", "In which site is the support needed? / En que edificio se necesita el soporte?", "Please provide us with more detail of your request? / Por favor compártanos más detalle de su requerimiento?", "Please check all IT needs / Por favor indique todos los requerimnientos de IT que necesitará?", "Your supervisor's LACC's e-mail / Correo Electrónico del LACC de tu supervisor.", "Was it solved?", "Type of propblem?", "How did the problem was solved?", "", "please inidcate the date of when the case was solved", "Completed with time Stamp", "", "Staff working the request / staff tomando la solicitud", "Ticket Number"];
const productionRow = (overrides: Record<number, string> = {}) => {
  const values = Array(productionHeaders.length).fill("") as string[];
  values[0] = recentSubmission(); values[1] = "Test Requester"; values[2] = "4321"; values[3] = "302-555-0100";
  values[4] = "requester@example.invalid"; values[5] = "Operations"; values[6] = "Main Building";
  values[7] = "Cannot connect to Wi-Fi"; values[8] = "Laptop / Wi-Fi"; values[9] = "supervisor@example.invalid";
  values[10] = "FALSE"; values[11] = "Internet / Wi-Fi"; values[17] = "Technician"; values[18] = "ticket-production-schema";
  for (const [key, value] of Object.entries(overrides)) values[Number(key)] = value;
  return values;
};

describe("Google Sheets ticket adapter", () => {
  beforeEach(() => { readTable.mockReset(); updateRow.mockReset(); readTable.mockResolvedValue({ headers, rows: [] }); });

  it("uses the Q identity when present and ignores submissions outside the rolling 14-day window", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(oldSubmission()), row(recentSubmission(), { 17: "ticket-stable-1" })] });
    const tickets = await new GoogleSheetTicketRepository().listTickets();
    expect(tickets).toHaveLength(1);
    expect(tickets[0].ticketUid).toBe("ticket-stable-1");
  });

  it("reads requester name from its header rather than a fixed column", async () => {
    const reordered = [...headers];
    const nameIndex = reordered.indexOf("Requester Full Name / Nombre completo del solicitante");
    reordered.splice(nameIndex, 1);
    reordered.splice(3, 0, "Requester Full Name / Nombre completo del solicitante");
    const values = row(recentSubmission());
    values[nameIndex] = "Ana Test";
    values.splice(nameIndex, 1);
    values.splice(3, 0, "Ana Test");
    readTable.mockResolvedValue({ headers: reordered, rows: [values] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];
    expect(ticket.requesterName).toBe("Ana Test");
  });

  it("falls back to O/P when R:U metadata is blank", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(recentSubmission(), { 15: "TRUE", 16: "Jose" })] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];
    expect(ticket.status).toBe("RESOLVED");
    expect(ticket.completedBy).toBe("Jose");
  });

  it("persists Received → In Progress → Solved → Reopened with metadata", async () => {
    const values = row(recentSubmission(), { 17: "ticket-stable-2" });
    readTable.mockResolvedValue({ headers, rows: [values] });
    const repo = new GoogleSheetTicketRepository(); const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];
    await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-1", status: "IN_PROGRESS" }, actor!);
    expect(updateRow).toHaveBeenLastCalledWith(2, expect.arrayContaining([["S", "IN_PROGRESS"]]), expect.any(Object));
    await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-2", status: "RESOLVED", completedBy: "Duane", resolutionNotes: "Fixed" }, actor!);
    expect(updateRow).toHaveBeenLastCalledWith(2, expect.arrayContaining([["S", "RESOLVED"], ["Q", "Duane"], ["U", "Fixed"]]), expect.any(Object));
    await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-3", status: "NEW" }, actor!);
    expect(updateRow).toHaveBeenLastCalledWith(2, expect.arrayContaining([["S", "NEW"], ["P", "FALSE"], ["T", ""]]), expect.any(Object));
  });

  it("rejects stale versions before writing", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(recentSubmission())] });
    const repo = new GoogleSheetTicketRepository(); const actor = await repo.getEmployeeByEmail("it@thelatincenter.org"); const ticket = (await repo.listTickets())[0];
    await expect(repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version + 1, operationUid: "op-stale", status: "RESOLVED" }, actor!)).rejects.toThrow("changed since");
    expect(updateRow).not.toHaveBeenCalled();
  });

  it("maps every non-empty employee-entered field from the Production response schema", async () => {
    readTable.mockResolvedValue({ headers: productionHeaders, rows: [productionRow()] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];
    expect(ticket).toMatchObject({ requesterName: "Test Requester", requesterEmail: "requester@example.invalid", departmentUid: "Operations", locationUid: "Main Building", category: "Internet / Wi-Fi", description: "Cannot connect to Wi-Fi" });
    expect(ticket.submittedFields).toEqual(expect.arrayContaining([
      { label: "Full name", value: "Test Requester", section: "contact" },
      { label: "Extension", value: "4321", section: "contact" },
      { label: "Phone", value: "302-555-0100", section: "contact", link: "tel" },
      { label: "Work email", value: "requester@example.invalid", section: "contact", link: "mailto" },
      { label: "Department", value: "Operations", section: "location" },
      { label: "Location", value: "Main Building", section: "location" },
      { label: "Request details", value: "Cannot connect to Wi-Fi", section: "request" },
      { label: "Requested IT needs", value: "Laptop / Wi-Fi", section: "request" },
      { label: "Supervisor email", value: "supervisor@example.invalid", section: "contact", link: "mailto" },
      { label: "Request type", value: "Internet / Wi-Fi", section: "request" },
    ]));
    expect(ticket.submittedFields?.map(({ label }) => label)).not.toContain("Was it solved");
    expect(ticket.submittedFields?.map(({ label }) => label)).not.toContain("Staff working the request");
  });

  it("omits absent optional Production fields and retains only answers available in historical rows", async () => {
    readTable.mockResolvedValue({ headers: productionHeaders, rows: [productionRow({ 2: "", 3: "", 8: "", 9: "" })] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];
    expect(ticket.submittedFields?.some(({ label }) => ["Phone", "Extension", "Requested IT needs", "Supervisor email"].includes(label))).toBe(false);
  });

  it("does not return out-of-window tickets through direct detail reads", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(oldSubmission(), { 17: "old-ticket" })] });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    await expect(repo.getTicketByNumber("GS-2", actor!)).resolves.toBeNull();
  });
});
