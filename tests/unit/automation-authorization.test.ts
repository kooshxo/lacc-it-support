import { describe, expect, it } from "vitest";
import {
  canApproveSensitiveJob,
  canManageApplicationRoles,
  canSubmitProvisioningJobs,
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
  it("allows admins to submit provisioning jobs but not technicians", () => {
    expect(canSubmitProvisioningJobs(actor("TECHNICIAN"))).toBe(false);
    expect(canSubmitProvisioningJobs(actor("ADMIN"))).toBe(true);
    expect(canSubmitProvisioningJobs(actor("SUPER_ADMIN"))).toBe(true);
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
