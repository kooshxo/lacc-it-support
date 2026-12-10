export type AutomationPresentationField = { label: string; value: string };

const jobTypeLabels: Record<string, string> = {
  EMPLOYEE_ONBOARDING: "Employee onboarding",
  AD_ACCOUNT_CREATE: "Create Active Directory account",
  EXCHANGE_MAILBOX_ENABLE: "Enable Exchange mailbox",
  IDFLOW_CARDHOLDER_CREATE: "Create ID Flow cardholder",
  IDFLOW_BADGE_PRINT: "Print badge",
};

const statusLabels: Record<string, string> = {
  PENDING: "Not started",
  PENDING_APPROVAL: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  QUEUED: "Queued for worker",
  RUNNING: "In progress",
  COMPLETED: "Completed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  MANUAL_RECONCILIATION: "Needs manual review",
};

const eventLabels: Record<string, string> = {
  JOB_SUBMITTED: "Request submitted",
  JOB_APPROVED: "Request approved",
  JOB_REJECTED: "Request rejected",
  JOB_CLAIMED: "Request picked up by worker",
  JOB_QUEUED: "Request queued for worker",
  JOB_STEP_SUCCEEDED: "Operation completed",
  JOB_STEP_FAILED: "Operation failed",
  JOB_RETRY_SCHEDULED: "Retry scheduled",
  JOB_COMPLETED: "Request completed",
  JOB_FAILED: "Request failed",
  JOB_CANCELLED: "Request cancelled",
  JOB_MANUAL_RECONCILIATION: "Manual review required",
};

const fieldLabels: Record<string, string> = {
  jobType: "Request type",
  status: "Status",
  executionMode: "Execution mode",
  approvalRequired: "Approval required",
  authorizedRole: "Authorized role",
  payloadSha256: "Payload integrity hash",
  workerId: "Worker",
  attemptCount: "Attempt number",
  stepKey: "Operation",
  givenName: "Given name",
  surname: "Surname",
  displayName: "Display name",
  samAccountName: "Account name",
  userPrincipalName: "User principal name",
  email: "Email",
  department: "Department",
  title: "Job title",
  createAdAccount: "Create directory account",
  createMailbox: "Create Exchange mailbox",
  createCardholder: "Create cardholder record",
  printBadge: "Print badge",
  staffName: "Employee name",
  cardholderId: "Cardholder ID",
  securityGroups: "Security groups",
  groups: "Groups",
  groupNames: "Groups",
  requestedGroups: "Requested groups",
  permissions: "Permissions",
  requestedPermissions: "Requested permissions",
  decision: "Decision",
  eventType: "Event type",
  reason: "Decision note",
  errorCode: "Error code",
  errorSummary: "Error summary",
  outcome: "Result",
};

function objectValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function labelForKey(key: string): string {
  if (fieldLabels[key]) return fieldLabels[key];
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function readableValue(key: string, value: unknown): string {
  if (typeof value === "boolean") {
    if (["createAdAccount", "createMailbox", "createCardholder", "printBadge"].includes(key))
      return value ? "Requested" : "Not requested";
    return value ? "Yes" : "No";
  }
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (key === "jobType") return formatJobType(value);
    if (key === "status") return formatAutomationStatus(value);
    if (key === "executionMode") return formatExecutionMode(value);
    if (["stepKey", "operation", "operationType", "operationName"].includes(key))
      return jobTypeLabels[value] ? formatJobType(value) : formatStepName(value);
    if (["event", "eventType"].includes(key)) return formatAutomationEvent(value);
    if (key === "decision") {
      return ({ APPROVED: "Approved", REJECTED: "Rejected" } as Record<string, string>)[value] ?? value;
    }
    if (key === "authorizedRole") {
      return (
        ({ TECHNICIAN: "Technician", ADMIN: "Admin", SUPER_ADMIN: "Super Admin" } as Record<string, string>)[value] ??
        value
      );
    }
    return value;
  }
  if (Array.isArray(value))
    return value
      .map((item) => {
        if (typeof item === "object") return "Details available";
        if (["operations", "operationTypes"].includes(key) && typeof item === "string")
          return jobTypeLabels[item] ? formatJobType(item) : formatStepName(item);
        return String(item);
      })
      .join(", ");
  if (value === null) return "None";
  return "Details available";
}

function flattenFields(value: unknown, path: string[] = []): AutomationPresentationField[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => flattenFields(item, [...path, `Item ${index + 1}`]));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => flattenFields(child, [...path, key]));
  }
  if (!path.length || value === undefined) return [];
  const key = path[path.length - 1];
  const parent = path
    .slice(0, -1)
    .filter((part) => part !== "Item 1")
    .map(labelForKey);
  return [{ label: [...parent, labelForKey(key)].join(" · "), value: readableValue(key, value) }];
}

function requestedGroupPermissionSummary(payload: Record<string, unknown>): string {
  const groups = flattenFields(payload).filter((field) => /\b(group|groups)\b/i.test(field.label));
  const permissions = flattenFields(payload).filter((field) => /permission/i.test(field.label));
  const groupText = groups.map(({ value }) => value).join(", ");
  const permissionText = permissions.map(({ value }) => value).join(", ");
  if (!groupText && !permissionText) return "No security groups or permission changes requested.";
  return (
    [groupText && `Security groups: ${groupText}`, permissionText && `Permissions: ${permissionText}`]
      .filter(Boolean)
      .join(". ") + "."
  );
}

export function automationPayloadPresentation(jobType: string, value: unknown) {
  const payload = objectValue(value);
  const employee = objectValue(payload.employee);
  const identity = Object.keys(employee).length ? employee : payload;
  const firstName = stringValue(identity.givenName);
  const surname = stringValue(identity.surname);
  const employeeName =
    stringValue(identity.displayName) ??
    stringValue(identity.staffName) ??
    ([firstName, surname].filter(Boolean).join(" ") || null);
  const account =
    stringValue(identity.userPrincipalName) ?? stringValue(identity.email) ?? stringValue(identity.samAccountName);
  const operations =
    jobType === "EMPLOYEE_ONBOARDING"
      ? [
          payload.createAdAccount === true && jobTypeLabels.AD_ACCOUNT_CREATE,
          payload.createMailbox === true && jobTypeLabels.EXCHANGE_MAILBOX_ENABLE,
          payload.createCardholder === true && jobTypeLabels.IDFLOW_CARDHOLDER_CREATE,
          payload.printBadge === true && jobTypeLabels.IDFLOW_BADGE_PRINT,
        ].filter((operation): operation is string => typeof operation === "string")
      : [jobTypeLabels[jobType] ?? formatJobType(jobType)];

  const fields = flattenFields(payload);
  if (Object.keys(employee).length) {
    fields.splice(
      0,
      fields.length,
      ...flattenFields({ Employee: employee }).map((field) => ({
        ...field,
        label: field.label.startsWith("Employee ·") ? field.label : `Employee · ${field.label}`,
      })),
      ...flattenFields(Object.fromEntries(Object.entries(payload).filter(([key]) => key !== "employee"))),
    );
  }
  return {
    employeeName,
    department: stringValue(identity.department),
    account,
    operations,
    groupPermissionSummary: requestedGroupPermissionSummary(payload),
    fields,
  };
}

export function formatJobType(value: string): string {
  return (
    jobTypeLabels[value] ??
    value
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/^\w/, (letter) => letter.toUpperCase())
  );
}

export function formatAutomationStatus(value: string): string {
  return (
    statusLabels[value] ??
    value
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/^\w/, (letter) => letter.toUpperCase())
  );
}

export function formatExecutionMode(value: string): string {
  return value === "WINDOWS_LAB" || value === "WindowsLab" ? "Windows lab" : "Simulation only";
}

export function formatAutomationEvent(value: string): string {
  return (
    eventLabels[value] ??
    value
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/^\w/, (letter) => letter.toUpperCase())
  );
}

export function formatAutomationFields(value: Record<string, unknown>): AutomationPresentationField[] {
  return Object.entries(value).flatMap(([key, item]) => {
    if (item !== null && typeof item === "object" && !Array.isArray(item)) {
      return flattenFields(item, [key]);
    }
    return [{ label: labelForKey(key), value: readableValue(key, item) }];
  });
}

export function formatStepName(value: string): string {
  const names: Record<string, string> = {
    "ad-account": "Active Directory account",
    "exchange-mailbox": "Exchange mailbox",
    "idflow-cardholder": "ID Flow cardholder",
    "idflow-badge-print": "Badge printing",
  };
  return names[value] ?? formatAutomationEvent(value);
}

export function formatAutomationResult(value: unknown): string {
  const result = objectValue(value);
  const message = stringValue(result.errorSummary) ?? stringValue(result.summary) ?? stringValue(result.message);
  if (message) return message;
  if (stringValue(result.errorCode))
    return "The worker reported an error. Contact an administrator for technical details.";
  if (Object.keys(result).length)
    return flattenFields(result)
      .map(({ label, value: item }) => `${label}: ${item}`)
      .join(" · ");
  return typeof value === "string" ? value : "No result details returned.";
}

export function formatAutomationRole(value: string): string {
  const roles: Record<string, string> = {
    TECHNICIAN: "Technician",
    ADMIN: "Admin",
    SUPER_ADMIN: "Super Admin",
    IT_AGENT: "IT Agent",
    EMPLOYEE: "Employee",
  };
  return (
    roles[value] ??
    value
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/^\w/, (letter) => letter.toUpperCase())
  );
}
