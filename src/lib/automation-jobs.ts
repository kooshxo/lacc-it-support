import "server-only";
import { canSubmitAutomationOperations, requiresIndependentApproval } from "@/lib/domain/automation-authorization";
import type { Employee } from "@/lib/domain/models";
import { hashAutomationJob } from "./automation-job-hash";
import {
  automationJobRequestSchema,
  automationOperations,
  isSupportedAutomationJobType,
  type AutomationJobRequest,
} from "./automation-payload";
import { sanitizeMcpAutomationStatus, type McpAutomationJobStatus, type McpOperationRequest } from "./automation-mcp";
import { getPool } from "./postgres";

interface JobRow {
  id: string;
  job_type: AutomationJobRequest["jobType"];
  status: string;
  requester_id?: string;
  payload_sha256: string;
  payload?: unknown;
  execution_mode: "Simulation" | "WindowsLab";
  attempt_count: number;
  created_at: Date;
}

export interface AutomationJobStatus {
  id: string;
  jobType: AutomationJobRequest["jobType"];
  status: string;
  attemptCount: number;
  createdAt: string;
  executionMode: "SIMULATION_ONLY" | "WINDOWS_LAB";
  operationResults: AutomationOperationResult[];
}

export interface AutomationOperationResult {
  stepKey: string;
  status: string;
  attemptCount: number;
  outcome: Record<string, unknown>;
  updatedAt: string;
}

export interface PendingAutomationJob extends AutomationJobStatus {
  payload: unknown;
  requesterId: string;
  requesterEmail: string;
  requesterDisplayName: string;
}

export type SubmitAutomationJobResult =
  { kind: "created" | "replayed"; job: AutomationJobStatus } | { kind: "conflict" } | { kind: "forbidden" };

export interface AutomationJobSubmissionOptions {
  forceIndependentApproval?: boolean;
  mcpOnboardingRequestId?: string;
  submissionChannel?: "PORTAL" | "MCP_TUNNEL";
  sourceOnboardingRequestId?: string;
}

export type SubmitMcpOnboardingOperationResult =
  | { kind: "created"; job: AutomationJobStatus }
  | { kind: "replayed"; job: AutomationJobStatus }
  | { kind: "conflict" }
  | { kind: "forbidden" }
  | { kind: "not-found" };

export type DecideAutomationJobResult =
  | { kind: "decided"; job: AutomationJobStatus }
  | { kind: "not-found" }
  | { kind: "conflict" }
  | { kind: "forbidden" }
  | { kind: "unsupported" };

function initialStepKeys(request: AutomationJobRequest): string[] {
  return automationOperations(request).map((operation) => {
    switch (operation) {
      case "AD_ACCOUNT_CREATE":
        return "ad-account";
      case "EXCHANGE_MAILBOX_ENABLE":
        return "exchange-mailbox";
      case "IDFLOW_CARDHOLDER_CREATE":
        return "idflow-cardholder";
      case "IDFLOW_BADGE_PRINT":
        return "idflow-badge-print";
      default:
        throw new Error("The automation operation has no worker step mapping.");
    }
  });
}

function toJobStatus(row: JobRow): AutomationJobStatus {
  return {
    id: row.id,
    jobType: row.job_type,
    status: row.status,
    attemptCount: row.attempt_count,
    createdAt: row.created_at.toISOString(),
    executionMode: row.execution_mode === "WindowsLab" ? "WINDOWS_LAB" : "SIMULATION_ONLY",
    operationResults: [],
  };
}

export async function submitAutomationJob(
  actor: Employee,
  request: AutomationJobRequest,
  idempotencyKey: string,
  sourceOnboardingRequestId?: string,
  options: AutomationJobSubmissionOptions = {},
): Promise<SubmitAutomationJobResult> {
  const operations = automationOperations(request);
  if (
    !canSubmitAutomationOperations(actor, operations) ||
    !actor.applicationUserId ||
    idempotencyKey.length < 1 ||
    idempotencyKey.length > 200
  )
    return { kind: "forbidden" };

  const executionMode = process.env.AUTOMATION_EXECUTION_MODE ?? "Simulation";
  if (executionMode !== "Simulation" && executionMode !== "WindowsLab")
    throw new Error("Invalid automation execution mode.");
  const windowsLabCardholderRequest = executionMode === "WindowsLab" && request.jobType === "IDFLOW_CARDHOLDER_CREATE";
  if (
    executionMode === "WindowsLab" &&
    (process.env.VERCEL_ENV === "production" ||
      request.jobType === "EXCHANGE_MAILBOX_ENABLE" ||
      request.jobType === "EMPLOYEE_ONBOARDING" ||
      (windowsLabCardholderRequest && process.env.AUTOMATION_IDFLOW_ENABLED !== "true") ||
      operations.includes("IDFLOW_BADGE_PRINT"))
  )
    return { kind: "forbidden" };
  const approvalRequired =
    options.forceIndependentApproval === true ||
    executionMode === "WindowsLab" ||
    operations.some((operation) =>
      requiresIndependentApproval(actor.role as "TECHNICIAN" | "ADMIN" | "SUPER_ADMIN", operation),
    );
  const payloadHash = hashAutomationJob(request.jobType, request.parameters);
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    if (sourceOnboardingRequestId) {
      if (request.jobType !== "EMPLOYEE_ONBOARDING") {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }
      const source = await client.query<{
        first_name: string;
        last_name: string;
        main_contact_email: string;
        automation_job_id: string | null;
      }>(
        "SELECT first_name, last_name, main_contact_email, automation_job_id FROM it_onboarding_requests WHERE id = $1 FOR UPDATE",
        [sourceOnboardingRequestId],
      );
      const submittedEmployee = request.parameters.employee;
      const record = source.rows[0];
      if (
        !record ||
        submittedEmployee.givenName !== record.first_name ||
        submittedEmployee.surname !== record.last_name ||
        submittedEmployee.email !== record.main_contact_email.toLowerCase() ||
        submittedEmployee.userPrincipalName !== record.main_contact_email.toLowerCase()
      ) {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }
      const priorMcpOperation = await client.query<{ id: string }>(
        "SELECT j.id FROM automation_jobs j JOIN automation_audit_events e ON e.job_id = j.id WHERE e.event_type = 'JOB_SUBMITTED' AND e.details ->> 'submissionChannel' = 'MCP_TUNNEL' AND e.details ->> 'sourceOnboardingRequestId' = $1 AND j.job_type IN ('AD_ACCOUNT_CREATE', 'IDFLOW_CARDHOLDER_CREATE') LIMIT 1",
        [sourceOnboardingRequestId],
      );
      if (priorMcpOperation.rows[0]) {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }
      if (record.automation_job_id) {
        const linked = await client.query<{ requester_id: string; idempotency_key: string }>(
          "SELECT requester_id, idempotency_key FROM automation_jobs WHERE id = $1",
          [record.automation_job_id],
        );
        const linkedJob = linked.rows[0];
        if (linkedJob?.requester_id !== actor.applicationUserId || linkedJob.idempotency_key !== idempotencyKey) {
          await client.query("ROLLBACK");
          return { kind: "conflict" };
        }
      }
    }
    if (options.mcpOnboardingRequestId) {
      const source = await client.query<{
        first_name: string;
        last_name: string;
        main_contact_email: string;
        automation_job_id: string | null;
      }>(
        "SELECT first_name, last_name, main_contact_email, automation_job_id FROM it_onboarding_requests WHERE id = $1 FOR UPDATE",
        [options.mcpOnboardingRequestId],
      );
      const record = source.rows[0];
      const sourceEmail = record?.main_contact_email.trim().toLowerCase();
      const identityMatches =
        request.jobType === "AD_ACCOUNT_CREATE"
          ? request.parameters.givenName === record?.first_name.trim() &&
            request.parameters.surname === record?.last_name.trim() &&
            request.parameters.email === sourceEmail &&
            request.parameters.userPrincipalName === sourceEmail
          : request.jobType === "IDFLOW_CARDHOLDER_CREATE"
            ? request.parameters.staffName === `${record?.first_name.trim()} ${record?.last_name.trim()}`
            : false;
      if (!record || record.automation_job_id || !identityMatches) {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }

      const priorOperation = await client.query<{ requester_id: string; idempotency_key: string }>(
        "SELECT j.requester_id, j.idempotency_key FROM automation_jobs j JOIN automation_audit_events e ON e.job_id = j.id WHERE e.event_type = 'JOB_SUBMITTED' AND e.details ->> 'submissionChannel' = 'MCP_TUNNEL' AND e.details ->> 'sourceOnboardingRequestId' = $1 AND j.job_type = $2 LIMIT 1",
        [options.mcpOnboardingRequestId, request.jobType],
      );
      const existing = priorOperation.rows[0];
      if (
        existing &&
        (existing.requester_id !== actor.applicationUserId || existing.idempotency_key !== idempotencyKey)
      ) {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }
    }
    const inserted = await client.query<JobRow>(
      "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, execution_mode, approval_required) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (requester_id, idempotency_key) DO NOTHING RETURNING id, job_type, status, payload_sha256, execution_mode, attempt_count, created_at",
      [
        request.jobType,
        approvalRequired ? "PENDING_APPROVAL" : "QUEUED",
        actor.applicationUserId,
        idempotencyKey,
        request.parameters,
        payloadHash,
        executionMode,
        approvalRequired,
      ],
    );

    if (!inserted.rows[0]) {
      const existing = await client.query<JobRow>(
        "SELECT id, job_type, status, payload_sha256, payload, execution_mode, attempt_count, created_at FROM automation_jobs WHERE requester_id = $1 AND idempotency_key = $2",
        [actor.applicationUserId, idempotencyKey],
      );
      const job = existing.rows[0];
      if (!job) throw new Error("The idempotent automation job could not be read after conflict.");
      if (
        job.job_type !== request.jobType ||
        job.payload_sha256 !== payloadHash ||
        job.execution_mode !== executionMode
      ) {
        await client.query("ROLLBACK");
        return { kind: "conflict" };
      }
      if (sourceOnboardingRequestId) {
        const linked = await client.query<{ id: string }>(
          "SELECT id FROM it_onboarding_requests WHERE automation_job_id = $1",
          [job.id],
        );
        if (linked.rows[0]?.id !== sourceOnboardingRequestId) {
          await client.query("ROLLBACK");
          return { kind: "conflict" };
        }
      }
      if (options.submissionChannel === "MCP_TUNNEL" && options.forceIndependentApproval === true) {
        const provenance = await client.query<{
          approval_required: boolean;
          approval_job_id: string | null;
          submission_channel: string | null;
          source_request_id: string | null;
        }>(
          "SELECT jobs.approval_required, approvals.job_id AS approval_job_id, events.details ->> 'submissionChannel' AS submission_channel, events.details ->> 'sourceOnboardingRequestId' AS source_request_id FROM automation_jobs jobs LEFT JOIN automation_approvals approvals ON approvals.job_id = jobs.id LEFT JOIN automation_audit_events events ON events.job_id = jobs.id AND events.event_type = 'JOB_SUBMITTED' WHERE jobs.id = $1",
          [job.id],
        );
        const receipt = provenance.rows[0];
        if (
          !receipt?.approval_required ||
          !receipt.approval_job_id ||
          receipt.submission_channel !== "MCP_TUNNEL" ||
          receipt.source_request_id !== options.mcpOnboardingRequestId
        ) {
          await client.query("ROLLBACK");
          return { kind: "conflict" };
        }
      }
      await client.query("COMMIT");
      return { kind: "replayed", job: toJobStatus(job) };
    }

    const job = inserted.rows[0];
    if (sourceOnboardingRequestId) {
      await client.query(
        "UPDATE it_onboarding_requests SET automation_job_id = $1, status = 'In progress', updated_at = now() WHERE id = $2",
        [job.id, sourceOnboardingRequestId],
      );
    }
    if (approvalRequired) {
      await client.query(
        "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, $2, $3, 'PENDING', $4)",
        [job.id, job.job_type, actor.applicationUserId, payloadHash],
      );
    }
    await client.query(
      "INSERT INTO automation_job_steps (job_id, step_key, status) SELECT $1, step_key, 'PENDING' FROM unnest($2::text[]) AS step_key",
      [job.id, initialStepKeys(request)],
    );
    await client.query(
      "INSERT INTO automation_audit_events (job_id, actor_id, event_type, details) VALUES ($1, $2, 'JOB_SUBMITTED', $3)",
      [
        job.id,
        actor.applicationUserId,
        {
          jobType: job.job_type,
          payloadSha256: payloadHash,
          executionMode,
          approvalRequired,
          authorizedRole: actor.role,
          ...(options.submissionChannel ? { submissionChannel: options.submissionChannel } : {}),
          ...(options.sourceOnboardingRequestId
            ? { sourceOnboardingRequestId: options.sourceOnboardingRequestId }
            : {}),
        },
      ],
    );
    await client.query("COMMIT");
    return { kind: "created", job: toJobStatus({ ...job, payload: request.parameters }) };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function submitMcpOnboardingOperation(
  actor: Employee,
  input: McpOperationRequest,
): Promise<SubmitMcpOnboardingOperationResult> {
  if (!actor.applicationUserId || (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN"))
    return { kind: "forbidden" };

  const source = await getPool().query<{
    first_name: string;
    last_name: string;
    main_contact_email: string;
    automation_job_id: string | null;
  }>("SELECT first_name, last_name, main_contact_email, automation_job_id FROM it_onboarding_requests WHERE id = $1", [
    input.onboardingRequestId,
  ]);
  const onboarding = source.rows[0];
  if (!onboarding) return { kind: "not-found" };
  if (onboarding.automation_job_id) return { kind: "conflict" };

  const givenName = onboarding.first_name.trim();
  const surname = onboarding.last_name.trim();
  const email = onboarding.main_contact_email.trim().toLowerCase();
  const jobRequest =
    input.operation === "AD_ACCOUNT_CREATE"
      ? {
          jobType: "AD_ACCOUNT_CREATE" as const,
          parameters: {
            givenName,
            surname,
            displayName: `${givenName} ${surname}`,
            samAccountName: input.samAccountName,
            userPrincipalName: email,
            email,
            department: input.department,
            title: input.title,
          },
        }
      : {
          jobType: "IDFLOW_CARDHOLDER_CREATE" as const,
          parameters: { staffName: `${givenName} ${surname}`, department: input.department, title: input.title },
        };
  const parsed = automationJobRequestSchema.safeParse(jobRequest);
  if (!parsed.success) return { kind: "conflict" };

  const idempotencyKey = `mcp-onboarding-${input.operation.toLowerCase()}-${input.onboardingRequestId}`;
  return submitAutomationJob(actor, parsed.data, idempotencyKey, undefined, {
    forceIndependentApproval: true,
    mcpOnboardingRequestId: input.onboardingRequestId,
    submissionChannel: "MCP_TUNNEL",
    sourceOnboardingRequestId: input.onboardingRequestId,
  });
}

export async function getAutomationJobStatus(actor: Employee, jobId: string): Promise<AutomationJobStatus | null> {
  if (!actor.applicationUserId) return null;
  const result = await getPool().query<JobRow>(
    "SELECT jobs.id, jobs.job_type, jobs.status, jobs.payload_sha256, jobs.payload, jobs.attempt_count, jobs.created_at, jobs.execution_mode FROM automation_jobs jobs WHERE jobs.id = $1 AND (jobs.requester_id = $2 OR $3 = 'SUPER_ADMIN')",
    [jobId, actor.applicationUserId, actor.role],
  );
  const job = result.rows[0];
  if (!job) return null;
  const steps = await getPool().query<{
    step_key: string;
    status: string;
    attempt_count: number;
    outcome: Record<string, unknown>;
    updated_at: Date;
  }>(
    "SELECT step_key, status, attempt_count, outcome, updated_at FROM automation_job_steps WHERE job_id = $1 ORDER BY CASE step_key WHEN 'ad-account' THEN 1 WHEN 'exchange-mailbox' THEN 2 WHEN 'idflow-cardholder' THEN 3 ELSE 4 END",
    [jobId],
  );
  return {
    ...toJobStatus(job),
    operationResults: steps.rows.map((step) => ({
      stepKey: step.step_key,
      status: step.status,
      attemptCount: step.attempt_count,
      outcome: step.outcome,
      updatedAt: step.updated_at.toISOString(),
    })),
  };
}

export async function getMcpAutomationJobStatus(
  actor: Employee,
  jobId: string,
): Promise<McpAutomationJobStatus | null> {
  if (!actor.applicationUserId || (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")) return null;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const result = await client.query<JobRow>(
      "SELECT jobs.id, jobs.job_type, jobs.status, jobs.payload_sha256, jobs.attempt_count, jobs.created_at, jobs.execution_mode FROM automation_jobs jobs WHERE jobs.id = $1 AND jobs.requester_id = $2 AND EXISTS (SELECT 1 FROM automation_audit_events events WHERE events.job_id = jobs.id AND events.event_type = 'JOB_SUBMITTED' AND events.details ->> 'submissionChannel' = 'MCP_TUNNEL')",
      [jobId, actor.applicationUserId],
    );
    const job = result.rows[0];
    if (!job) {
      await client.query("ROLLBACK");
      return null;
    }
    const steps = await client.query<AutomationOperationResult>(
      'SELECT step_key AS "stepKey", status, attempt_count AS "attemptCount", outcome, updated_at AS "updatedAt" FROM automation_job_steps WHERE job_id = $1 ORDER BY step_key',
      [jobId],
    );
    await client.query(
      "INSERT INTO automation_audit_events (job_id, actor_id, event_type, details) VALUES ($1, $2, 'MCP_STATUS_READ', $3)",
      [jobId, actor.applicationUserId, { jobType: job.job_type, submissionChannel: "MCP_TUNNEL" }],
    );
    await client.query("COMMIT");
    return sanitizeMcpAutomationStatus({
      ...toJobStatus(job),
      operationResults: steps.rows.map((step) => ({
        ...step,
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listPendingAutomationJobs(actor: Employee): Promise<PendingAutomationJob[] | null> {
  if (actor.role !== "SUPER_ADMIN") return null;
  const result = await getPool().query<
    JobRow & {
      payload: unknown;
      requester_id: string;
      requester_email: string;
      requester_display_name: string;
    }
  >(
    "SELECT jobs.id, jobs.job_type, jobs.status, jobs.payload_sha256, jobs.payload, jobs.attempt_count, jobs.created_at, jobs.execution_mode, jobs.requester_id, users.email AS requester_email, users.display_name AS requester_display_name FROM automation_jobs jobs JOIN application_users users ON users.id = jobs.requester_id WHERE jobs.status = 'PENDING_APPROVAL' ORDER BY jobs.created_at LIMIT 50",
  );

  return result.rows.map((row) => ({
    ...toJobStatus(row),
    payload: row.payload,
    requesterId: row.requester_id,
    requesterEmail: row.requester_email,
    requesterDisplayName: row.requester_display_name,
  }));
}

export async function decideAutomationJob(
  actor: Employee,
  jobId: string,
  decision: "APPROVED" | "REJECTED",
  reason?: string,
): Promise<DecideAutomationJobResult> {
  if (!actor.applicationUserId) return { kind: "forbidden" };

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<JobRow>(
      "SELECT id, job_type, status, requester_id, payload_sha256, payload, execution_mode, attempt_count, created_at FROM automation_jobs WHERE id = $1 FOR UPDATE",
      [jobId],
    );
    const job = selected.rows[0];
    if (!job) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }
    if (actor.role !== "SUPER_ADMIN" || job.requester_id === actor.applicationUserId) {
      await client.query("ROLLBACK");
      return { kind: "forbidden" };
    }
    if (job.status !== "PENDING_APPROVAL") {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }
    if (decision === "APPROVED" && !isSupportedAutomationJobType(job.job_type)) {
      await client.query("ROLLBACK");
      return { kind: "unsupported" };
    }

    const approval = await client.query<{ status: string }>(
      "SELECT status FROM automation_approvals WHERE job_id = $1 FOR UPDATE",
      [jobId],
    );
    if (approval.rows[0]?.status !== "PENDING") {
      await client.query("ROLLBACK");
      return { kind: "conflict" };
    }

    await client.query(
      "UPDATE automation_approvals SET status = $2, approver_id = $3, decision_reason = $4, decided_at = now() WHERE job_id = $1 AND status = 'PENDING'",
      [jobId, decision, actor.applicationUserId, reason ?? null],
    );

    if (decision === "APPROVED") {
      await client.query("UPDATE automation_jobs SET status = 'APPROVED' WHERE id = $1", [jobId]);
      const queued = await client.query<JobRow>(
        "UPDATE automation_jobs SET status = 'QUEUED' WHERE id = $1 RETURNING id, job_type, status, payload_sha256, execution_mode, attempt_count, created_at",
        [jobId],
      );
      await client.query(
        "INSERT INTO automation_audit_events (job_id, actor_id, event_type, details) VALUES ($1, $2, 'JOB_QUEUED', $3)",
        [jobId, actor.applicationUserId, { jobType: job.job_type }],
      );
      await client.query("COMMIT");
      return { kind: "decided", job: toJobStatus({ ...queued.rows[0], payload: job.payload }) };
    }

    const rejected = await client.query<JobRow>(
      "UPDATE automation_jobs SET status = 'REJECTED' WHERE id = $1 RETURNING id, job_type, status, payload_sha256, execution_mode, attempt_count, created_at",
      [jobId],
    );
    await client.query("COMMIT");
    return { kind: "decided", job: toJobStatus({ ...rejected.rows[0], payload: job.payload }) };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
