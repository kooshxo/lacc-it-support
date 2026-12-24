import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Employee } from "@/lib/domain/models";
import { hashAutomationJob } from "@/lib/automation-job-hash";
import { getPool } from "@/lib/postgres";
import { canonicalJson, resolveWindowsLabEnvironment, windowsLabTestScope } from "./windowslab-preapproval-policy";

const requiredApproverEmail = "dparrish@thelatincenter.org";
const preapprovalWindowMs = 30 * 60 * 1000;

interface PreapprovalRow {
  id: string;
  job_type: "AD_ACCOUNT_CREATE";
  requester_id: string;
  requester_email: string;
  requester_display_name: string;
  required_approver_id: string;
  approver_id: string | null;
  approver_email: string | null;
  approver_display_name: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CONSUMED";
  payload: Record<string, unknown>;
  payload_sha256: string;
  target: Record<string, unknown>;
  target_sha256: string;
  window_starts_at: Date;
  window_ends_at: Date;
  requested_at: Date;
  decided_at: Date | null;
  decision_reason: string | null;
  consumed_at: Date | null;
  consumed_job_id: string | null;
  job_status?: string | null;
}

export interface WindowsLabPreapproval {
  id: string;
  jobType: "AD_ACCOUNT_CREATE";
  status: "PENDING" | "APPROVED" | "REJECTED" | "CONSUMED" | "EXPIRED";
  requesterId: string;
  requesterEmail: string;
  requesterDisplayName: string;
  requiredApproverId: string;
  approverId: string | null;
  approverEmail: string | null;
  approverDisplayName: string | null;
  payload: Record<string, unknown>;
  payloadSha256: string;
  target: Record<string, unknown>;
  targetSha256: string;
  windowStartsAt: string;
  windowEndsAt: string;
  requestedAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  consumedAt: string | null;
  consumedJobId: string | null;
  jobStatus: string | null;
}

export type WindowsLabPreapprovalResult =
  | { kind: "created"; preapproval: WindowsLabPreapproval }
  | { kind: "existing"; preapproval: WindowsLabPreapproval }
  | { kind: "decided"; preapproval: WindowsLabPreapproval }
  | { kind: "forbidden" }
  | { kind: "unavailable" }
  | { kind: "conflict" }
  | { kind: "not-found" };

export type ActivateWindowsLabPreapprovalResult =
  | { kind: "created"; job: { id: string; status: string; jobType: string; executionMode: "WINDOWS_LAB" } }
  | { kind: "replayed"; job: { id: string; status: string; jobType: string; executionMode: "WINDOWS_LAB" } }
  | { kind: "forbidden" }
  | { kind: "unavailable" }
  | { kind: "conflict" }
  | { kind: "not-found" };

function sha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

function toPreapproval(row: PreapprovalRow): WindowsLabPreapproval {
  const expired = row.status !== "CONSUMED" && row.status !== "REJECTED" && row.window_ends_at.getTime() <= Date.now();
  return {
    id: row.id,
    jobType: row.job_type,
    status: expired ? "EXPIRED" : row.status,
    requesterId: row.requester_id,
    requesterEmail: row.requester_email,
    requesterDisplayName: row.requester_display_name,
    requiredApproverId: row.required_approver_id,
    approverId: row.approver_id,
    approverEmail: row.approver_email,
    approverDisplayName: row.approver_display_name,
    payload: row.payload,
    payloadSha256: row.payload_sha256.trim(),
    target: row.target,
    targetSha256: row.target_sha256.trim(),
    windowStartsAt: row.window_starts_at.toISOString(),
    windowEndsAt: row.window_ends_at.toISOString(),
    requestedAt: row.requested_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
    decisionReason: row.decision_reason,
    consumedAt: row.consumed_at?.toISOString() ?? null,
    consumedJobId: row.consumed_job_id,
    jobStatus: row.job_status ?? null,
  };
}

const preapprovalSelect = `
  SELECT p.id, p.job_type, p.requester_id, requester.email AS requester_email,
         requester.display_name AS requester_display_name, p.required_approver_id,
         p.approver_id, approver.email AS approver_email,
         approver.display_name AS approver_display_name, p.status, p.payload,
         p.payload_sha256, p.target, p.target_sha256, p.window_starts_at,
         p.window_ends_at, p.requested_at, p.decided_at, p.decision_reason,
         p.consumed_at, p.consumed_job_id, jobs.status AS job_status
  FROM automation_windowslab_preapprovals p
  JOIN application_users requester ON requester.id = p.requester_id
  LEFT JOIN application_users approver ON approver.id = p.approver_id
  LEFT JOIN automation_jobs jobs ON jobs.id = p.consumed_job_id`;

async function activeOperator(actor: Employee, allowedRoles: readonly string[]): Promise<boolean> {
  if (!actor.applicationUserId || !allowedRoles.includes(actor.role)) return false;
  const result = await getPool().query(
    "SELECT 1 FROM application_users WHERE id = $1 AND active = true AND role = $2",
    [actor.applicationUserId, actor.role],
  );
  return result.rowCount === 1;
}

function validWindowStart(value: string): Date | null {
  const start = new Date(value);
  if (!Number.isFinite(start.getTime()) || start.toISOString() !== value) return null;
  const now = Date.now();
  if (start.getTime() <= now || start.getTime() > now + 30 * 24 * 60 * 60 * 1000) return null;
  return start;
}

export async function listWindowsLabPreapprovals(actor: Employee): Promise<WindowsLabPreapproval[] | null> {
  if (!(await activeOperator(actor, ["ADMIN", "SUPER_ADMIN"]))) return null;
  const result = await getPool().query<PreapprovalRow>(
    `${preapprovalSelect} ${actor.role === "SUPER_ADMIN" ? "" : "WHERE p.requester_id = $1"} ORDER BY p.requested_at DESC LIMIT 30`,
    actor.role === "SUPER_ADMIN" ? [] : [actor.applicationUserId],
  );
  return result.rows.map(toPreapproval);
}

export function getWindowsLabPreapprovalReadiness(): {
  mode: string;
  canRequest: boolean;
  canActivate: boolean;
  reason: string | null;
} {
  const mode = process.env.AUTOMATION_EXECUTION_MODE ?? "Simulation";
  const requiredMode = mode === "WindowsLab" ? "WindowsLab" : "Simulation";
  const environment = resolveWindowsLabEnvironment(process.env, requiredMode);
  return {
    mode,
    canRequest: environment.ok && mode === "Simulation",
    canActivate: environment.ok && mode === "WindowsLab",
    reason: environment.ok
      ? null
      : "The current Preview project, branch, commit, database binding, or execution mode is not verified for this test.",
  };
}

export async function requestWindowsLabPreapproval(
  actor: Employee,
  windowStartsAtValue: string,
  environment: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): Promise<WindowsLabPreapprovalResult> {
  if (!(await activeOperator(actor, ["ADMIN", "SUPER_ADMIN"]))) return { kind: "forbidden" };
  const target = resolveWindowsLabEnvironment(environment, "Simulation");
  const windowStart = validWindowStart(windowStartsAtValue);
  if (!target.ok || !windowStart) return { kind: "unavailable" };

  const requesterId = actor.applicationUserId;
  if (!requesterId) return { kind: "forbidden" };
  const pool = getPool();
  const approvers = await pool.query<{ id: string }>(
    "SELECT id FROM application_users WHERE lower(email) = $1 AND role = 'SUPER_ADMIN' AND active = true",
    [requiredApproverEmail],
  );
  if (approvers.rows.length !== 1 || approvers.rows[0].id === requesterId) return { kind: "forbidden" };

  const previewTarget = target.target;
  const payload = windowsLabTestScope.parameters;
  const jobType = windowsLabTestScope.jobType;
  const payloadSha256 = hashAutomationJob(jobType, payload);
  const targetSha256 = sha256(previewTarget);
  const windowEndsAt = new Date(windowStart.getTime() + preapprovalWindowMs);
  const inserted = await pool.query<PreapprovalRow>(
    `INSERT INTO automation_windowslab_preapprovals
       (job_type, requester_id, required_approver_id, status, payload, payload_sha256,
        target, target_sha256, window_starts_at, window_ends_at)
     VALUES ($1, $2, $3, 'PENDING', $4, $5, $6, $7, $8, $9)
     ON CONFLICT (requester_id, payload_sha256, target_sha256, window_starts_at, window_ends_at) DO NOTHING
     RETURNING id`,
    [
      jobType,
      requesterId,
      approvers.rows[0].id,
      payload,
      payloadSha256,
      previewTarget,
      targetSha256,
      windowStart,
      windowEndsAt,
    ],
  );
  const id = inserted.rows[0]?.id;
  const result = await pool.query<PreapprovalRow>(`${preapprovalSelect} WHERE p.id = $1`, [id ?? null]);
  if (result.rows[0]) return { kind: id ? "created" : "existing", preapproval: toPreapproval(result.rows[0]) };

  const existing = await pool.query<PreapprovalRow>(
    `${preapprovalSelect} WHERE p.requester_id = $1 AND p.payload_sha256 = $2 AND p.target_sha256 = $3 AND p.window_starts_at = $4 AND p.window_ends_at = $5`,
    [requesterId, payloadSha256, targetSha256, windowStart, windowEndsAt],
  );
  if (!existing.rows[0]) throw new Error("The WindowsLab preapproval request could not be read after insertion.");
  return { kind: "existing", preapproval: toPreapproval(existing.rows[0]) };
}

export async function decideWindowsLabPreapproval(
  actor: Employee,
  preapprovalId: string,
  decision: "APPROVED" | "REJECTED",
  reason?: string,
  environment: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): Promise<WindowsLabPreapprovalResult> {
  if (!(await activeOperator(actor, ["SUPER_ADMIN"]))) return { kind: "forbidden" };
  const target = resolveWindowsLabEnvironment(environment, "Simulation");
  if (!target.ok || !actor.applicationUserId) return { kind: "unavailable" };

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<PreapprovalRow>(`${preapprovalSelect} WHERE p.id = $1 FOR UPDATE OF p`, [
      preapprovalId,
    ]);
    const row = selected.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }
    if (
      row.status !== "PENDING" ||
      row.required_approver_id !== actor.applicationUserId ||
      row.requester_id === actor.applicationUserId ||
      row.target_sha256.trim() !== sha256(target.target) ||
      canonicalJson(row.target) !== canonicalJson(target.target)
    ) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }
    const changed = await client.query(
      "UPDATE automation_windowslab_preapprovals SET status = $2, approver_id = $3, decided_at = clock_timestamp(), decision_reason = $4 WHERE id = $1 AND status = 'PENDING' AND window_ends_at > clock_timestamp()",
      [preapprovalId, decision, actor.applicationUserId, reason?.trim() || null],
    );
    if (changed.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }
    const updated = await client.query<PreapprovalRow>(`${preapprovalSelect} WHERE p.id = $1`, [preapprovalId]);
    await client.query("COMMIT");
    return { kind: "decided", preapproval: toPreapproval(updated.rows[0]) };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function activateWindowsLabPreapproval(
  actor: Employee,
  preapprovalId: string,
  environment: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): Promise<ActivateWindowsLabPreapprovalResult> {
  if (!(await activeOperator(actor, ["ADMIN", "SUPER_ADMIN"]))) return { kind: "forbidden" };
  const target = resolveWindowsLabEnvironment(environment, "WindowsLab");
  if (!target.ok || !actor.applicationUserId) return { kind: "unavailable" };

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<PreapprovalRow>(`${preapprovalSelect} WHERE p.id = $1 FOR UPDATE OF p`, [
      preapprovalId,
    ]);
    const preapproval = selected.rows[0];
    if (!preapproval) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }
    if (preapproval.status === "CONSUMED" && preapproval.consumed_job_id) {
      const replay = await client.query<{ id: string; status: string; job_type: string }>(
        "SELECT id, status, job_type FROM automation_jobs WHERE id = $1",
        [preapproval.consumed_job_id],
      );
      await client.query("COMMIT");
      return replay.rows[0]
        ? {
            kind: "replayed",
            job: {
              id: replay.rows[0].id,
              status: replay.rows[0].status,
              jobType: replay.rows[0].job_type,
              executionMode: "WINDOWS_LAB",
            },
          }
        : { kind: "conflict" };
    }
    if (
      preapproval.status !== "APPROVED" ||
      preapproval.target_sha256.trim() !== sha256(target.target) ||
      canonicalJson(preapproval.target) !== canonicalJson(target.target)
    ) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }
    const window = await client.query<{ open: boolean }>(
      "SELECT window_starts_at <= clock_timestamp() AND window_ends_at > clock_timestamp() AS open FROM automation_windowslab_preapprovals WHERE id = $1",
      [preapprovalId],
    );
    if (!window.rows[0]?.open) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }
    const operator = await client.query(
      "SELECT 1 FROM application_users WHERE id = $1 AND active = true AND role IN ('ADMIN', 'SUPER_ADMIN')",
      [actor.applicationUserId],
    );
    if (operator.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { kind: "forbidden" };
    }

    const jobId = randomUUID();
    const inserted = await client.query<{ id: string; status: string; job_type: string }>(
      `INSERT INTO automation_jobs
         (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256,
          execution_mode, approval_required, windowslab_preapproval_id, execution_expires_at)
       VALUES ($1, $2, 'PENDING_APPROVAL', $3, $4, $5, $6, 'WindowsLab', true, $7, $8)
       RETURNING id, status, job_type`,
      [
        jobId,
        preapproval.job_type,
        preapproval.requester_id,
        `windowslab-preapproval:${preapproval.id}`,
        preapproval.payload,
        preapproval.payload_sha256,
        preapproval.id,
        preapproval.window_ends_at,
      ],
    );
    if (!inserted.rows[0]) throw new Error("The WindowsLab job could not be inserted for its preapproval.");
    await client.query(
      "INSERT INTO automation_approvals (job_id, job_type, requester_id, approver_id, status, payload_sha256, decision_reason, decided_at) VALUES ($1, $2, $3, NULL, 'PENDING', $4, NULL, NULL)",
      [jobId, preapproval.job_type, preapproval.requester_id, preapproval.payload_sha256],
    );
    await client.query(
      "UPDATE automation_approvals SET status = 'APPROVED', approver_id = $2, decision_reason = $3, decided_at = clock_timestamp() WHERE job_id = $1 AND status = 'PENDING'",
      [
        jobId,
        preapproval.approver_id,
        `One-use Preview preapproval ${preapproval.id} was approved by the required Super Admin.`,
      ],
    );
    await client.query("UPDATE automation_jobs SET status = 'APPROVED' WHERE id = $1", [jobId]);
    const queued = await client.query<{ id: string; status: string; job_type: string }>(
      "UPDATE automation_jobs SET status = 'QUEUED' WHERE id = $1 RETURNING id, status, job_type",
      [jobId],
    );
    await client.query(
      "INSERT INTO automation_job_steps (job_id, step_key, status) VALUES ($1, 'ad-account', 'PENDING')",
      [jobId],
    );
    await client.query(
      "INSERT INTO automation_audit_events (job_id, actor_id, event_type, details) VALUES ($1, $2, 'JOB_SUBMITTED', $3), ($1, $2, 'JOB_QUEUED', $4)",
      [
        jobId,
        actor.applicationUserId,
        {
          jobType: preapproval.job_type,
          payloadSha256: preapproval.payload_sha256.trim(),
          executionMode: "WindowsLab",
          approvalRequired: true,
          submissionChannel: "PREAPPROVED_WINDOWS_LAB",
          preapprovalId: preapproval.id,
          targetSha256: preapproval.target_sha256.trim(),
          windowEndsAt: preapproval.window_ends_at.toISOString(),
        },
        { jobType: preapproval.job_type, preapprovalId: preapproval.id },
      ],
    );
    await client.query(
      "UPDATE automation_windowslab_preapprovals SET status = 'CONSUMED', activated_by = $2, consumed_at = clock_timestamp(), consumed_job_id = $3 WHERE id = $1 AND status = 'APPROVED'",
      [preapproval.id, actor.applicationUserId, jobId],
    );
    await client.query("COMMIT");
    return {
      kind: "created",
      job: {
        id: queued.rows[0].id,
        status: queued.rows[0].status,
        jobType: queued.rows[0].job_type,
        executionMode: "WINDOWS_LAB",
      },
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
