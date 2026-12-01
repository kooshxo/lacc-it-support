import "server-only";
import { canManageApplicationRoles } from "@/lib/domain/automation-authorization";
import type { Employee, Role } from "@/lib/domain/models";
import { getPool } from "./postgres";

export interface ManagedApplicationUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  active: boolean;
}

type UserAccessResult =
  | { kind: "updated"; user: ManagedApplicationUser }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | { kind: "last-super-admin" };

export type NewApplicationUser = {
  email: string;
  displayName: string;
  legacyEmployeeUid?: string;
  role: Role;
  active: boolean;
} & ({ provider: "google"; googleSubject: string } | { provider: "microsoft-entra-id"; entraObjectId: string });

export type CreateApplicationUserResult =
  | { kind: "created"; user: ManagedApplicationUser }
  | { kind: "forbidden" }
  | { kind: "conflict" }
  | { kind: "provider-not-configured" };

export async function listApplicationUsersForAdmin(actor: Employee): Promise<ManagedApplicationUser[] | null> {
  if (!canManageApplicationRoles(actor)) return null;
  const result = await getPool().query<ManagedApplicationUser>(
    'SELECT id, email, display_name AS "displayName", role, active FROM application_users ORDER BY display_name, email',
  );
  return result.rows;
}

export async function createApplicationUserForAdmin(
  actor: Employee,
  input: NewApplicationUser,
): Promise<CreateApplicationUserResult> {
  if (!canManageApplicationRoles(actor) || !actor.applicationUserId) return { kind: "forbidden" };
  if (input.provider !== (process.env.AUTH_PROVIDER ?? "google")) return { kind: "provider-not-configured" };

  const googleSubject = input.provider === "google" ? input.googleSubject : null;
  const entraTenantId = input.provider === "microsoft-entra-id" ? process.env.AUTH_ENTRA_TENANT_ID : null;
  const entraObjectId = input.provider === "microsoft-entra-id" ? input.entraObjectId : null;
  if (
    input.provider === "microsoft-entra-id" &&
    (!entraTenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entraTenantId))
  ) {
    return { kind: "provider-not-configured" };
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(1852716642)");
    const actorAccess = await client.query<{ role: Role; active: boolean }>(
      "SELECT role, active FROM application_users WHERE id = $1 FOR UPDATE",
      [actor.applicationUserId],
    );
    if (actorAccess.rows[0]?.role !== "SUPER_ADMIN" || !actorAccess.rows[0].active) {
      await client.query("ROLLBACK");
      return { kind: "forbidden" };
    }

    const inserted = await client.query<ManagedApplicationUser>(
      'INSERT INTO application_users (google_subject, entra_tenant_id, entra_object_id, email, display_name, legacy_employee_uid, role, active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id, email, display_name AS "displayName", role, active',
      [
        googleSubject,
        entraTenantId,
        entraObjectId,
        input.email,
        input.displayName,
        input.legacyEmployeeUid ?? null,
        input.role,
        input.active,
      ],
    );
    const user = inserted.rows[0];
    if (!user) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }
    await client.query(
      "INSERT INTO automation_audit_events (actor_id, event_type, details) VALUES ($1, 'USER_ACCESS_CREATED', $2)",
      [actor.applicationUserId, { targetUserId: user.id, role: user.role, active: user.active }],
    );
    await client.query("COMMIT");
    return { kind: "created", user };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateApplicationUserAccess(
  actor: Employee,
  userId: string,
  role: Role,
  active: boolean,
): Promise<UserAccessResult> {
  if (!canManageApplicationRoles(actor) || !actor.applicationUserId) return { kind: "forbidden" };

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(1852716642)");
    const actorAccess = await client.query<{ role: Role; active: boolean }>(
      "SELECT role, active FROM application_users WHERE id = $1 FOR UPDATE",
      [actor.applicationUserId],
    );
    if (actorAccess.rows[0]?.role !== "SUPER_ADMIN" || !actorAccess.rows[0].active) {
      await client.query("ROLLBACK");
      return { kind: "forbidden" };
    }
    const selected = await client.query<ManagedApplicationUser>(
      'SELECT id, email, display_name AS "displayName", role, active FROM application_users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    const previous = selected.rows[0];
    if (!previous) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }
    if (userId === actor.applicationUserId && (role !== "SUPER_ADMIN" || !active)) {
      await client.query("ROLLBACK");
      return { kind: "forbidden" };
    }

    if (previous.role === "SUPER_ADMIN" && previous.active && (role !== "SUPER_ADMIN" || !active)) {
      const remaining = await client.query<{ count: string }>(
        "SELECT count(*) FROM application_users WHERE role = 'SUPER_ADMIN' AND active = true AND id <> $1",
        [userId],
      );
      if (Number(remaining.rows[0]?.count) === 0) {
        await client.query("ROLLBACK");
        return { kind: "last-super-admin" };
      }
    }

    const updated = await client.query<ManagedApplicationUser>(
      'UPDATE application_users SET role = $2, active = $3, updated_at = now() WHERE id = $1 RETURNING id, email, display_name AS "displayName", role, active',
      [userId, role, active],
    );
    if (previous.role !== role || previous.active !== active) {
      await client.query(
        "INSERT INTO automation_audit_events (actor_id, event_type, details) VALUES ($1, 'USER_ACCESS_UPDATED', $2)",
        [actor.applicationUserId, { targetUserId: userId, previousRole: previous.role, role, active }],
      );
    }
    await client.query("COMMIT");
    return { kind: "updated", user: updated.rows[0] };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
