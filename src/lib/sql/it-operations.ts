import "server-only";
import { randomUUID } from "node:crypto";
import { database } from "./client";

export type OnboardingRequest = {
  id: string;
  first_name: string;
  last_name: string;
  start_date: string;
  requested_needs: string[];
  work_locations: string[];
  shared_drive_access: string;
  equipment_details: string;
  need_by_date: string | null;
  main_contact_email: string;
  requested_by: string;
  status: "New" | "In progress" | "Complete";
  created_at: string;
  automation_job_id: string | null;
  provisioning_status: string | null;
  provisioning_steps: { step_key: string; status: string; outcome: { summary?: string } | null }[];
};

export type PrinterReference = {
  id: string;
  location: string;
  ip_address: string;
  printer_model: string;
  notes: string;
  updated_at: string;
};

export async function listOnboardingRequests() {
  const { rows } = await database().query<OnboardingRequest>(
    `SELECT r.id,r.first_name,r.last_name,r.start_date::text,r.requested_needs,r.work_locations,r.shared_drive_access,r.equipment_details,r.need_by_date::text,r.main_contact_email,r.requested_by,r.status,r.created_at::text,r.automation_job_id,j.status AS provisioning_status,COALESCE(jsonb_agg(jsonb_build_object('step_key',s.step_key,'status',s.status,'outcome',s.outcome)) FILTER (WHERE s.step_key IS NOT NULL),'[]'::jsonb) AS provisioning_steps FROM it_onboarding_requests r LEFT JOIN automation_jobs j ON j.id=r.automation_job_id LEFT JOIN automation_job_steps s ON s.job_id=j.id GROUP BY r.id,j.status ORDER BY r.created_at DESC LIMIT 500`,
  );
  return rows;
}

export async function getOnboardingRequest(id: string) {
  const { rows } = await database().query<
    Pick<OnboardingRequest, "id" | "first_name" | "last_name" | "main_contact_email" | "automation_job_id">
  >("SELECT id,first_name,last_name,main_contact_email,automation_job_id FROM it_onboarding_requests WHERE id=$1", [
    id,
  ]);
  return rows[0] ?? null;
}

export async function createOnboardingRequest(
  input: Pick<
    OnboardingRequest,
    | "first_name"
    | "last_name"
    | "start_date"
    | "requested_needs"
    | "work_locations"
    | "shared_drive_access"
    | "equipment_details"
    | "need_by_date"
    | "main_contact_email"
  >,
  actorUid: string,
  requestId?: string,
) {
  const id = requestId ?? randomUUID();
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO it_onboarding_requests(id,first_name,last_name,start_date,requested_needs,work_locations,shared_drive_access,equipment_details,need_by_date,main_contact_email,requested_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING RETURNING id`,
      [
        id,
        input.first_name,
        input.last_name,
        input.start_date,
        JSON.stringify(input.requested_needs),
        JSON.stringify(input.work_locations),
        input.shared_drive_access,
        input.equipment_details,
        input.need_by_date,
        input.main_contact_email,
        actorUid,
      ],
    );
    if (inserted.rowCount) {
      await client.query(
        `INSERT INTO it_operations_audit(id,entity_type,entity_id,actor_uid,action) VALUES($1,'onboarding',$2,$3,'created')`,
        [randomUUID(), id, actorUid],
      );
    } else {
      const existing = await client.query<{ requested_by: string }>(
        `SELECT requested_by FROM it_onboarding_requests WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (existing.rows[0]?.requested_by !== actorUid) throw new Error("Onboarding request identity conflict.");
    }
    await client.query("COMMIT");
    return { id, duplicate: !inserted.rowCount };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateOnboardingStatus(id: string, status: OnboardingRequest["status"], actorUid: string) {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("UPDATE it_onboarding_requests SET status=$1,updated_at=now() WHERE id=$2", [
      status,
      id,
    ]);
    if (!result.rowCount) throw new Error("Onboarding request not found.");
    await client.query(
      `INSERT INTO it_operations_audit(id,entity_type,entity_id,actor_uid,action) VALUES($1,'onboarding',$2,$3,$4)`,
      [randomUUID(), id, actorUid, `status:${status}`],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listPrinterDirectory() {
  return (
    await database().query<PrinterReference>(
      `SELECT id,location,host(ip_address) AS ip_address,printer_model,notes,updated_at::text FROM it_printer_directory ORDER BY lower(location)`,
    )
  ).rows;
}

export async function upsertPrinterReference(
  input: { location: string; ipAddress: string; printerModel: string; notes: string },
  actorUid: string,
) {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const id = randomUUID();
    const saved = await client.query<{ id: string }>(
      `INSERT INTO it_printer_directory(id,location,ip_address,printer_model,notes,updated_by) VALUES($1,$2,$3::inet,$4,$5,$6) ON CONFLICT(location) DO UPDATE SET ip_address=EXCLUDED.ip_address,printer_model=EXCLUDED.printer_model,notes=EXCLUDED.notes,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING id`,
      [id, input.location, input.ipAddress, input.printerModel, input.notes, actorUid],
    );
    await client.query(
      `INSERT INTO it_operations_audit(id,entity_type,entity_id,actor_uid,action) VALUES($1,'printer',$2,$3,'upserted')`,
      [randomUUID(), saved.rows[0].id, actorUid],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
