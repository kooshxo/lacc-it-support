export const roles = ["TECHNICIAN", "ADMIN", "SUPER_ADMIN"] as const;
export type Role = (typeof roles)[number];

export function roleFromLegacyAssignment(value: string): Role | null {
  switch (value.trim().toUpperCase()) {
    case "IT_AGENT":
    case "TECHNICIAN":
      return "TECHNICIAN";
    case "ADMIN":
      return "ADMIN";
    case "SUPER_ADMIN":
      return "SUPER_ADMIN";
    default:
      return null;
  }
}

/** Statuses staff may set. Legacy values remain readable for imported records. */
export const ticketStatuses = ["NEW", "IN_PROGRESS", "RESOLVED"] as const;
export const legacyTicketStatuses = ["ASSIGNED", "WAITING_ON_USER", "WAITING_ON_VENDOR", "CLOSED"] as const;
export type EditableTicketStatus = (typeof ticketStatuses)[number];
export type TicketStatus = EditableTicketStatus | (typeof legacyTicketStatuses)[number];

export const priorities = ["P1", "P2", "P3", "P4"] as const;
export type Priority = (typeof priorities)[number];

export const messageTypes = ["EMPLOYEE_REPLY", "PUBLIC_REPLY", "INTERNAL_NOTE"] as const;
export type MessageType = (typeof messageTypes)[number];

export interface Employee {
  applicationUserId?: string;
  employeeUid: string;
  email: string;
  displayName: string;
  departmentUid: string;
  locationUid: string;
  role: Role | "EMPLOYEE" | "IT_AGENT";
  active: boolean;
}

export interface Ticket {
  ticketUid: string;
  ticketNumber: string;
  operationUid: string;
  requesterUid: string;
  requesterEmail: string;
  requesterName: string;
  subject: string;
  description: string;
  category: string;
  priority: Priority;
  status: TicketStatus;
  assigneeUid: string;
  departmentUid: string;
  locationUid: string;
  assetUid: string;
  impact: "ONE" | "SEVERAL" | "MANY";
  workBlocked: boolean;
  workaroundAvailable: boolean;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string;
  /** Set when an explicitly solved ticket is reopened; preserves older source completion fields. */
  reopenedAt?: string;
  /** The person who actually completed the work; never inferred from shared login identity. */
  completedBy?: string;
  version: number;
  /** Source-of-truth fields; historical staff is not an active assignment. */
  historicalStaff?: string;
  resolutionNotes?: string;
  sourceSolvedValue?: string;
  sourceSolvedDate?: string;
  completionTimestamp?: string;
  sourceTicketNumber?: string;
  sourceSpreadsheetRow?: number;
  /** Google Forms submissions are email-claimed, not identity-verified. */
  requesterIdentityVerified?: boolean;
  sourceFormId?: string;
  sourceFormResponseId?: string;
  /** Employee-entered values read from the source submission, kept separate from workflow metadata. */
  submittedFields?: Array<{
    label: string;
    value: string;
    section: "contact" | "location" | "request" | "other";
    link?: "tel" | "mailto";
  }>;
}

export interface TicketMessage {
  messageUid: string;
  operationUid: string;
  ticketUid: string;
  authorUid: string;
  authorName: string;
  type: MessageType;
  body: string;
  createdAt: string;
}

export interface TicketEvent {
  eventUid: string;
  operationUid: string;
  ticketUid: string;
  actorUid: string;
  eventType: string;
  field: string;
  oldValue: string;
  newValue: string;
  createdAt: string;
}

export interface AttachmentRecord {
  attachmentUid: string;
  operationUid: string;
  ticketUid: string;
  filename: string;
  storageReference: string;
  mimeType: string;
  size: number;
  uploadedBy: string;
  uploadedAt: string;
}

export interface TicketDetail { ticket: Ticket; messages: TicketMessage[]; events: TicketEvent[]; attachments: AttachmentRecord[] }

export interface HealthCheck {
  status: "healthy" | "degraded" | "unconfigured";
  backend: "graph" | "fixture" | "google" | "sql";
  workbookReadable: boolean;
  workbookWritable: boolean;
  schemaVersion: string | null;
  missingTables: string[];
  problems: string[];
  checkedAt: string;
  latencyMs: number;
}
