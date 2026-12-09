import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { listAutomationAuditEvents } from "@/lib/automation-audit";
import {
  createApplicationUserForAdmin,
  listApplicationUsersForAdmin,
  updateApplicationUserAccess,
} from "@/lib/application-user-admin";
import type { Employee } from "@/lib/domain/models";
import { getPool } from "@/lib/postgres";

const tenantId = randomUUID();
const superAdminId = randomUUID();
const secondSuperAdminId = randomUUID();
const technicianId = randomUUID();
const superAdmin: Employee = {
  applicationUserId: superAdminId,
  employeeUid: "super@example.test",
  email: "super@example.test",
  displayName: "Super Admin",
  departmentUid: "IT",
  locationUid: "",
  role: "SUPER_ADMIN",
  active: true,
};
const technician: Employee = { ...superAdmin, applicationUserId: technicianId, role: "TECHNICIAN" };

describe("application user administration", () => {
  beforeAll(async () => {
    await getPool().query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, 'SUPER_ADMIN'), ($6, $2, $7, $8, $9, 'SUPER_ADMIN'), ($10, $2, $11, $12, $13, 'TECHNICIAN')",
      [
        superAdminId,
        tenantId,
        randomUUID(),
        "super@example.test",
        "Super Admin",
        secondSuperAdminId,
        randomUUID(),
        "second-super@example.test",
        "Second Super Admin",
        technicianId,
        randomUUID(),
        "tech@example.test",
        "Technician",
      ],
    );
    await getPool().query("INSERT INTO automation_audit_events (actor_id, event_type) VALUES ($1, 'USER_TEST_EVENT')", [
      superAdminId,
    ]);
  });

  it("restricts role management and audits changes to an authorized user", async () => {
    await expect(listApplicationUsersForAdmin(technician)).resolves.toBeNull();
    await expect(updateApplicationUserAccess(technician, technicianId, "ADMIN", true)).resolves.toEqual({
      kind: "forbidden",
    });

    await expect(listApplicationUsersForAdmin(superAdmin)).resolves.toContainEqual(
      expect.objectContaining({ id: technicianId, role: "TECHNICIAN", active: true }),
    );
    await expect(updateApplicationUserAccess(superAdmin, technicianId, "ADMIN", false)).resolves.toMatchObject({
      kind: "updated",
      user: { id: technicianId, role: "ADMIN", active: false },
    });

    const audit = await getPool().query(
      "SELECT actor_id, event_type, details FROM automation_audit_events WHERE actor_id = $1 AND event_type = 'USER_ACCESS_UPDATED' ORDER BY id DESC LIMIT 1",
      [superAdminId],
    );
    expect(audit.rows[0]).toMatchObject({
      event_type: "USER_ACCESS_UPDATED",
      details: { targetUserId: technicianId, previousRole: "TECHNICIAN", role: "ADMIN", active: false },
    });
  });

  it("creates a user bound to a stable provider identity and prevents duplicate mapping", async () => {
    const user = {
      provider: "google" as const,
      googleSubject: `new-subject-${randomUUID()}`,
      email: "new-staff@example.test",
      displayName: "New Staff",
      legacyEmployeeUid: "legacy-new-staff",
      role: "TECHNICIAN" as const,
      active: false,
    };
    await expect(createApplicationUserForAdmin(technician, user)).resolves.toEqual({ kind: "forbidden" });
    await expect(createApplicationUserForAdmin(superAdmin, user)).resolves.toMatchObject({
      kind: "created",
      user: { email: user.email, role: "TECHNICIAN", active: false },
    });
    const created = await getPool().query("SELECT id FROM application_users WHERE google_subject = $1", [
      user.googleSubject,
    ]);
    const audit = await getPool().query(
      "SELECT event_type, details FROM automation_audit_events WHERE event_type = 'USER_ACCESS_CREATED' AND details->>'targetUserId' = $1",
      [created.rows[0].id],
    );
    expect(audit.rows[0]).toMatchObject({
      event_type: "USER_ACCESS_CREATED",
      details: { role: "TECHNICIAN", active: false },
    });
    await expect(createApplicationUserForAdmin(superAdmin, user)).resolves.toEqual({ kind: "conflict" });
  });

  it("prevents a Super Admin from removing their own administrative access", async () => {
    await expect(updateApplicationUserAccess(superAdmin, superAdminId, "ADMIN", false)).resolves.toEqual({
      kind: "forbidden",
    });
    await expect(
      updateApplicationUserAccess(superAdmin, secondSuperAdminId, "TECHNICIAN", false),
    ).resolves.toMatchObject({
      kind: "updated",
      user: { id: secondSuperAdminId, role: "TECHNICIAN", active: false },
    });
    await expect(updateApplicationUserAccess(superAdmin, randomUUID(), "TECHNICIAN", true)).resolves.toEqual({
      kind: "not-found",
    });
  });

  it("restricts audit history to Super Admins", async () => {
    await expect(listAutomationAuditEvents(technician)).resolves.toBeNull();
    await expect(listAutomationAuditEvents(superAdmin)).resolves.toContainEqual(
      expect.objectContaining({ eventType: "USER_TEST_EVENT", actorDisplayName: "Super Admin" }),
    );
  });
});
