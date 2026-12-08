import { describe, expect, it } from "vitest";
import {
  automationPayloadPresentation,
  formatAutomationEvent,
  formatAutomationFields,
  formatAutomationRole,
  formatAutomationStatus,
  formatExecutionMode,
  formatJobType,
} from "@/lib/automation-presentation";

describe("automation presentation", () => {
  it("turns a composite request into employee, account, service, and operation details", () => {
    expect(
      automationPayloadPresentation("EMPLOYEE_ONBOARDING", {
        employee: {
          givenName: "Kari",
          surname: "Example",
          displayName: "Kari Example",
          samAccountName: "kexample",
          userPrincipalName: "kexample@example.test",
          email: "kexample@example.test",
          department: "People Services",
          title: "Case Manager",
        },
        createAdAccount: true,
        createMailbox: true,
        createCardholder: false,
        printBadge: false,
      }),
    ).toEqual({
      employeeName: "Kari Example",
      department: "People Services",
      account: "kexample@example.test",
      operations: ["Create Active Directory account", "Enable Exchange mailbox"],
      groupPermissionSummary: "No security groups or permission changes requested.",
      fields: [
        { label: "Employee · Given name", value: "Kari" },
        { label: "Employee · Surname", value: "Example" },
        { label: "Employee · Display name", value: "Kari Example" },
        { label: "Employee · Account name", value: "kexample" },
        { label: "Employee · User principal name", value: "kexample@example.test" },
        { label: "Employee · Email", value: "kexample@example.test" },
        { label: "Employee · Department", value: "People Services" },
        { label: "Employee · Job title", value: "Case Manager" },
        { label: "Create directory account", value: "Requested" },
        { label: "Create Exchange mailbox", value: "Requested" },
        { label: "Create cardholder record", value: "Not requested" },
        { label: "Print badge", value: "Not requested" },
      ],
    });
  });

  it("uses readable labels for statuses, modes, operation types, and audit events", () => {
    expect(formatJobType("IDFLOW_BADGE_PRINT")).toBe("Print badge");
    expect(formatAutomationStatus("PENDING_APPROVAL")).toBe("Waiting for approval");
    expect(formatExecutionMode("SIMULATION_ONLY")).toBe("Simulation only");
    expect(formatAutomationEvent("JOB_STEP_SUCCEEDED")).toBe("Operation completed");
  });

  it("labels legacy portal roles in the shared header", () => {
    expect(formatAutomationRole("IT_AGENT")).toBe("IT Agent");
    expect(formatAutomationRole("EMPLOYEE")).toBe("Employee");
  });

  it("shows requested group and permission fields in readable form", () => {
    expect(
      automationPayloadPresentation("AD_ACCOUNT_CREATE", {
        givenName: "Kari",
        surname: "Example",
        displayName: "Kari Example",
        samAccountName: "kexample",
        userPrincipalName: "kexample@example.test",
        email: "kexample@example.test",
        department: "People Services",
        title: "Case Manager",
        securityGroups: ["Finance Approvers", "VPN Users"],
        permissions: ["Mailbox access"],
      }).groupPermissionSummary,
    ).toBe("Security groups: Finance Approvers, VPN Users. Permissions: Mailbox access.");
  });

  it("renders audit metadata without exposing raw enum labels", () => {
    expect(
      formatAutomationFields({
        jobType: "EMPLOYEE_ONBOARDING",
        executionMode: "Simulation",
        approvalRequired: true,
        authorizedRole: "SUPER_ADMIN",
      }),
    ).toEqual([
      { label: "Request type", value: "Employee onboarding" },
      { label: "Execution mode", value: "Simulation only" },
      { label: "Approval required", value: "Yes" },
      { label: "Authorized role", value: "Super Admin" },
    ]);
  });

  it("formats audit operation keys, events, decisions, and operation lists", () => {
    expect(
      formatAutomationFields({
        stepKey: "idflow-badge-print",
        operation: "ad-account",
        eventType: "JOB_STEP_FAILED",
        decision: "APPROVED",
        operations: ["AD_ACCOUNT_CREATE", "IDFLOW_BADGE_PRINT"],
      }),
    ).toEqual([
      { label: "Operation", value: "Badge printing" },
      { label: "Operation", value: "Active Directory account" },
      { label: "Event type", value: "Operation failed" },
      { label: "Decision", value: "Approved" },
      { label: "Operations", value: "Create Active Directory account, Print badge" },
    ]);
  });
});
