import "server-only";
import { createHash } from "node:crypto";
import { isSupportedAutomationJobType } from "./automation-payload";
import { getPool } from "./postgres";

export interface AutomationWorker {
  workerId: string;
  capabilities: string[];
  executionMode?: "Simulation" | "WindowsLab";
}

export interface ClaimedAutomationJob {
  jobId: string;
  jobType: string;
  executionMode: "Simulation" | "WindowsLab";
  payload: Record<string, unknown>;
  requesterId: string;
  approvalRequired: boolean;
  approverId: string | null;
  createdAt: string;
  attemptCount: number;
  leaseToken: string;
  leaseExpiresAt: string;
  leaseDurationSeconds: number;
  steps: AutomationJobStep[];
}

export interface AutomationJobStep {
  stepKey: string;
  status: string;
  attemptCount: number;
  outcome: Record<string, unknown>;
}

export type WorkerJobOutcome = "SUCCEEDED" | "FAILED" | "CANCELLED" | "UNCERTAIN";
const jobLeaseDurationSeconds = 300;

export type RenewAutomationJobLeaseResult =
  { kind: "renewed"; leaseExpiresAt: string; leaseDurationSeconds: number } | { kind: "conflict" };

function stepKeyForJobType(jobType: string): string | null {
  switch (jobType) {
    case "AD_ACCOUNT_CREATE":
      return "ad-account";
    case "EXCHANGE_MAILBOX_ENABLE":
      return "exchange-mailbox";
    case "IDFLOW_CARDHOLDER_CREATE":
      return "idflow-cardholder";
    case "IDFLOW_BADGE_PRINT":
      return "idflow-badge-print";
    default:
      return null;
  }
}

export async function authenticateAutomationWorker(token: string | null): Promise<AutomationWorker | null> {
  if (!token || token.length < 32 || token.length > 512) return null;
  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const result = await getPool().query<AutomationWorker>(
    'SELECT worker_id AS "workerId", capabilities, execution_mode AS "executionMode" FROM automation_workers WHERE token_sha256 = $1 AND active = true',
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function claimNextAutomationJob(
  worker: AutomationWorker,
  requestedCapabilities: string[] = worker.capabilities,
  requestedExecutionMode = "Simulation",
): Promise<ClaimedAutomationJob | null> {
  if (requestedExecutionMode === "WindowsLab" && process.env.VERCEL_ENV === "production") return null;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const activeWorker = await client.query<{ capabilities: string[]; execution_mode: string }>(
      "SELECT capabilities, execution_mode FROM automation_workers WHERE worker_id = $1 AND active = true FOR SHARE",
      [worker.workerId],
    );
    const executionMode = activeWorker.rows[0]?.execution_mode;
    if (
      executionMode !== requestedExecutionMode ||
      executionMode !== (process.env.AUTOMATION_EXECUTION_MODE ?? "Simulation") ||
      (executionMode === "WindowsLab" && process.env.VERCEL_ENV === "production")
    ) {
      await client.query("ROLLBACK");
      return null;
    }
    const capabilities = activeWorker.rows[0]?.capabilities?.filter(
      (capability) =>
        requestedCapabilities.includes(capability) &&
        isSupportedAutomationJobType(capability) &&
        (executionMode !== "WindowsLab" ||
          capability === "AD_ACCOUNT_CREATE" ||
          capability === "IDFLOW_CARDHOLDER_CREATE"),
    );
    if (
      executionMode === "WindowsLab" &&
      capabilities?.includes("IDFLOW_CARDHOLDER_CREATE") &&
      process.env.AUTOMATION_IDFLOW_ENABLED !== "true"
    ) {
      await client.query("ROLLBACK");
      return null;
    }
    if (!capabilities?.length) {
      await client.query("ROLLBACK");
      return null;
    }

    const expired = await client.query<{
      id: string;
      job_type: string;
      lease_worker_id: string;
      attempt_count: number;
    }>(
      "SELECT id, job_type, lease_worker_id, attempt_count FROM automation_jobs WHERE status = 'RUNNING' AND lease_expires_at <= clock_timestamp() FOR UPDATE SKIP LOCKED",
    );
    for (const job of expired.rows) {
      await client.query(
        "UPDATE automation_job_attempts SET completed_at = now(), outcome = 'UNCERTAIN', error_code = 'LEASE_EXPIRED', error_summary = 'Worker lease expired; execution outcome is uncertain.' WHERE job_id = $1 AND attempt_number = $2 AND outcome IS NULL",
        [job.id, job.attempt_count],
      );
      await client.query(
        "UPDATE automation_jobs SET status = 'MANUAL_RECONCILIATION', lease_worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now() WHERE id = $1",
        [job.id],
      );
      const stepKey = stepKeyForJobType(job.job_type);
      if (stepKey) {
        await client.query(
          "UPDATE automation_job_steps SET status = 'MANUAL_RECONCILIATION', outcome = $3, updated_at = now() WHERE job_id = $1 AND step_key = $2",
          [
            job.id,
            stepKey,
            { errorCode: "LEASE_EXPIRED", summary: "Worker lease expired; execution outcome is uncertain." },
          ],
        );
      } else if (job.job_type === "EMPLOYEE_ONBOARDING") {
        await client.query(
          "UPDATE automation_job_steps SET status = 'MANUAL_RECONCILIATION', outcome = jsonb_build_object('errorCode', 'LEASE_EXPIRED', 'summary', 'Worker lease expired; execution outcome is uncertain.'), updated_at = now() WHERE job_id = $1 AND status = 'RUNNING'",
          [job.id],
        );
      }
      await client.query(
        "INSERT INTO automation_audit_events (job_id, event_type, details) VALUES ($1, 'JOB_MANUAL_RECONCILIATION', $2)",
        [job.id, { reason: "LEASE_EXPIRED", workerId: job.lease_worker_id, attemptCount: job.attempt_count }],
      );
    }

    const selected = await client.query<{ id: string }>(
      "SELECT id FROM automation_jobs WHERE execution_mode = $2 AND status = 'QUEUED' AND available_at <= now() AND (execution_expires_at IS NULL OR execution_expires_at > clock_timestamp()) AND (execution_mode <> 'WindowsLab' OR windowslab_preapproval_id IS NOT NULL) AND job_type = ANY($1::text[]) AND automation_job_requester_authorized(job_type, payload, requester_id, approval_required) AND (job_type <> 'EMPLOYEE_ONBOARDING' OR ((NOT COALESCE((payload->>'createAdAccount')::boolean, true) OR 'AD_ACCOUNT_CREATE' = ANY($1::text[])) AND (NOT COALESCE((payload->>'createMailbox')::boolean, false) OR 'EXCHANGE_MAILBOX_ENABLE' = ANY($1::text[])) AND (NOT COALESCE((payload->>'createCardholder')::boolean, false) OR 'IDFLOW_CARDHOLDER_CREATE' = ANY($1::text[])) AND (NOT COALESCE((payload->>'printBadge')::boolean, false) OR 'IDFLOW_BADGE_PRINT' = ANY($1::text[])))) ORDER BY available_at, created_at FOR UPDATE SKIP LOCKED LIMIT 1",
      [capabilities, executionMode],
    );
    const jobId = selected.rows[0]?.id;
    if (!jobId) {
      await client.query("COMMIT");
      return null;
    }

    const claimed = await client.query<{
      id: string;
      job_type: string;
      payload: Record<string, unknown>;
      requester_id: string;
      created_at: Date;
      attempt_count: number;
      approval_required: boolean;
      lease_token: string;
      lease_expires_at: Date;
    }>(
      "UPDATE automation_jobs SET status = 'RUNNING', attempt_count = attempt_count + 1, lease_worker_id = $2, lease_token = gen_random_uuid(), lease_expires_at = clock_timestamp() + ($3 * interval '1 second'), updated_at = now() WHERE id = $1 RETURNING id, job_type, payload, requester_id, created_at, attempt_count, lease_token, lease_expires_at, approval_required",
      [jobId, worker.workerId, jobLeaseDurationSeconds],
    );
    const job = claimed.rows[0];
    const approval = job.approval_required
      ? await client.query<{ approver_id: string }>(
          "SELECT approver_id FROM automation_approvals WHERE job_id = $1 AND status = 'APPROVED'",
          [jobId],
        )
      : null;
    if (job.approval_required && !approval?.rows[0]?.approver_id)
      throw new Error("The approved job has no approver identity.");

    await client.query("INSERT INTO automation_job_attempts (job_id, attempt_number, worker_id) VALUES ($1, $2, $3)", [
      job.id,
      job.attempt_count,
      worker.workerId,
    ]);
    const stepKey = stepKeyForJobType(job.job_type);
    if (stepKey) {
      await client.query(
        "UPDATE automation_job_steps SET status = 'RUNNING', attempt_count = attempt_count + 1, outcome = '{}'::jsonb, updated_at = now() WHERE job_id = $1 AND step_key = $2 AND status = 'PENDING'",
        [job.id, stepKey],
      );
    } else if (job.job_type === "EMPLOYEE_ONBOARDING") {
      await client.query(
        "UPDATE automation_job_steps SET status = 'RUNNING', attempt_count = attempt_count + 1, outcome = '{}'::jsonb, updated_at = now() WHERE job_id = $1 AND step_key = (SELECT step_key FROM automation_job_steps WHERE job_id = $1 AND status = 'PENDING' ORDER BY CASE step_key WHEN 'ad-account' THEN 1 WHEN 'exchange-mailbox' THEN 2 WHEN 'idflow-cardholder' THEN 3 ELSE 4 END LIMIT 1) AND status = 'PENDING'",
        [job.id],
      );
    }
    await client.query(
      "INSERT INTO automation_audit_events (job_id, event_type, details) VALUES ($1, 'JOB_CLAIMED', $2)",
      [job.id, { workerId: worker.workerId, attemptCount: job.attempt_count, executionMode }],
    );
    const steps = await client.query<{
      step_key: string;
      status: string;
      attempt_count: number;
      outcome: Record<string, unknown>;
    }>(
      "SELECT step_key, status, attempt_count, outcome FROM automation_job_steps WHERE job_id = $1 ORDER BY CASE step_key WHEN 'ad-account' THEN 1 WHEN 'exchange-mailbox' THEN 2 WHEN 'idflow-cardholder' THEN 3 ELSE 4 END",
      [job.id],
    );
    await client.query("COMMIT");

    return {
      jobId: job.id,
      jobType: job.job_type,
      executionMode: executionMode as "Simulation" | "WindowsLab",
      payload: job.payload,
      requesterId: job.requester_id,
      approvalRequired: job.approval_required,
      approverId: approval?.rows[0]?.approver_id ?? null,
      createdAt: job.created_at.toISOString(),
      attemptCount: job.attempt_count,
      leaseToken: job.lease_token,
      leaseExpiresAt: job.lease_expires_at.toISOString(),
      leaseDurationSeconds: jobLeaseDurationSeconds,
      steps: steps.rows.map((step) => ({
        stepKey: step.step_key,
        status: step.status,
        attemptCount: step.attempt_count,
        outcome: step.outcome,
      })),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function renewAutomationJobLease(
  worker: AutomationWorker,
  jobId: string,
  leaseToken: string,
): Promise<RenewAutomationJobLeaseResult> {
  const result = await getPool().query<{ lease_expires_at: Date }>(
    "UPDATE automation_jobs SET lease_expires_at = clock_timestamp() + ($4 * interval '1 second'), updated_at = now() WHERE id = $1 AND status = 'RUNNING' AND lease_worker_id = $2 AND lease_token = $3 AND lease_expires_at > clock_timestamp() AND (execution_expires_at IS NULL OR execution_expires_at > clock_timestamp()) AND EXISTS (SELECT 1 FROM automation_workers WHERE worker_id = $2 AND active = true) RETURNING lease_expires_at",
    [jobId, worker.workerId, leaseToken, jobLeaseDurationSeconds],
  );
  const lease = result.rows[0];
  return lease
    ? {
        kind: "renewed",
        leaseExpiresAt: lease.lease_expires_at.toISOString(),
        leaseDurationSeconds: jobLeaseDurationSeconds,
      }
    : { kind: "conflict" };
}

export type CompleteAutomationJobStepResult =
  { kind: "completed"; nextStepKey: string | null } | { kind: "conflict" } | { kind: "not-found" };

export async function completeAutomationJobStep(
  worker: AutomationWorker,
  jobId: string,
  leaseToken: string,
  stepKey: string,
  result: {
    outcome: "SUCCEEDED" | "FAILED" | "UNCERTAIN";
    errorCode?: string;
    summary?: string;
    cardholderId?: number;
  },
): Promise<CompleteAutomationJobStepResult> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<{
      job_type: string;
      status: string;
      lease_worker_id: string | null;
      lease_token: string | null;
      lease_valid: boolean;
      worker_active: boolean;
    }>(
      "SELECT jobs.job_type, jobs.status, jobs.lease_worker_id, jobs.lease_token, jobs.lease_expires_at > clock_timestamp() AS lease_valid, EXISTS (SELECT 1 FROM automation_workers WHERE worker_id = jobs.lease_worker_id AND active = true) AS worker_active FROM automation_jobs jobs WHERE jobs.id = $1 FOR UPDATE",
      [jobId],
    );
    const job = selected.rows[0];
    if (!job) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }
    if (
      job.job_type !== "EMPLOYEE_ONBOARDING" ||
      job.status !== "RUNNING" ||
      job.lease_worker_id !== worker.workerId ||
      job.lease_token !== leaseToken ||
      !job.lease_valid ||
      !job.worker_active ||
      (stepKey === "idflow-cardholder" &&
        (result.outcome !== "SUCCEEDED" ||
          !Number.isInteger(result.cardholderId) ||
          (result.cardholderId ?? 0) <= 0 ||
          (result.cardholderId ?? 0) > 2_147_483_647)) ||
      (stepKey !== "idflow-cardholder" && result.cardholderId !== undefined)
    ) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }

    const step = await client.query<{ status: string }>(
      "SELECT status FROM automation_job_steps WHERE job_id = $1 AND step_key = $2 FOR UPDATE",
      [jobId, stepKey],
    );
    if (step.rows[0]?.status !== "RUNNING") {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }

    const stepStatus =
      result.outcome === "SUCCEEDED" ? "COMPLETED" : result.outcome === "FAILED" ? "FAILED" : "MANUAL_RECONCILIATION";
    const outcome = {
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      ...(result.summary ? { summary: result.summary } : {}),
      ...(result.cardholderId !== undefined ? { cardholderId: result.cardholderId } : {}),
    };
    await client.query(
      "UPDATE automation_job_steps SET status = $3, outcome = $4, updated_at = now() WHERE job_id = $1 AND step_key = $2",
      [jobId, stepKey, stepStatus, outcome],
    );

    let nextStepKey: string | null = null;
    if (result.outcome === "SUCCEEDED") {
      const next = await client.query<{ step_key: string }>(
        "UPDATE automation_job_steps SET status = 'RUNNING', attempt_count = attempt_count + 1, outcome = '{}'::jsonb, updated_at = now() WHERE job_id = $1 AND step_key = (SELECT step_key FROM automation_job_steps WHERE job_id = $1 AND status = 'PENDING' ORDER BY CASE step_key WHEN 'ad-account' THEN 1 WHEN 'exchange-mailbox' THEN 2 WHEN 'idflow-cardholder' THEN 3 ELSE 4 END LIMIT 1) AND status = 'PENDING' RETURNING step_key",
        [jobId],
      );
      nextStepKey = next.rows[0]?.step_key ?? null;
    }
    await client.query("INSERT INTO automation_audit_events (job_id, event_type, details) VALUES ($1, $2, $3)", [
      jobId,
      `JOB_STEP_${result.outcome}`,
      { stepKey, errorCode: result.errorCode ?? null },
    ]);
    await client.query("COMMIT");
    return { kind: "completed", nextStepKey };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type CompleteAutomationJobResult =
  { kind: "completed"; status: string; attemptCount: number } | { kind: "not-found" } | { kind: "conflict" };

export async function completeAutomationJob(
  worker: AutomationWorker,
  jobId: string,
  leaseToken: string,
  result: { outcome: WorkerJobOutcome; errorCode?: string; summary?: string },
): Promise<CompleteAutomationJobResult> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<{
      job_type: string;
      status: string;
      attempt_count: number;
      lease_worker_id: string | null;
      lease_token: string | null;
      lease_valid: boolean;
    }>(
      "SELECT job_type, status, attempt_count, lease_worker_id, lease_token, lease_expires_at > clock_timestamp() AS lease_valid FROM automation_jobs WHERE id = $1 FOR UPDATE",
      [jobId],
    );
    const job = selected.rows[0];
    if (!job) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }
    if (
      job.status !== "RUNNING" ||
      job.lease_worker_id !== worker.workerId ||
      job.lease_token !== leaseToken ||
      !job.lease_valid
    ) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }

    if (job.job_type === "EMPLOYEE_ONBOARDING" && result.outcome === "SUCCEEDED") {
      const incompleteSteps = await client.query(
        "SELECT 1 FROM automation_job_steps WHERE job_id = $1 AND status <> 'COMPLETED' LIMIT 1",
        [jobId],
      );
      if (incompleteSteps.rowCount !== 0) {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }
    }

    const attempt = await client.query(
      "UPDATE automation_job_attempts SET completed_at = now(), outcome = $3, error_code = $4, error_summary = $5 WHERE job_id = $1 AND attempt_number = $2 AND outcome IS NULL",
      [jobId, job.attempt_count, result.outcome, result.errorCode ?? null, result.summary ?? null],
    );
    if (attempt.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }

    const status =
      result.outcome === "SUCCEEDED"
        ? "COMPLETED"
        : result.outcome === "CANCELLED"
          ? "CANCELLED"
          : result.outcome === "UNCERTAIN"
            ? "MANUAL_RECONCILIATION"
            : job.attempt_count < 3
              ? "QUEUED"
              : "FAILED";
    await client.query(
      "UPDATE automation_jobs SET status = $2, available_at = CASE WHEN $2 = 'QUEUED' THEN now() + interval '30 seconds' ELSE available_at END, lease_worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now() WHERE id = $1",
      [jobId, status],
    );
    const stepKey = stepKeyForJobType(job.job_type);
    if (stepKey) {
      const stepStatus =
        result.outcome === "SUCCEEDED"
          ? "COMPLETED"
          : result.outcome === "FAILED"
            ? status === "QUEUED"
              ? "PENDING"
              : "FAILED"
            : result.outcome === "CANCELLED"
              ? "CANCELLED"
              : "MANUAL_RECONCILIATION";
      const stepOutcome = {
        ...(result.errorCode !== undefined ? { errorCode: result.errorCode } : {}),
        ...(result.summary !== undefined ? { summary: result.summary } : {}),
      };
      await client.query(
        "UPDATE automation_job_steps SET status = $3, outcome = $4, updated_at = now() WHERE job_id = $1 AND step_key = $2",
        [jobId, stepKey, stepStatus, stepOutcome],
      );
    } else if (job.job_type === "EMPLOYEE_ONBOARDING") {
      if (result.outcome === "FAILED") {
        await client.query(
          "UPDATE automation_job_steps SET status = CASE WHEN $2 = 'QUEUED' THEN 'PENDING' ELSE 'FAILED' END, updated_at = now() WHERE job_id = $1 AND status = 'FAILED'",
          [jobId, status],
        );
      } else if (result.outcome === "CANCELLED") {
        await client.query(
          "UPDATE automation_job_steps SET status = 'CANCELLED', updated_at = now() WHERE job_id = $1 AND status = 'RUNNING'",
          [jobId],
        );
      } else if (result.outcome === "UNCERTAIN") {
        await client.query(
          "UPDATE automation_job_steps SET status = 'MANUAL_RECONCILIATION', updated_at = now() WHERE job_id = $1 AND status = 'RUNNING'",
          [jobId],
        );
      }
    }
    const eventType =
      status === "COMPLETED"
        ? "JOB_COMPLETED"
        : status === "CANCELLED"
          ? "JOB_CANCELLED"
          : status === "MANUAL_RECONCILIATION"
            ? "JOB_MANUAL_RECONCILIATION"
            : status === "QUEUED"
              ? "JOB_RETRY_SCHEDULED"
              : "JOB_FAILED";
    await client.query("INSERT INTO automation_audit_events (job_id, event_type, details) VALUES ($1, $2, $3)", [
      jobId,
      eventType,
      { workerId: worker.workerId, attemptCount: job.attempt_count, errorCode: result.errorCode ?? null },
    ]);
    await client.query("COMMIT");
    return { kind: "completed", status, attemptCount: job.attempt_count };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
