import { roles, type Employee, type MessageType, type Priority, type Ticket } from "./models";

export function canReadTicket(actor: Employee, ticket: Ticket) {
  return ticket.ticketUid.length > 0 && roles.includes(actor.role);
}

export function canManageTickets(actor: Employee) {
  return ["TECHNICIAN", "ADMIN", "SUPER_ADMIN"].includes(actor.role);
}

export function canAccessAdmin(actor: Employee) {
  return actor.role === "ADMIN" || actor.role === "SUPER_ADMIN";
}

export function canCreateMessage(actor: Employee, ticket: Ticket, type: MessageType) {
  return canReadTicket(actor, ticket) && (type === "PUBLIC_REPLY" || type === "INTERNAL_NOTE");
}

export function suggestedPriority(input: {
  impact: "ONE" | "SEVERAL" | "MANY";
  workBlocked: boolean;
  workaroundAvailable: boolean;
}): Priority {
  if (input.impact === "MANY" && input.workBlocked && !input.workaroundAvailable) return "P1";
  if (input.workBlocked && !input.workaroundAvailable) return "P2";
  if (input.impact !== "ONE" && !input.workaroundAvailable) return "P2";
  if (!input.workBlocked && input.workaroundAvailable) return "P4";
  return "P3";
}
