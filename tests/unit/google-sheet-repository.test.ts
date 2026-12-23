import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { readTable, updateRow } = vi.hoisted(() => ({ readTable: vi.fn(), updateRow: vi.fn() }));
vi.mock("@/lib/google-sheets/client", () => ({ readGoogleSheetIntakeTable: readTable, updateGoogleSheetIntakeRow: updateRow, columnLetter: (index: number) => { let n = index + 1, result = ""; while (n > 0) { const r = (n - 1) % 26; result = String.fromCharCode(65 + r) + result; n = Math.floor((n - 1) / 26); } return result; } }));

import { GoogleSheetTicketRepository } from "@/lib/google-sheets/repository";

const headers = ["Timestamp", "LACC work email / Correo electrónico del LACC", "Department / Departamento", "Phone", "Extension", "What do you need? / ¿Qué necesita?", "Badge", "Badge name", "Describe your problem / Describa su problema", "Describe the badge or access you need", "Existing badge", "Site / building where help is needed", "Full name", "Site / building", "Requester Full Name / Nombre completo del solicitante", "Resolved ?", "Staff Resolved", "Ticket ID", "Status", "Resolved At", "Resolution Details", "Last Updated At", "Resolution Notes"];
const row = (timestamp: string, overrides: Record<number, string> = []) => {
  const values = Array(23).fill("") as string[]; values[0] = timestamp; values[1] = "person@thelatincenter.org"; values[2] = "ECS"; values[5] = "Other / Otro"; values[8] = "Laptop issue"; values[11] = "Main Building"; values[12] = "Access person"; values[15] = "FALSE";
  for (const [key, value] of Object.entries(overrides)) values[Number(key)] = value;
  return values;
};
const recentSubmission = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();
const productionHeaders = ["Z\u0001 ", "Full Name / Nombre y apellido", "Extension # / # de extensión", "LACC's Cellphone contact # / # de celular del Centro para contacto", "LACC's e-mail / Correo Electrónico del LACC", "In which department do you work?", "In which site is the support needed? / En que edificio se necesita el soporte?", "Please provide us with more detail of your request? / Por favor compártanos más detalle de su requerimiento?", "Please check all IT needs / Por favor indique todos los requerimnientos de IT que necesitará?", "Your supervisor's LACC's e-mail / Correo Electrónico del LACC de tu supervisor.", "Was it solved?", "Type of propblem?", "How did the problem was solved?", "", "please inidcate the date of when the case was solved", "Completed with time Stamp", "", "Staff working the request / staff tomando la solicitud", "Ticket Number"];
const productionRow = (overrides: Record<number, string> = {}) => {
  const values = Array(productionHeaders.length).fill("") as string[];
  values[0] = recentSubmission();
  values[1] = "Test Requester";
  values[2] = "4321";
  values[3] = "302-555-0100";
  values[4] = "requester@example.invalid";
  values[5] = "Operations";
  values[6] = "Main Building";
  values[7] = "Cannot connect to Wi-Fi";
  values[8] = "Laptop / Wi-Fi";
  values[9] = "supervisor@example.invalid";
  values[10] = "FALSE";
  values[11] = "Internet / Wi-Fi";
  values[17] = "Technician";
  values[18] = "ticket-production-schema";
  for (const [key, value] of Object.entries(overrides)) values[Number(key)] = value;
  return values;
};

describe("Google Sheets ticket adapter", () => {
  beforeEach(() => { readTable.mockReset(); updateRow.mockReset(); readTable.mockResolvedValue({ headers, rows: [] }); });

  it("maps all employee-entered fields from the Production response schema", async () => {
    readTable.mockResolvedValue({ headers: productionHeaders, rows: [productionRow()] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];

    expect(ticket).toMatchObject({
      requesterName: "Test Requester",
      requesterEmail: "requester@example.invalid",
      departmentUid: "Operations",
      locationUid: "Main Building",
      category: "Internet / Wi-Fi",
      description: "Cannot connect to Wi-Fi",
    });
    expect(ticket.submittedFields).toEqual(expect.arrayContaining([
      { label: "Full name", value: "Test Requester", section: "contact" },
      { label: "Phone", value: "302-555-0100", section: "contact", link: "tel" },
      { label: "Extension", value: "4321", section: "contact" },
      { label: "Work email", value: "requester@example.invalid", section: "contact", link: "mailto" },
      { label: "Department", value: "Operations", section: "location" },
      { label: "Location", value: "Main Building", section: "location" },
      { label: "Request details", value: "Cannot connect to Wi-Fi", section: "request" },
      { label: "Requested IT needs", value: "Laptop / Wi-Fi", section: "request" },
      { label: "Supervisor email", value: "supervisor@example.invalid", section: "contact", link: "mailto" },
      { label: "Request type", value: "Internet / Wi-Fi", section: "request" },
    ]));
  });

  it("keeps optional Production intake fields empty when historical rows do not contain answers", async () => {
    readTable.mockResolvedValue({ headers: productionHeaders, rows: [productionRow({ 2: "", 3: "", 9: "", 8: "" })] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];

    expect(ticket.submittedFields?.some(({ label }) => ["Phone", "Extension", "Supervisor email", "Requested IT needs"].includes(label))).toBe(false);
  });

  it("preserves additional answers from historical intake columns", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(recentSubmission(), { 3: "302-555-0199", 4: "5678", 6: "Badge", 7: "Ana Rivera", 9: "Needs access to the east entrance", 10: "Existing badge: 12345" })] });
    const ticket = (await new GoogleSheetTicketRepository().listTickets())[0];

    expect(ticket.submittedFields).toEqual(expect.arrayContaining([
      { label: "Phone", value: "302-555-0199", section: "contact", link: "tel" },
      { label: "Extension", value: "5678", section: "contact" },
      { label: "Badge", value: "Badge", section: "other" },
      { label: "Badge name", value: "Ana Rivera", section: "other" },
      { label: "Access details", value: "Needs access to the east entrance", section: "request" },
      { label: "Existing badge", value: "Existing badge: 12345", section: "other" },
    ]));
  });

  it("keeps Production status and completion columns writable", async () => {
    const values = productionRow({ 10: "FALSE" });
    readTable.mockResolvedValue({ headers: productionHeaders, rows: [values] });
    updateRow.mockImplementation(async (_row, updates: Array<[string, string]>) => {
      for (const [column, value] of updates) {
        const index = [...column].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
        values[index] = value;
      }
    });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];

    const updated = await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-production", status: "RESOLVED", completedBy: "Technician", resolutionNotes: "Reset the wireless adapter" }, actor!);

    expect(updateRow).toHaveBeenCalledWith(2, expect.arrayContaining([["K", "TRUE"], ["R", "Technician"], ["O", expect.any(String)], ["P", expect.any(String)], ["M", "Reset the wireless adapter"]]), expect.any(Object));
    expect(updated.status).toBe("RESOLVED");
  });

  it("uses the Q identity when present and ignores submissions outside the rolling window", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString()), row(recentSubmission(), { 17: "ticket-stable-1" })] });
    const tickets = await new GoogleSheetTicketRepository().listTickets();
    expect(tickets).toHaveLength(1);
    expect(tickets[0].ticketUid).toBe("ticket-stable-1");
  });

  it("filters by original submission time across lists, searches, and status views", async () => {
    const now = Date.now();
    const recentResolved = new Date(now - 13 * 24 * 60 * 60 * 1000).toISOString();
    const recentOpen = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const old = new Date(now - 15 * 24 * 60 * 60 * 1000).toISOString();
    const updated = new Date(now - 60 * 1000).toISOString();
    readTable.mockResolvedValue({ headers, rows: [
      row(recentResolved, { 8: "recent request", 17: "recent-ticket", 18: "RESOLVED", 19: updated, 21: updated }),
      row(recentOpen, { 8: "recent open request", 17: "recent-open-ticket", 18: "NEW" }),
      row(old, { 8: "old request", 17: "old-ticket", 18: "RESOLVED", 19: updated, 21: updated }),
    ] });

    const repo = new GoogleSheetTicketRepository();
    expect((await repo.listTickets()).map((ticket) => ticket.ticketUid)).toEqual(["recent-open-ticket", "recent-ticket"]);
    expect((await repo.listTickets({ query: "old request" })).map((ticket) => ticket.ticketUid)).toEqual([]);
    expect((await repo.listTickets({ status: "RESOLVED" })).map((ticket) => ticket.ticketUid)).toEqual(["recent-ticket"]);
  });

  it("hides historical submissions from direct ticket detail reads", async () => {
    const old = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
    readTable.mockResolvedValue({ headers, rows: [row(old, { 17: "old-ticket", 21: recentSubmission() })] });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");

    await expect(repo.getTicketByNumber("GS-2", actor!)).resolves.toBeNull();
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

  it("persists Received → Solved → Reopened with metadata", async () => {
    const values = row(recentSubmission(), { 17: "ticket-stable-2" });
    readTable.mockResolvedValue({ headers, rows: [values] });
    updateRow.mockImplementation(async (_row, updates: Array<[string, string]>) => {
      for (const [column, value] of updates) {
        const index = [...column].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
        values[index] = value;
      }
    });
    const repo = new GoogleSheetTicketRepository(); const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];
    const active = await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-1", status: "NEW" }, actor!);
    expect(updateRow).toHaveBeenLastCalledWith(2, expect.arrayContaining([["S", "NEW"]]), expect.any(Object));
    const solved = await repo.updateTicket(ticket.ticketUid, { expectedVersion: active.version, operationUid: "op-2", status: "RESOLVED", completedBy: "Duane", resolutionNotes: "Fixed" }, actor!);
    expect(updateRow).toHaveBeenLastCalledWith(2, expect.arrayContaining([["S", "RESOLVED"], ["Q", "Duane"], ["W", "Fixed"]]), expect.any(Object));
    expect((updateRow.mock.calls[1][1] as Array<[string, string]>).every(([column]) => column.length > 0)).toBe(true);
    const reopened = await repo.updateTicket(ticket.ticketUid, { expectedVersion: solved.version, operationUid: "op-3", status: "NEW", resolutionNotes: solved.resolutionNotes }, actor!);
    expect(updateRow).toHaveBeenLastCalledWith(2, expect.arrayContaining([["S", "NEW"], ["P", "FALSE"], ["T", ""]]), expect.any(Object));
    expect(updateRow.mock.calls[2][1]).toEqual(expect.arrayContaining([["W", "Fixed"]]));
    expect(reopened.resolutionNotes).toBe("Fixed");
    const detail = await repo.getTicketByNumber(ticket.ticketNumber, actor!);
    expect(detail?.ticket).toMatchObject({ status: "NEW", resolutionNotes: "Fixed" });
  });

  it("requires notes to newly solve a ticket and accepts the appended Resolution Notes header", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(recentSubmission(), { 17: "ticket-notes", 20: "Old notes", 22: "" })] });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];
    expect(ticket.resolutionNotes).toBe("Old notes");

    await expect(repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-no-notes", status: "RESOLVED" }, actor!))
      .rejects.toThrow("Add resolution notes");
    expect(updateRow).not.toHaveBeenCalled();

    const saved = await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-notes", status: "RESOLVED", resolutionNotes: "Reinstalled the VPN profile" }, actor!);
    expect(updateRow).toHaveBeenCalledWith(2, expect.arrayContaining([["W", "Reinstalled the VPN profile"]]), expect.any(Object));
    expect(saved.resolutionNotes).toBe("Reinstalled the VPN profile");
  });

  it("fails before changing status if the Resolution Notes column is missing", async () => {
    const noResolutionColumn = headers.filter((header) => header !== "Resolution Notes");
    readTable.mockResolvedValue({ headers: noResolutionColumn, rows: [row(recentSubmission(), { 17: "ticket-no-notes-column" })] });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];

    await expect(repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-no-column", status: "RESOLVED", resolutionNotes: "Fixed" }, actor!))
      .rejects.toThrow("missing the Resolution Notes column");
    expect(updateRow).not.toHaveBeenCalled();
  });

  it("omits absent optional columns instead of building invalid write ranges", async () => {
    const legacyHeaders = headers.filter((header) => !["Resolution Details", "Last Updated At"].includes(header));
    const values = row(recentSubmission(), { 17: "ticket-legacy" });
    readTable.mockResolvedValue({ headers: legacyHeaders, rows: [values.filter((_, index) => legacyHeaders.includes(headers[index]))] });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];

    await repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-legacy", status: "NEW" }, actor!);

    const updates = updateRow.mock.calls[0][1] as Array<[string, string]>;
    expect(updates).toEqual(expect.arrayContaining([["S", "NEW"]]));
    expect(updates.some(([column]) => column.length === 0)).toBe(false);
    expect(updates.some(([column]) => column === "U" || column === "V")).toBe(false);
  });

  it("rejects resolution when no status column can persist the state", async () => {
    const incompleteHeaders = headers.filter((header) => !["Resolved ?", "Status"].includes(header));
    const values = row(recentSubmission());
    readTable.mockResolvedValue({ headers: incompleteHeaders, rows: [values.filter((_, index) => incompleteHeaders.includes(headers[index]))] });
    const repo = new GoogleSheetTicketRepository();
    const actor = await repo.getEmployeeByEmail("it@thelatincenter.org");
    const ticket = (await repo.listTickets())[0];

    await expect(repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version, operationUid: "op-no-state", status: "RESOLVED", completedBy: "Duane", resolutionNotes: "Fixed" }, actor!))
      .rejects.toThrow("The TICKETS sheet is missing a required header.");
    expect(updateRow).not.toHaveBeenCalled();
  });

  it("rejects stale versions before writing", async () => {
    readTable.mockResolvedValue({ headers, rows: [row(recentSubmission())] });
    const repo = new GoogleSheetTicketRepository(); const actor = await repo.getEmployeeByEmail("it@thelatincenter.org"); const ticket = (await repo.listTickets())[0];
    await expect(repo.updateTicket(ticket.ticketUid, { expectedVersion: ticket.version + 1, operationUid: "op-stale", status: "RESOLVED" }, actor!)).rejects.toThrow("changed since");
    expect(updateRow).not.toHaveBeenCalled();
  });
});
