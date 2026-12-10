import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getApplicationUserByEntraIdentity, getApplicationUserByGoogleSubject } from "@/lib/application-users";
import { getPool } from "@/lib/postgres";

const tenantId = "00000000-0000-0000-0000-000000000010";
const objectId = "00000000-0000-0000-0000-000000000011";
const userId = "00000000-0000-0000-0000-000000000001";
const googleSubject = "google-subject-123";
const googleUserId = "00000000-0000-0000-0000-000000000003";

describe("Entra application users", () => {
  beforeAll(async () => {
    await getPool().query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, legacy_employee_uid, role, department_uid, location_uid) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [
        userId,
        tenantId,
        objectId,
        "staff@example.test",
        "Test Staff",
        "legacy-employee-1",
        "TECHNICIAN",
        "IT",
        "Test office",
      ],
    );
    await getPool().query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role, active) VALUES ($1, $2, $3, $4, $5, $6, false)",
      [
        "00000000-0000-0000-0000-000000000002",
        tenantId,
        "00000000-0000-0000-0000-000000000012",
        "inactive@example.test",
        "Inactive Staff",
        "ADMIN",
      ],
    );
    await getPool().query(
      "INSERT INTO application_users (id, email, display_name, google_subject, role) VALUES ($1, $2, $3, $4, $5)",
      [googleUserId, "google@example.test", "Google Staff", googleSubject, "TECHNICIAN"],
    );
  });

  afterAll(async () => {
    await getPool().query("DELETE FROM application_users WHERE id = ANY($1::uuid[])", [
      [userId, "00000000-0000-0000-0000-000000000002", googleUserId],
    ]);
    await getPool().end();
  });

  it("looks up the active role by immutable tenant and object IDs", async () => {
    await expect(getApplicationUserByEntraIdentity(tenantId, objectId)).resolves.toMatchObject({
      applicationUserId: userId,
      employeeUid: "legacy-employee-1",
      role: "TECHNICIAN",
      departmentUid: "IT",
      locationUid: "Test office",
    });
  });

  it("does not authorize unknown tenants, object IDs, or inactive users", async () => {
    await expect(
      getApplicationUserByEntraIdentity("00000000-0000-0000-0000-000000000099", objectId),
    ).resolves.toBeNull();
    await expect(
      getApplicationUserByEntraIdentity(tenantId, "00000000-0000-0000-0000-000000000099"),
    ).resolves.toBeNull();
    await expect(
      getApplicationUserByEntraIdentity(tenantId, "00000000-0000-0000-0000-000000000012"),
    ).resolves.toBeNull();
  });

  it("keeps the Google role bound to the stable subject if the email changes", async () => {
    const before = await getApplicationUserByGoogleSubject(googleSubject);
    await getPool().query("UPDATE application_users SET email = $1 WHERE id = $2", [
      "renamed@example.test",
      googleUserId,
    ]);
    const after = await getApplicationUserByGoogleSubject(googleSubject);
    expect(before?.applicationUserId).toBe(googleUserId);
    expect(after).toMatchObject({ applicationUserId: googleUserId, email: "renamed@example.test", role: "TECHNICIAN" });
    await expect(getApplicationUserByGoogleSubject("unknown-subject")).resolves.toBeNull();
  });
});
