import type { Employee } from "./models";

export function canSubmitProvisioningJobs(actor: Employee) {
  return actor.role === "ADMIN" || actor.role === "SUPER_ADMIN";
}

export function canApproveSensitiveJob(actor: Employee, requesterUid: string) {
  return actor.role === "SUPER_ADMIN" && (actor.applicationUserId ?? actor.employeeUid) !== requesterUid;
}

export function canManageApplicationRoles(actor: Employee) {
  return actor.role === "SUPER_ADMIN";
}
