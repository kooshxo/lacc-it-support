import { describe, expect, it } from "vitest";
import {
  canApproveSensitiveJob,
  canManageApplicationRoles,
  canSubmitProvisioningJobs,
  canSubmitAutomationOperations,
  requiresIndependentApproval,
} from "@/lib/domain/automation-authorization";
import { roleFromLegacyAssignment, roles, type Employee } from "@/lib/domain/models";

const actor = (role: Employee["role"], employeeUid = "requester"): Employee => ({
  employeeUid,
  email: `${employeeUid}@thelatincenter.org`,
  displayName: employeeUid,
  departmentUid: "",
  locationUid: "",
  role,
  active: true,
});

describe("application roles", () => {
  it("defines only the three approved staff roles", () => {
    expect(roles).toEqual(["TECHNICIAN", "ADMIN", "SUPER_ADMIN"]);
  });

  it("maps existing IT allowlist role values without promoting admins", () => {
    expect(roleFromLegacyAssignment("EMPLOYEE")).toBeNull();
    expect(roleFromLegacyAssignment("IT_AGENT")).toBe("TECHNICIAN");
    expect(roleFromLegacyAssignment("ADMIN")).toBe("ADMIN");
    expect(roleFromLegacyAssignment("SUPER_ADMIN")).toBe("SUPER_ADMIN");
    expect(roleFromLegacyAssignment("unknown")).toBeNull();
  });
});

describe("automation authorization", () => {
  it("allows technicians to submit supported cardholder and badge operations", () => {
    expect(canSubmitProvisioningJobs(actor("TECHNICIAN"))).toBe(true);
    expect(canSubmitAutomationOperations(actor("TECHNICIAN"), ["IDFLOW_CARDHOLDER_CREATE"])).toBe(true);
    expect(canSubmitAutomationOperations(actor("TECHNICIAN"), ["IDFLOW_BADGE_PRINT"])).toBe(true);
    expect(canSubmitAutomationOperations(actor("TECHNICIAN"), ["AD_ACCOUNT_CREATE"])).toBe(false);
    expect(canSubmitAutomationOperations(actor("TECHNICIAN"), ["EXCHANGE_MAILBOX_ENABLE"])).toBe(false);
  });

  it("authorizes every selected onboarding component independently", () => {
    expect(canSubmitAutomationOperations(actor("TECHNICIAN"), ["IDFLOW_CARDHOLDER_CREATE", "IDFLOW_BADGE_PRINT"])).toBe(
      true,
    );
    expect(canSubmitAutomationOperations(actor("TECHNICIAN"), ["IDFLOW_CARDHOLDER_CREATE", "AD_ACCOUNT_CREATE"])).toBe(
      false,
    );
    expect(
      canSubmitAutomationOperations(actor("ADMIN"), [
        "AD_ACCOUNT_CREATE",
        "EXCHANGE_MAILBOX_ENABLE",
        "IDFLOW_CARDHOLDER_CREATE",
      ]),
    ).toBe(true);
    expect(
      canSubmitAutomationOperations(actor("SUPER_ADMIN"), [
        "AD_ACCOUNT_CREATE",
        "EXCHANGE_MAILBOX_ENABLE",
        "IDFLOW_BADGE_PRINT",
      ]),
    ).toBe(true);
    expect(canSubmitAutomationOperations(actor("SUPER_ADMIN"), [])).toBe(false);
  });

  it("requires independent approval only for privileged sensitive and destructive operations", () => {
    expect(requiresIndependentApproval("ADMIN", "FEENICS_ACCESS")).toBe(true);
    expect(requiresIndependentApproval("ADMIN", "CF4K_PIN_MANAGEMENT")).toBe(true);
    expect(requiresIndependentApproval("ADMIN", "CF4K_ACCESS_MANAGEMENT")).toBe(true);
    expect(requiresIndependentApproval("ADMIN", "DESTRUCTIVE_OPERATION")).toBe(true);
    expect(requiresIndependentApproval("SUPER_ADMIN", "FEENICS_ACCESS")).toBe(false);
    expect(requiresIndependentApproval("SUPER_ADMIN", "CF4K_PIN_MANAGEMENT")).toBe(false);
    expect(requiresIndependentApproval("SUPER_ADMIN", "CF4K_ACCESS_MANAGEMENT")).toBe(false);
    expect(requiresIndependentApproval("SUPER_ADMIN", "DESTRUCTIVE_OPERATION")).toBe(true);
    expect(requiresIndependentApproval("TECHNICIAN", "DESTRUCTIVE_OPERATION")).toBe(true);
  });

  it("allows admins and super admins to submit AD, Exchange, and ID Flow operations", () => {
    expect(canSubmitProvisioningJobs(actor("ADMIN"))).toBe(true);
    expect(canSubmitProvisioningJobs(actor("SUPER_ADMIN"))).toBe(true);
    expect(canSubmitAutomationOperations(actor("ADMIN"), ["AD_ACCOUNT_CREATE", "EXCHANGE_MAILBOX_ENABLE"])).toBe(true);
    expect(canSubmitAutomationOperations(actor("ADMIN"), ["IDFLOW_CARDHOLDER_CREATE", "IDFLOW_BADGE_PRINT"])).toBe(
      true,
    );
  });

  it("limits approval and role management to a different super admin", () => {
    expect(canApproveSensitiveJob(actor("ADMIN"), "requester")).toBe(false);
    expect(canApproveSensitiveJob(actor("SUPER_ADMIN", "approver"), "requester")).toBe(true);
    expect(canApproveSensitiveJob(actor("SUPER_ADMIN", "requester"), "requester")).toBe(false);
    expect(
      canApproveSensitiveJob(
        { ...actor("SUPER_ADMIN", "same-email"), applicationUserId: "approver-id" },
        "requester-id",
      ),
    ).toBe(true);
    expect(
      canApproveSensitiveJob(
        { ...actor("SUPER_ADMIN", "same-email"), applicationUserId: "requester-id" },
        "requester-id",
      ),
    ).toBe(false);
    expect(canManageApplicationRoles(actor("ADMIN"))).toBe(false);
    expect(canManageApplicationRoles(actor("SUPER_ADMIN"))).toBe(true);
  });
});
