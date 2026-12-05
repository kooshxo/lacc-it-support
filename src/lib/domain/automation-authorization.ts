import type { Employee, Role } from "./models";

export type AutomationOperation =
  | "AD_ACCOUNT_CREATE"
  | "EXCHANGE_MAILBOX_ENABLE"
  | "IDFLOW_CARDHOLDER_CREATE"
  | "IDFLOW_BADGE_PRINT"
  | "FEENICS_ACCESS"
  | "CF4K_PIN_MANAGEMENT"
  | "CF4K_ACCESS_MANAGEMENT"
  | "DESTRUCTIVE_OPERATION";

const knownOperations = new Set<AutomationOperation>([
  "AD_ACCOUNT_CREATE",
  "EXCHANGE_MAILBOX_ENABLE",
  "IDFLOW_CARDHOLDER_CREATE",
  "IDFLOW_BADGE_PRINT",
  "FEENICS_ACCESS",
  "CF4K_PIN_MANAGEMENT",
  "CF4K_ACCESS_MANAGEMENT",
  "DESTRUCTIVE_OPERATION",
]);

export function canSubmitProvisioningJobs(actor: Employee) {
  return actor.role === "TECHNICIAN" || actor.role === "ADMIN" || actor.role === "SUPER_ADMIN";
}

export function canExecuteOperation(role: Employee["role"], operation: string) {
  if (!knownOperations.has(operation as AutomationOperation)) return false;
  switch (role) {
    case "TECHNICIAN":
      return operation === "IDFLOW_CARDHOLDER_CREATE" || operation === "IDFLOW_BADGE_PRINT";
    case "ADMIN":
      return operation !== "DESTRUCTIVE_OPERATION";
    case "SUPER_ADMIN":
      return true;
    default:
      return false;
  }
}

export function canSubmitAutomationOperations(actor: Employee, operations: readonly string[]) {
  return operations.length > 0 && operations.every((operation) => canExecuteOperation(actor.role, operation));
}

export function requiresIndependentApproval(role: Role, operation: string) {
  if (!knownOperations.has(operation as AutomationOperation)) return true;
  if (operation === "DESTRUCTIVE_OPERATION") return true;
  return (
    role === "ADMIN" &&
    (operation === "FEENICS_ACCESS" || operation === "CF4K_PIN_MANAGEMENT" || operation === "CF4K_ACCESS_MANAGEMENT")
  );
}

export function canApproveSensitiveJob(actor: Employee, requesterUid: string) {
  return actor.role === "SUPER_ADMIN" && (actor.applicationUserId ?? actor.employeeUid) !== requesterUid;
}

export function canManageApplicationRoles(actor: Employee) {
  return actor.role === "SUPER_ADMIN";
}
