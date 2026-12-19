import "server-only";
import type { Employee } from "@/lib/domain/models";
import { getPool } from "./postgres";

interface ApplicationUserRow {
  id: string;
  email: string;
  display_name: string;
  legacy_employee_uid: string | null;
  department_uid: string;
  location_uid: string;
  role: Employee["role"];
}

function employeeFrom(row: ApplicationUserRow | undefined): Employee | null {
  return row
    ? {
        applicationUserId: row.id,
        employeeUid: row.legacy_employee_uid ?? row.email,
        email: row.email,
        displayName: row.display_name,
        departmentUid: row.department_uid,
        locationUid: row.location_uid,
        role: row.role,
        active: true,
      }
    : null;
}

export async function getApplicationUserByEntraIdentity(tenantId: string, objectId: string): Promise<Employee | null> {
  const result = await getPool().query<ApplicationUserRow>(
    "SELECT id, email, display_name, legacy_employee_uid, department_uid, location_uid, role FROM application_users WHERE entra_tenant_id = $1 AND entra_object_id = $2 AND active = true",
    [tenantId, objectId],
  );
  return employeeFrom(result.rows[0]);
}

export async function getApplicationUserByGoogleSubject(subject: string): Promise<Employee | null> {
  const result = await getPool().query<ApplicationUserRow>(
    "SELECT id, email, display_name, legacy_employee_uid, department_uid, location_uid, role FROM application_users WHERE google_subject = $1 AND active = true",
    [subject],
  );
  return employeeFrom(result.rows[0]);
}

export async function getApplicationUserById(id: string): Promise<Employee | null> {
  const result = await getPool().query<ApplicationUserRow>(
    "SELECT id, email, display_name, legacy_employee_uid, department_uid, location_uid, role FROM application_users WHERE id = $1 AND active = true",
    [id],
  );
  return employeeFrom(result.rows[0]);
}
