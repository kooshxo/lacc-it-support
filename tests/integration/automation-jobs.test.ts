import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  decideAutomationJob,
  getMcpAutomationJobStatus,
  getAutomationJobStatus,
  listPendingAutomationJobs,
  submitMcpOnboardingOperation,
  submitAutomationJob,
} from "@/lib/automation-jobs";
import { automationJobRequestSchema, automationOperations } from "@/lib/automation-payload";
import { hashAutomationJob } from "@/lib/automation-job-hash";
import { claimNextAutomationJob } from "@/lib/automation-worker";
import type { Employee } from "@/lib/domain/models";
import { getPool } from "@/lib/postgres";

const tenantId = randomUUID();
const adminId = randomUUID();
const technicianId = randomUUID();
const superAdminId = randomUUID();
const admin: Employee = {
  applicationUserId: adminId,
  employeeUid: "admin@example.test",
  email: "admin@example.test",
  displayName: "Admin",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};
const technician: Employee = {
  ...admin,
  applicationUserId: technicianId,
  employeeUid: "tech@example.test",
  email: "tech@example.test",
  role: "TECHNICIAN",
};
const superAdmin: Employee = {
  ...admin,
  applicationUserId: superAdminId,
  employeeUid: "super@example.test",
  email: "super@example.test",
  role: "SUPER_ADMIN",
};

async function createApprovalRequiredJob(
  request: ReturnType<typeof automationJobRequestSchema.parse>,
  requester: Employee = admin,
  executionMode: "Simulation" | "WindowsLab" = "Simulation",
) {
  const id = randomUUID();
  const payloadSha256 = hashAutomationJob(request.jobType, request.parameters);
  await getPool().query(
    "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256, approval_required, execution_mode) VALUES ($1, $2, 'PENDING_APPROVAL', $3, $4, $5, $6, true, $7)",
    [id, request.jobType, requester.applicationUserId, randomUUID(), request.parameters, payloadSha256, executionMode],
  );
  await getPool().query(
    "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, $2, $3, 'PENDING', $4)",
    [id, request.jobType, requester.applicationUserId, payloadSha256],
  );
  const stepByOperation: Record<string, string> = {
    AD_ACCOUNT_CREATE: "ad-account",
    EXCHANGE_MAILBOX_ENABLE: "exchange-mailbox",
    IDFLOW_CARDHOLDER_CREATE: "idflow-cardholder",
    IDFLOW_BADGE_PRINT: "idflow-badge-print",
  };
  await getPool().query(
    "INSERT INTO automation_job_steps (job_id, step_key, status) SELECT $1, step_key, 'PENDING' FROM unnest($2::text[]) AS step_key",
    [id, automationOperations(request).map((operation) => stepByOperation[operation])],
  );
  return id;
}

describe("automation job submission", () => {
  beforeAll(async () => {
    await getPool().query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, $6), ($7, $2, $8, $9, $10, $11), ($12, $2, $13, $14, $15, $16)",
      [
        adminId,
        tenantId,
        randomUUID(),
        admin.email,
        admin.displayName,
        "ADMIN",
        technicianId,
        randomUUID(),
        technician.email,
        technician.displayName,
        "TECHNICIAN",
        superAdminId,
        randomUUID(),
        superAdmin.email,
        superAdmin.displayName,
        "SUPER_ADMIN",
      ],
    );
  });

  it("queues each role-authorized non-destructive operation without creating an approval", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "IDFLOW_CARDHOLDER_CREATE",
      parameters: { staffName: "QA Simulation", department: "Testing", title: "Synthetic" },
    });
    const result = await submitAutomationJob(technician, request, randomUUID());
    expect(result.kind).toBe("created");
    if (result.kind !== "created") return;
    expect(result.job.status).toBe("QUEUED");
    const [job, approval, steps] = await Promise.all([
      getPool().query("SELECT approval_required FROM automation_jobs WHERE id = $1", [result.job.id]),
      getPool().query("SELECT id FROM automation_approvals WHERE job_id = $1", [result.job.id]),
      getPool().query("SELECT step_key FROM automation_job_steps WHERE job_id = $1", [result.job.id]),
    ]);
    expect(job.rows[0]?.approval_required).toBe(false);
    expect(approval.rows).toHaveLength(0);
    expect(steps.rows).toEqual([{ step_key: "idflow-cardholder" }]);
  });

  it("rejects technician onboarding plans that include unauthorized directory operations", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "QA",
          surname: "Simulation",
          displayName: "QA Simulation",
          samAccountName: "qa-sim",
          userPrincipalName: "qa-sim@example.test",
          email: "qa-sim@example.test",
          department: "Testing",
          title: "Synthetic",
        },
        createAdAccount: true,
        createMailbox: false,
        createCardholder: true,
        printBadge: true,
      },
    });
    await expect(submitAutomationJob(technician, request, randomUUID())).resolves.toEqual({ kind: "forbidden" });
  });

  it("queues an authorized operation without approval and replays it idempotently", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "new.staff@example.test" },
    });
    const key = randomUUID();
    const first = await submitAutomationJob(admin, request, key);
    expect(first.kind).toBe("created");
    if (first.kind !== "created") return;
    expect(first.job.status).toBe("QUEUED");
    const replay = await submitAutomationJob(admin, request, key);
    expect(replay).toMatchObject({ kind: "replayed", job: { id: first.job.id, status: "QUEUED" } });
    const job = await getPool().query("SELECT approval_required FROM automation_jobs WHERE id = $1", [first.job.id]);
    expect(job.rows[0]?.approval_required).toBe(false);
    const approval = await getPool().query("SELECT id FROM automation_approvals WHERE job_id = $1", [first.job.id]);
    expect(approval.rows).toEqual([]);
    const audit = await getPool().query("SELECT event_type FROM automation_audit_events WHERE job_id = $1", [
      first.job.id,
    ]);
    expect(audit.rows.map((row) => row.event_type)).toEqual(["JOB_SUBMITTED"]);
  });

  it("requires independent approval for MCP submissions and returns sanitized status only to the requester", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "AD_ACCOUNT_CREATE",
      parameters: {
        givenName: "Synthetic",
        surname: "User",
        displayName: "Synthetic User",
        samAccountName: "synthetic-user",
        userPrincipalName: "synthetic.user@example.test",
        email: "synthetic.user@example.test",
        department: "Testing",
        title: "Synthetic",
      },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID(), undefined, {
      forceIndependentApproval: true,
      submissionChannel: "MCP_TUNNEL",
    });
    if (submission.kind !== "created") throw new Error("Expected an approval-pending job.");

    expect(submission.job.status).toBe("PENDING_APPROVAL");
    const approval = await getPool().query("SELECT status FROM automation_approvals WHERE job_id = $1", [
      submission.job.id,
    ]);
    expect(approval.rows).toEqual([{ status: "PENDING" }]);
    const audit = await getPool().query(
      "SELECT details FROM automation_audit_events WHERE job_id = $1 AND event_type = 'JOB_SUBMITTED'",
      [submission.job.id],
    );
    expect(audit.rows[0]?.details).toMatchObject({ approvalRequired: true, submissionChannel: "MCP_TUNNEL" });

    await getPool().query("UPDATE automation_job_steps SET status = 'FAILED', outcome = $2 WHERE job_id = $1", [
      submission.job.id,
      {
        outcome: "FAILED",
        errorCode: "DIRECTORY_RESPONSE_UNCONFIRMED",
        summary: "Private User private@example.test Secret!",
      },
    ]);
    const safe = await getMcpAutomationJobStatus(admin, submission.job.id);
    expect(safe?.operations[0]).toMatchObject({
      operation: "AD_ACCOUNT_CREATE",
      result: "FAILED",
      failureCode: "DIRECTORY_RESPONSE_UNCONFIRMED",
    });
    expect(JSON.stringify(safe)).not.toContain("private@example.test");
    expect(JSON.stringify(safe)).not.toContain("Secret!");
    await expect(getMcpAutomationJobStatus(superAdmin, submission.job.id)).resolves.toBeNull();
  });

  it("rejects a portal-only idempotency collision and hides portal-only jobs from MCP status", async () => {
    const sourceId = randomUUID();
    const email = "synthetic.collision@example.test";
    await getPool().query(
      "INSERT INTO it_onboarding_requests (id, first_name, last_name, start_date, main_contact_email, requested_by) VALUES ($1, 'Synthetic', 'Collision', '2026-12-01', $2, $3)",
      [sourceId, email, admin.email],
    );
    const request = automationJobRequestSchema.parse({
      jobType: "AD_ACCOUNT_CREATE",
      parameters: {
        givenName: "Synthetic",
        surname: "Collision",
        displayName: "Synthetic Collision",
        samAccountName: "synthetic-collision",
        userPrincipalName: email,
        email,
        department: "Testing",
        title: "Synthetic",
      },
    });
    const idempotencyKey = `mcp-onboarding-ad_account_create-${sourceId}`;
    const portalJob = await submitAutomationJob(admin, request, idempotencyKey);
    if (portalJob.kind !== "created") throw new Error("Expected a portal-only job.");

    await expect(getMcpAutomationJobStatus(admin, portalJob.job.id)).resolves.toBeNull();
    await expect(
      submitAutomationJob(admin, request, idempotencyKey, undefined, {
        forceIndependentApproval: true,
        mcpOnboardingRequestId: sourceId,
        submissionChannel: "MCP_TUNNEL",
        sourceOnboardingRequestId: sourceId,
      }),
    ).resolves.toEqual({ kind: "conflict" });
  });

  it("replays an MCP onboarding operation without creating a second job", async () => {
    const sourceId = randomUUID();
    await getPool().query(
      "INSERT INTO it_onboarding_requests (id, first_name, last_name, start_date, main_contact_email, requested_by) VALUES ($1, 'Synthetic', 'Replay', '2026-12-01', 'synthetic.replay@example.test', $2)",
      [sourceId, admin.email],
    );
    const input = {
      onboardingRequestId: sourceId,
      operation: "AD_ACCOUNT_CREATE" as const,
      samAccountName: "synthetic-replay",
      department: "Testing",
      title: "Synthetic",
    };

    const first = await submitMcpOnboardingOperation(admin, input);
    if (first.kind !== "created") throw new Error("Expected an approval-pending MCP job.");
    const replay = await submitMcpOnboardingOperation(admin, input);

    expect(first.job.status).toBe("PENDING_APPROVAL");
    expect(replay).toMatchObject({ kind: "replayed", job: { id: first.job.id, status: "PENDING_APPROVAL" } });
    const count = await getPool().query(
      "SELECT COUNT(*)::int AS count FROM automation_jobs WHERE requester_id = $1 AND idempotency_key = $2",
      [adminId, `mcp-onboarding-ad_account_create-${sourceId}`],
    );
    expect(count.rows[0]?.count).toBe(1);
  });

  it("rejects changed payloads for an existing key and blocks technicians", async () => {
    const firstRequest = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "one@example.test" },
    });
    const changedRequest = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "two@example.test" },
    });
    const key = randomUUID();
    await submitAutomationJob(admin, firstRequest, key);
    await expect(submitAutomationJob(admin, changedRequest, key)).resolves.toEqual({ kind: "conflict" });
    await expect(submitAutomationJob(technician, firstRequest, randomUUID())).resolves.toEqual({ kind: "forbidden" });
  });

  it("handles concurrent duplicate submissions and limits status visibility", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "parallel@example.test" },
    });
    const key = randomUUID();
    const results = await Promise.all([
      submitAutomationJob(admin, request, key),
      submitAutomationJob(admin, request, key),
    ]);
    const ids = results.flatMap((result) =>
      result.kind === "created" || result.kind === "replayed" ? [result.job.id] : [],
    );
    expect(new Set(ids).size).toBe(1);
    expect(results.map((result) => result.kind).sort()).toEqual(["created", "replayed"]);
    const jobId = ids[0];
    await expect(getAutomationJobStatus(admin, jobId)).resolves.toMatchObject({ status: "QUEUED" });
    await expect(getAutomationJobStatus(technician, jobId)).resolves.toBeNull();
    await expect(getAutomationJobStatus(superAdmin, jobId)).resolves.toMatchObject({ id: jobId });
  });

  it("requires a non-requesting Super Admin to decide and audits the queued outcome", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "approval@example.test" },
    });
    const jobId = await createApprovalRequiredJob(request);

    await expect(decideAutomationJob(technician, jobId, "APPROVED")).resolves.toEqual({
      kind: "forbidden",
    });
    await expect(decideAutomationJob(admin, jobId, "APPROVED")).resolves.toEqual({
      kind: "forbidden",
    });
    await expect(decideAutomationJob(superAdmin, jobId, "APPROVED", "Reviewed")).resolves.toMatchObject({
      kind: "decided",
      job: { id: jobId, status: "QUEUED" },
    });

    const events = await getPool().query(
      "SELECT event_type, actor_id FROM automation_audit_events WHERE job_id = $1 ORDER BY id",
      [jobId],
    );
    expect(events.rows.map((row) => row.event_type)).toEqual(["JOB_APPROVED", "JOB_QUEUED"]);
    expect(events.rows[1].actor_id).toBe(superAdminId);
    await getPool().query("UPDATE automation_jobs SET status = 'CANCELLED' WHERE id = $1", [jobId]);
    await getPool().query(
      "UPDATE automation_job_steps SET status = 'CANCELLED' WHERE job_id = $1 AND status = 'PENDING'",
      [jobId],
    );
  });

  it("lets a Technician queue an ID Flow job without an approval record", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "IDFLOW_CARDHOLDER_CREATE",
      parameters: { staffName: "Legacy Example", department: "IT", title: "Technician" },
    });
    const submission = await submitAutomationJob(technician, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    const statuses = await getPool().query(
      "SELECT status AS job_status, approval_required FROM automation_jobs WHERE id = $1",
      [submission.job.id],
    );
    expect(statuses.rows).toEqual([{ job_status: "QUEUED", approval_required: false }]);
    const approvals = await getPool().query("SELECT id FROM automation_approvals WHERE job_id = $1", [
      submission.job.id,
    ]);
    expect(approvals.rows).toEqual([]);
  });

  it("shows pending immutable parameters only to Super Admins", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "review@example.test" },
    });
    const jobId = await createApprovalRequiredJob(request);

    await expect(listPendingAutomationJobs(admin)).resolves.toBeNull();
    await expect(listPendingAutomationJobs(superAdmin)).resolves.toContainEqual(
      expect.objectContaining({
        id: jobId,
        jobType: request.jobType,
        status: "PENDING_APPROVAL",
        payload: request.parameters,
        requesterEmail: admin.email,
      }),
    );
  });

  it("persists the approved onboarding operation plan as independent steps", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "Taylor",
          surname: "Example",
          displayName: "Taylor Example",
          samAccountName: "examplet",
          userPrincipalName: "taylor@example.test",
          email: "texample@example.test",
          department: "IT",
          title: "Technician",
        },
        createMailbox: true,
        createCardholder: true,
        printBadge: true,
      },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    const steps = await getPool().query(
      "SELECT step_key, status FROM automation_job_steps WHERE job_id = $1 ORDER BY step_key",
      [submission.job.id],
    );
    expect(steps.rows).toEqual([
      { step_key: "ad-account", status: "PENDING" },
      { step_key: "exchange-mailbox", status: "PENDING" },
      { step_key: "idflow-badge-print", status: "PENDING" },
      { step_key: "idflow-cardholder", status: "PENDING" },
    ]);
  });

  it("omits onboarding operations that were not selected", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "Taylor",
          surname: "Example",
          displayName: "Taylor Example",
          samAccountName: "examplet",
          userPrincipalName: "taylor@example.test",
          email: "texample@example.test",
          department: "IT",
          title: "Technician",
        },
        createAdAccount: true,
        createMailbox: false,
        createCardholder: false,
        printBadge: false,
      },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    const steps = await getPool().query(
      "SELECT step_key, status FROM automation_job_steps WHERE job_id = $1 ORDER BY step_key",
      [submission.job.id],
    );
    expect(steps.rows).toEqual([{ step_key: "ad-account", status: "PENDING" }]);
  });

  it("reports AD-only onboarding as simulation-only", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "Taylor",
          surname: "Example",
          displayName: "Taylor Example",
          samAccountName: "examplet",
          userPrincipalName: "taylor@example.test",
          email: "texample@example.test",
          department: "IT",
          title: "Technician",
        },
        createMailbox: false,
        createCardholder: false,
        printBadge: false,
      },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    await expect(getAutomationJobStatus(admin, submission.job.id)).resolves.toMatchObject({
      executionMode: "SIMULATION_ONLY",
    });
  });

  it("keeps simulation mode pinned regardless of worker outcome text", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "Taylor",
          surname: "Example",
          displayName: "Taylor Example",
          samAccountName: "examplet",
          userPrincipalName: "taylor@example.test",
          email: "texample@example.test",
          department: "IT",
          title: "Technician",
        },
        createMailbox: true,
        createCardholder: false,
        printBadge: false,
      },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    await expect(getAutomationJobStatus(admin, submission.job.id)).resolves.toMatchObject({
      executionMode: "SIMULATION_ONLY",
    });
    await expect(getAutomationJobStatus(admin, submission.job.id)).resolves.toMatchObject({ status: "QUEUED" });

    await getPool().query(
      "UPDATE automation_job_steps SET status = 'COMPLETED', outcome = $2 WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [submission.job.id, { summary: "Mailbox enabled successfully." }],
    );
    await expect(getAutomationJobStatus(admin, submission.job.id)).resolves.toMatchObject({
      executionMode: "SIMULATION_ONLY",
    });

    await getPool().query(
      "UPDATE automation_job_steps SET outcome = $2 WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [submission.job.id, { summary: "SIMULATION ONLY: Mailbox enabled successfully." }],
    );
    await expect(getAutomationJobStatus(admin, submission.job.id)).resolves.toMatchObject({
      executionMode: "SIMULATION_ONLY",
    });
  });

  it("returns readable operation outcomes only after the job is authorized", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "taylor@example.test" },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    await getPool().query(
      "UPDATE automation_job_steps SET status = 'COMPLETED', outcome = $2 WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [submission.job.id, { summary: "SIMULATION ONLY: Mailbox enabled successfully." }],
    );

    await expect(getAutomationJobStatus(admin, submission.job.id)).resolves.toMatchObject({
      operationResults: [
        {
          stepKey: "exchange-mailbox",
          status: "COMPLETED",
          attemptCount: 0,
          outcome: { summary: "SIMULATION ONLY: Mailbox enabled successfully." },
        },
      ],
    });
    await expect(getAutomationJobStatus(technician, submission.job.id)).resolves.toBeNull();
  });

  it("allows only standalone AD and ID Flow requests in WindowsLab", async () => {
    vi.stubEnv("AUTOMATION_EXECUTION_MODE", "WindowsLab");
    vi.stubEnv("AUTOMATION_IDFLOW_ENABLED", "true");
    try {
      const exchange = automationJobRequestSchema.parse({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { userPrincipalName: "lab@example.test" },
      });
      await expect(submitAutomationJob(admin, exchange, randomUUID())).resolves.toEqual({ kind: "forbidden" });

      const onboarding = automationJobRequestSchema.parse({
        jobType: "EMPLOYEE_ONBOARDING",
        parameters: {
          employee: {
            givenName: "Synthetic",
            surname: "Lab",
            displayName: "Synthetic Lab",
            samAccountName: "synthetic.lab",
            userPrincipalName: "synthetic.lab@example.test",
            email: "synthetic.lab@example.test",
            department: "Testing",
            title: "Fixture",
          },
          createAdAccount: true,
          createMailbox: false,
          createCardholder: false,
          printBadge: false,
        },
      });
      await expect(submitAutomationJob(admin, onboarding, randomUUID())).resolves.toEqual({ kind: "forbidden" });

      const request = automationJobRequestSchema.parse({
        jobType: "AD_ACCOUNT_CREATE",
        parameters: {
          givenName: "Synthetic",
          surname: "Lab",
          displayName: "Synthetic Lab",
          samAccountName: "synthetic.lab",
          userPrincipalName: "synthetic.lab@example.test",
          email: "synthetic.lab@example.test",
          department: "Testing",
          title: "Fixture",
        },
      });
      const submitted = await submitAutomationJob(admin, request, randomUUID());
      if (submitted.kind !== "created") throw new Error("Expected a new job.");
      expect(submitted.job.executionMode).toBe("WINDOWS_LAB");
      expect(submitted.job.status).toBe("PENDING_APPROVAL");
      await expect(decideAutomationJob(superAdmin, submitted.job.id, "APPROVED")).resolves.toMatchObject({
        kind: "decided",
        job: { status: "QUEUED", executionMode: "WINDOWS_LAB" },
      });
      vi.stubEnv("AUTOMATION_EXECUTION_MODE", "Simulation");
      await expect(getAutomationJobStatus(admin, submitted.job.id)).resolves.toMatchObject({
        executionMode: "WINDOWS_LAB",
      });
      await expect(
        getPool().query("UPDATE automation_jobs SET execution_mode = 'Simulation' WHERE id = $1", [submitted.job.id]),
      ).rejects.toThrow("execution mode is immutable");
      await getPool().query("UPDATE automation_jobs SET status = 'CANCELLED' WHERE id = $1", [submitted.job.id]);
      await getPool().query(
        "UPDATE automation_job_steps SET status = 'CANCELLED' WHERE job_id = $1 AND status = 'PENDING'",
        [submitted.job.id],
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not claim approved Exchange jobs in WindowsLab even when the worker advertises Exchange", async () => {
    vi.stubEnv("AUTOMATION_EXECUTION_MODE", "WindowsLab");
    vi.stubEnv("VERCEL_ENV", "");
    try {
      const request = automationJobRequestSchema.parse({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { userPrincipalName: "blocked@example.test" },
      });
      const jobId = await createApprovalRequiredJob(request, admin, "WindowsLab");
      await expect(decideAutomationJob(superAdmin, jobId, "APPROVED")).resolves.toMatchObject({ kind: "decided" });

      const workerId = `windows-lab-${randomUUID()}`;
      await getPool().query(
        "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, execution_mode) VALUES ($1, $2, ARRAY['AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE', 'IDFLOW_CARDHOLDER_CREATE', 'EMPLOYEE_ONBOARDING'], 'WindowsLab')",
        [workerId, randomUUID().replaceAll("-", "").padEnd(64, "a")],
      );
      await expect(
        claimNextAutomationJob(
          {
            workerId,
            capabilities: [
              "AD_ACCOUNT_CREATE",
              "EXCHANGE_MAILBOX_ENABLE",
              "IDFLOW_CARDHOLDER_CREATE",
              "EMPLOYEE_ONBOARDING",
            ],
            executionMode: "WindowsLab",
          },
          ["AD_ACCOUNT_CREATE", "EXCHANGE_MAILBOX_ENABLE", "IDFLOW_CARDHOLDER_CREATE", "EMPLOYEE_ONBOARDING"],
          "WindowsLab",
        ),
      ).resolves.toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("requires a different Super Admin to approve a gated WindowsLab cardholder request", async () => {
    vi.stubEnv("AUTOMATION_EXECUTION_MODE", "WindowsLab");
    vi.stubEnv("AUTOMATION_IDFLOW_ENABLED", "true");
    vi.stubEnv("VERCEL_ENV", "");
    try {
      const request = automationJobRequestSchema.parse({
        jobType: "IDFLOW_CARDHOLDER_CREATE",
        parameters: { staffName: "Synthetic QA", department: "Testing", title: "Fixture" },
      });
      const submitted = await submitAutomationJob(superAdmin, request, randomUUID());
      expect(submitted.kind).toBe("created");
      if (submitted.kind !== "created") return;
      expect(submitted.job.status).toBe("PENDING_APPROVAL");

      const selfApproval = await decideAutomationJob(superAdmin, submitted.job.id, "APPROVED");
      expect(selfApproval.kind).toBe("forbidden");

      const reviewerId = randomUUID();
      await getPool().query(
        "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, 'SUPER_ADMIN')",
        [reviewerId, tenantId, randomUUID(), "reviewer@example.test", "Independent Reviewer"],
      );
      const reviewer = { ...superAdmin, applicationUserId: reviewerId, email: "reviewer@example.test" };
      const approved = await decideAutomationJob(reviewer, submitted.job.id, "APPROVED");
      expect(approved).toMatchObject({ kind: "decided", job: { status: "QUEUED", executionMode: "WINDOWS_LAB" } });

      const stored = await getPool().query("SELECT approval_required FROM automation_jobs WHERE id = $1", [
        submitted.job.id,
      ]);
      expect(stored.rows[0]?.approval_required).toBe(true);

      const workerId = `idflow-lab-${randomUUID()}`;
      await getPool().query(
        "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, execution_mode) VALUES ($1, $2, ARRAY['IDFLOW_CARDHOLDER_CREATE'], 'WindowsLab')",
        [workerId, randomUUID().replaceAll("-", "").padEnd(64, "a")],
      );
      const worker = { workerId, capabilities: ["IDFLOW_CARDHOLDER_CREATE"], executionMode: "WindowsLab" as const };
      vi.stubEnv("AUTOMATION_IDFLOW_ENABLED", "");
      await expect(claimNextAutomationJob(worker, ["IDFLOW_CARDHOLDER_CREATE"], "WindowsLab")).resolves.toBeNull();
      vi.stubEnv("AUTOMATION_IDFLOW_ENABLED", "true");
      const claim = await claimNextAutomationJob(worker, ["IDFLOW_CARDHOLDER_CREATE"], "WindowsLab");
      expect(claim).toMatchObject({
        jobId: submitted.job.id,
        approvalRequired: true,
        approverId: reviewerId,
        executionMode: "WindowsLab",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps WindowsLab ID Flow disabled by default and always rejects badge printing", async () => {
    vi.stubEnv("AUTOMATION_EXECUTION_MODE", "WindowsLab");
    vi.stubEnv("AUTOMATION_IDFLOW_ENABLED", "");
    vi.stubEnv("VERCEL_ENV", "");
    try {
      const gatedCardholder = automationJobRequestSchema.parse({
        jobType: "IDFLOW_CARDHOLDER_CREATE",
        parameters: { staffName: "Synthetic QA", department: "Testing", title: "Fixture" },
      });
      await expect(submitAutomationJob(superAdmin, gatedCardholder, randomUUID())).resolves.toEqual({
        kind: "forbidden",
      });

      vi.stubEnv("AUTOMATION_IDFLOW_ENABLED", "true");
      const print = automationJobRequestSchema.parse({
        jobType: "IDFLOW_BADGE_PRINT",
        parameters: { cardholderId: 12 },
      });
      await expect(submitAutomationJob(superAdmin, print, randomUUID())).resolves.toEqual({ kind: "forbidden" });

      vi.stubEnv("VERCEL_ENV", "production");
      const productionCardholder = automationJobRequestSchema.parse({
        jobType: "IDFLOW_CARDHOLDER_CREATE",
        parameters: { staffName: "Synthetic QA", department: "Testing", title: "Fixture" },
      });
      await expect(submitAutomationJob(superAdmin, productionCardholder, randomUUID())).resolves.toEqual({
        kind: "forbidden",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects self-approval, rejection after a decision, and missing jobs", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "reject@example.test" },
    });
    const selfSubmittedId = await createApprovalRequiredJob(request, superAdmin);
    await expect(decideAutomationJob(superAdmin, selfSubmittedId, "REJECTED")).resolves.toEqual({
      kind: "forbidden",
    });

    const jobId = await createApprovalRequiredJob(request);
    await expect(decideAutomationJob(superAdmin, jobId, "REJECTED", "Not approved")).resolves.toMatchObject({
      kind: "decided",
      job: { id: jobId, status: "REJECTED" },
    });
    await expect(decideAutomationJob(superAdmin, jobId, "APPROVED")).resolves.toEqual({
      kind: "conflict",
    });
    await expect(decideAutomationJob(superAdmin, randomUUID(), "REJECTED")).resolves.toEqual({ kind: "not-found" });
  });
});
