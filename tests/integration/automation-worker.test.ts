import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  authenticateAutomationWorker,
  claimNextAutomationJob,
  completeAutomationJob,
  completeAutomationJobStep,
  renewAutomationJobLease,
} from "@/lib/automation-worker";
import { getAutomationJobStatus, submitAutomationJob } from "@/lib/automation-jobs";
import { automationJobRequestSchema } from "@/lib/automation-payload";
import type { Employee } from "@/lib/domain/models";
import { getPool } from "@/lib/postgres";

const tenantId = randomUUID();
const requesterId = randomUUID();
const approverId = randomUUID();
const technicianId = randomUUID();
const exchangeWorkerId = `exchange-${randomUUID()}`;
const adWorkerId = `ad-${randomUUID()}`;
const idflowWorkerId = `idflow-${randomUUID()}`;
const onboardingWorkerId = `onboarding-${randomUUID()}`;
const exchangeToken = `token-${randomUUID()}-${randomUUID()}`;
const adToken = `token-${randomUUID()}-${randomUUID()}`;
const idflowToken = `token-${randomUUID()}-${randomUUID()}`;
const onboardingToken = `token-${randomUUID()}-${randomUUID()}`;
const requester: Employee = {
  applicationUserId: requesterId,
  employeeUid: "requester@example.test",
  email: "requester@example.test",
  displayName: "Requester",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};
const approver: Employee = { ...requester, applicationUserId: approverId, role: "SUPER_ADMIN" };
const technician: Employee = {
  ...requester,
  applicationUserId: technicianId,
  employeeUid: "technician@example.test",
  email: "technician@example.test",
  displayName: "Technician",
  role: "TECHNICIAN",
};

async function submitMailboxJob() {
  const request = automationJobRequestSchema.parse({
    jobType: "EXCHANGE_MAILBOX_ENABLE",
    parameters: { userPrincipalName: `worker-${randomUUID()}@example.test` },
  });
  const submission = await submitAutomationJob(requester, request, randomUUID());
  if (submission.kind !== "created") throw new Error("Expected a new job.");
  if (submission.job.status !== "QUEUED") throw new Error("Expected a directly queued job.");
  return submission.job.id;
}

describe("automation worker broker", () => {
  beforeAll(async () => {
    await getPool().query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, 'ADMIN'), ($6, $2, $7, $8, $9, 'SUPER_ADMIN'), ($10, $2, $11, $12, $13, 'TECHNICIAN')",
      [
        requesterId,
        tenantId,
        randomUUID(),
        requester.email,
        requester.displayName,
        approverId,
        randomUUID(),
        approver.email,
        approver.displayName,
        technicianId,
        randomUUID(),
        technician.email,
        technician.displayName,
      ],
    );
    await getPool().query(
      "INSERT INTO automation_workers (worker_id, token_sha256, capabilities) VALUES ($1, $2, ARRAY['EXCHANGE_MAILBOX_ENABLE']), ($3, $4, ARRAY['AD_ACCOUNT_CREATE']), ($5, $6, ARRAY['IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT']), ($7, $8, ARRAY['EMPLOYEE_ONBOARDING', 'AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE', 'IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT'])",
      [
        exchangeWorkerId,
        createHash("sha256").update(exchangeToken).digest("hex"),
        adWorkerId,
        createHash("sha256").update(adToken).digest("hex"),
        idflowWorkerId,
        createHash("sha256").update(idflowToken).digest("hex"),
        onboardingWorkerId,
        createHash("sha256").update(onboardingToken).digest("hex"),
      ],
    );
  });

  it("separates simulated traffic from approved WindowsLab jobs and workers", async () => {
    const simulationJobId = await submitMailboxJob();
    const liveId = `lab-${randomUUID()}`;
    const token = `lab-token-${randomUUID()}-${randomUUID()}`;
    await getPool().query(
      "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, execution_mode) VALUES ($1,$2,ARRAY['EXCHANGE_MAILBOX_ENABLE'],'WindowsLab')",
      [liveId, createHash("sha256").update(token).digest("hex")],
    );
    const live = await authenticateAutomationWorker(token);
    expect(live).toMatchObject({ executionMode: "WindowsLab" });
    vi.stubEnv("AUTOMATION_EXECUTION_MODE", "WindowsLab");
    try {
      await expect(claimNextAutomationJob(live!, ["EXCHANGE_MAILBOX_ENABLE"], "WindowsLab")).resolves.toBeNull();
      const liveJobId = await submitMailboxJob();
      await expect(
        getPool().query("UPDATE automation_jobs SET execution_mode='Simulation' WHERE id=$1", [liveJobId]),
      ).rejects.toThrow("execution mode is immutable");
      const simulatedWorker = await authenticateAutomationWorker(exchangeToken);
      await expect(claimNextAutomationJob(simulatedWorker!)).resolves.toBeNull();
      vi.stubEnv("VERCEL_ENV", "production");
      await expect(claimNextAutomationJob(live!, ["EXCHANGE_MAILBOX_ENABLE"], "WindowsLab")).resolves.toBeNull();
      vi.stubEnv("VERCEL_ENV", undefined);
      const claim = await claimNextAutomationJob(live!, ["EXCHANGE_MAILBOX_ENABLE"], "WindowsLab");
      expect(claim).toMatchObject({ jobId: liveJobId, executionMode: "WindowsLab" });
      expect(claim?.jobId).not.toBe(simulationJobId);
      await completeAutomationJob(live!, claim!.jobId, claim!.leaseToken, {
        outcome: "SUCCEEDED",
        summary: "Synthetic lab adapter confirmation.",
      });
      await expect(getAutomationJobStatus(requester, liveJobId)).resolves.toMatchObject({
        executionMode: "WINDOWS_LAB",
        status: "COMPLETED",
      });
    } finally {
      vi.unstubAllEnvs();
      const simulatedWorker = await authenticateAutomationWorker(exchangeToken);
      const pending = await claimNextAutomationJob(simulatedWorker!);
      expect(pending?.jobId).toBe(simulationJobId);
      await completeAutomationJob(simulatedWorker!, pending!.jobId, pending!.leaseToken, { outcome: "SUCCEEDED" });
    }
  });

  it("authenticates workers, routes by capability, and completes a leased job", async () => {
    const jobId = await submitMailboxJob();
    const exchangeWorker = await authenticateAutomationWorker(exchangeToken);
    const idflowWorker = await authenticateAutomationWorker(idflowToken);
    expect(exchangeWorker?.workerId).toBe(exchangeWorkerId);
    await expect(authenticateAutomationWorker("wrong-token")).resolves.toBeNull();
    expect(idflowWorker).not.toBeNull();

    await expect(claimNextAutomationJob(idflowWorker!)).resolves.toBeNull();
    await expect(claimNextAutomationJob(exchangeWorker!, ["IDFLOW_CARDHOLDER_CREATE"])).resolves.toBeNull();
    const claim = await claimNextAutomationJob(exchangeWorker!);
    expect(claim).toMatchObject({
      jobId,
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      payload: { userPrincipalName: expect.stringContaining("worker-") },
      attemptCount: 1,
    });
    expect(claim?.leaseToken).toBeTruthy();
    await expect(
      completeAutomationJob(idflowWorker!, jobId, claim!.leaseToken, { outcome: "SUCCEEDED" }),
    ).resolves.toEqual({ kind: "conflict" });
    await expect(
      completeAutomationJob(exchangeWorker!, jobId, randomUUID(), { outcome: "SUCCEEDED" }),
    ).resolves.toEqual({ kind: "conflict" });

    await expect(
      completeAutomationJob(exchangeWorker!, jobId, claim!.leaseToken, {
        outcome: "SUCCEEDED",
        summary: "Mailbox enabled.",
      }),
    ).resolves.toMatchObject({ kind: "completed", status: "COMPLETED" });
    await expect(getAutomationJobStatus(approver, jobId)).resolves.toMatchObject({
      status: "COMPLETED",
      attemptCount: 1,
    });
    const attempt = await getPool().query("SELECT outcome FROM automation_job_attempts WHERE job_id = $1", [jobId]);
    expect(attempt.rows[0].outcome).toBe("SUCCEEDED");
  });

  it("does not execute a queued direct job after the requester loses the required role", async () => {
    const jobId = await submitMailboxJob();
    await getPool().query("UPDATE application_users SET role = 'TECHNICIAN' WHERE id = $1", [requesterId]);
    try {
      const worker = await authenticateAutomationWorker(exchangeToken);
      await expect(claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"])).resolves.toBeNull();
    } finally {
      await getPool().query("UPDATE application_users SET role = 'ADMIN' WHERE id = $1", [requesterId]);
      const worker = await authenticateAutomationWorker(exchangeToken);
      const claim = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
      if (claim?.jobId === jobId) {
        await completeAutomationJob(worker!, claim.jobId, claim.leaseToken, { outcome: "SUCCEEDED" });
      }
    }
  });

  it("retries a known failure and sends an expired lease to manual reconciliation", async () => {
    const jobId = await submitMailboxJob();
    const worker = await authenticateAutomationWorker(exchangeToken);
    const claim = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
    expect(claim?.jobId).toBe(jobId);
    expect(claim).toMatchObject({ approvalRequired: false, approverId: null });
    await expect(
      completeAutomationJob(worker!, jobId, claim!.leaseToken, {
        outcome: "FAILED",
        errorCode: "TEMPORARY",
        summary: "Temporary adapter error.",
      }),
    ).resolves.toMatchObject({ kind: "completed", status: "QUEUED", attemptCount: 1 });
    const waitingStep = await getPool().query(
      "SELECT status, attempt_count FROM automation_job_steps WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [jobId],
    );
    expect(waitingStep.rows).toEqual([{ status: "PENDING", attempt_count: 1 }]);

    await getPool().query("UPDATE automation_jobs SET available_at = now() WHERE id = $1", [jobId]);
    const retry = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
    expect(retry?.attemptCount).toBe(2);
    const retryingStep = await getPool().query(
      "SELECT status, attempt_count FROM automation_job_steps WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [jobId],
    );
    expect(retryingStep.rows).toEqual([{ status: "RUNNING", attempt_count: 2 }]);
    await getPool().query("UPDATE automation_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [
      jobId,
    ]);
    await expect(claimNextAutomationJob(worker!)).resolves.toBeNull();
    await expect(getAutomationJobStatus(approver, jobId)).resolves.toMatchObject({ status: "MANUAL_RECONCILIATION" });
    const uncertainStep = await getPool().query(
      "SELECT status, attempt_count FROM automation_job_steps WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [jobId],
    );
    expect(uncertainStep.rows).toEqual([{ status: "MANUAL_RECONCILIATION", attempt_count: 2 }]);
    const attempts = await getPool().query(
      "SELECT outcome FROM automation_job_attempts WHERE job_id = $1 ORDER BY attempt_number",
      [jobId],
    );
    expect(attempts.rows.map((row) => row.outcome)).toEqual(["FAILED", "UNCERTAIN"]);
  });

  it("tracks the mailbox operation step through claim and completion", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: `step-${randomUUID()}@example.test` },
    });
    const submission = await submitAutomationJob(requester, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");
    expect(submission.job.status).toBe("QUEUED");

    const worker = await authenticateAutomationWorker(exchangeToken);
    const claim = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
    expect(claim?.jobId).toBe(submission.job.id);

    const running = await getPool().query(
      "SELECT status, attempt_count FROM automation_job_steps WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [submission.job.id],
    );
    expect(running.rows).toEqual([{ status: "RUNNING", attempt_count: 1 }]);

    await completeAutomationJob(worker!, submission.job.id, claim!.leaseToken, {
      outcome: "SUCCEEDED",
      summary: "Mailbox enabled.",
    });
    const completed = await getPool().query(
      "SELECT status, attempt_count, outcome FROM automation_job_steps WHERE job_id = $1 AND step_key = 'exchange-mailbox'",
      [submission.job.id],
    );
    expect(completed.rows).toEqual([
      { status: "COMPLETED", attempt_count: 1, outcome: { summary: "Mailbox enabled." } },
    ]);
  });

  it("directly routes and completes an Admin-authorized AD account job with its step recorded", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "AD_ACCOUNT_CREATE",
      parameters: {
        givenName: "Taylor",
        surname: "Example",
        displayName: "Taylor Example",
        samAccountName: "examplet",
        userPrincipalName: "taylor@example.test",
        email: "texample@example.test",
        department: "IT",
        title: "Technician",
      },
    });
    const submission = await submitAutomationJob(requester, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");
    const worker = await authenticateAutomationWorker(adToken);
    const claim = await claimNextAutomationJob(worker!);
    expect(claim).toMatchObject({ jobId: submission.job.id, jobType: "AD_ACCOUNT_CREATE" });
    await expect(
      completeAutomationJob(worker!, submission.job.id, claim!.leaseToken, {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: No real directory account was created.",
      }),
    ).resolves.toMatchObject({ kind: "completed", status: "COMPLETED" });
    await expect(getAutomationJobStatus(requester, submission.job.id)).resolves.toMatchObject({
      status: "COMPLETED",
      executionMode: "SIMULATION_ONLY",
    });
    await expect(
      getPool().query("SELECT status, outcome FROM automation_job_steps WHERE job_id = $1", [submission.job.id]),
    ).resolves.toMatchObject({
      rows: [{ status: "COMPLETED", outcome: { summary: expect.stringContaining("SIMULATION ONLY") } }],
    });
  });

  it("routes a simulated ID Flow cardholder job only to its authorized worker", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "IDFLOW_CARDHOLDER_CREATE",
      parameters: { staffName: "Taylor Example", department: "IT", title: "Technician" },
    });
    const submission = await submitAutomationJob(requester, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    const exchangeWorker = await authenticateAutomationWorker(exchangeToken);
    const idflowWorker = await authenticateAutomationWorker(idflowToken);
    await expect(claimNextAutomationJob(exchangeWorker!, ["IDFLOW_CARDHOLDER_CREATE"])).resolves.toBeNull();
    const claim = await claimNextAutomationJob(idflowWorker!, ["IDFLOW_CARDHOLDER_CREATE"]);
    expect(claim).toMatchObject({ jobId: submission.job.id, jobType: "IDFLOW_CARDHOLDER_CREATE" });
    await completeAutomationJob(idflowWorker!, submission.job.id, claim!.leaseToken, {
      outcome: "SUCCEEDED",
      summary: "SIMULATION ONLY: No real ID Flow cardholder was written.",
    });

    const step = await getPool().query("SELECT status, outcome FROM automation_job_steps WHERE job_id = $1", [
      submission.job.id,
    ]);
    expect(step.rows).toEqual([
      { status: "COMPLETED", outcome: { summary: "SIMULATION ONLY: No real ID Flow cardholder was written." } },
    ]);
  });

  it("routes a simulated badge print by cardholder ID without granting another capability", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "IDFLOW_BADGE_PRINT",
      parameters: { cardholderId: 42 },
    });
    const submission = await submitAutomationJob(requester, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    const worker = await authenticateAutomationWorker(idflowToken);
    await expect(claimNextAutomationJob(worker!, ["AD_ACCOUNT_CREATE"])).resolves.toBeNull();
    const claim = await claimNextAutomationJob(worker!, ["IDFLOW_BADGE_PRINT"]);
    expect(claim).toMatchObject({
      jobId: submission.job.id,
      jobType: "IDFLOW_BADGE_PRINT",
      payload: { cardholderId: 42 },
    });
    await completeAutomationJob(worker!, submission.job.id, claim!.leaseToken, {
      outcome: "SUCCEEDED",
      summary: "SIMULATION ONLY: No real badge was sent to a printer.",
    });

    const step = await getPool().query("SELECT status, outcome FROM automation_job_steps WHERE job_id = $1", [
      submission.job.id,
    ]);
    expect(step.rows).toEqual([
      { status: "COMPLETED", outcome: { summary: "SIMULATION ONLY: No real badge was sent to a printer." } },
    ]);
  });

  it("claims an onboarding plan in order while requiring every selected capability", async () => {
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
    const submission = await submitAutomationJob(requester, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    const worker = await authenticateAutomationWorker(onboardingToken);
    const partialWorker = {
      ...worker!,
      capabilities: worker!.capabilities.filter((capability) => capability !== "IDFLOW_BADGE_PRINT"),
    };
    await expect(claimNextAutomationJob(partialWorker, partialWorker.capabilities)).resolves.toBeNull();
    const claim = await claimNextAutomationJob(worker!, worker!.capabilities);

    expect(claim).toMatchObject({
      jobId: submission.job.id,
      jobType: "EMPLOYEE_ONBOARDING",
      approvalRequired: false,
      approverId: null,
      steps: [
        { stepKey: "ad-account", status: "RUNNING", attemptCount: 1 },
        { stepKey: "exchange-mailbox", status: "PENDING", attemptCount: 0 },
        { stepKey: "idflow-cardholder", status: "PENDING", attemptCount: 0 },
        { stepKey: "idflow-badge-print", status: "PENDING", attemptCount: 0 },
      ],
    });

    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "exchange-mailbox", {
        outcome: "SUCCEEDED",
        summary: "Mailbox step completed.",
      }),
    ).resolves.toEqual({ kind: "conflict" });

    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "ad-account", {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: No real directory account was created.",
      }),
    ).resolves.toEqual({ kind: "completed", nextStepKey: "exchange-mailbox" });
    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "exchange-mailbox", {
        outcome: "SUCCEEDED",
        summary: "Mailbox step completed.",
      }),
    ).resolves.toEqual({ kind: "completed", nextStepKey: "idflow-cardholder" });
    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "idflow-cardholder", {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: No real ID Flow cardholder was written.",
        cardholderId: 42,
      }),
    ).resolves.toEqual({ kind: "completed", nextStepKey: "idflow-badge-print" });
    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "idflow-badge-print", {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: No real badge was sent to a printer.",
      }),
    ).resolves.toEqual({ kind: "completed", nextStepKey: null });
    await expect(
      completeAutomationJob(worker!, submission.job.id, claim!.leaseToken, {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: Onboarding simulated.",
      }),
    ).resolves.toMatchObject({ kind: "completed", status: "COMPLETED" });
    const completedSteps = await getPool().query(
      "SELECT step_key, status, outcome FROM automation_job_steps WHERE job_id = $1 ORDER BY CASE step_key WHEN 'ad-account' THEN 1 WHEN 'exchange-mailbox' THEN 2 WHEN 'idflow-cardholder' THEN 3 ELSE 4 END",
      [submission.job.id],
    );
    expect(completedSteps.rows.map((step) => [step.step_key, step.status])).toEqual([
      ["ad-account", "COMPLETED"],
      ["exchange-mailbox", "COMPLETED"],
      ["idflow-cardholder", "COMPLETED"],
      ["idflow-badge-print", "COMPLETED"],
    ]);
    expect(completedSteps.rows[2].outcome.cardholderId).toBe(42);
    await expect(getAutomationJobStatus(requester, submission.job.id)).resolves.toMatchObject({
      status: "COMPLETED",
      executionMode: "SIMULATION_ONLY",
    });
  });

  it("runs only ID Flow onboarding components for a Technician", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "Synthetic",
          surname: "TechnicianTest",
          displayName: "Synthetic TechnicianTest",
          samAccountName: "synthetic-tech",
          userPrincipalName: "synthetic-tech@example.test",
          email: "synthetic-tech@example.test",
          department: "QA Simulation",
          title: "Technician",
        },
        createAdAccount: false,
        createMailbox: false,
        createCardholder: true,
        printBadge: true,
      },
    });
    const submission = await submitAutomationJob(technician, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new direct-execution job.");
    expect(submission.job.status).toBe("QUEUED");

    const worker = await authenticateAutomationWorker(onboardingToken);
    const withoutBadge = {
      ...worker!,
      capabilities: worker!.capabilities.filter((capability) => capability !== "IDFLOW_BADGE_PRINT"),
    };
    await expect(claimNextAutomationJob(withoutBadge, withoutBadge.capabilities)).resolves.toBeNull();
    const claim = await claimNextAutomationJob(worker!, worker!.capabilities);
    expect(claim).toMatchObject({
      jobId: submission.job.id,
      approvalRequired: false,
      approverId: null,
      steps: [
        { stepKey: "idflow-cardholder", status: "RUNNING" },
        { stepKey: "idflow-badge-print", status: "PENDING" },
      ],
    });

    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "idflow-cardholder", {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: Synthetic cardholder operation.",
        cardholderId: 7,
      }),
    ).resolves.toEqual({ kind: "completed", nextStepKey: "idflow-badge-print" });
    await expect(
      completeAutomationJobStep(worker!, submission.job.id, claim!.leaseToken, "idflow-badge-print", {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: Synthetic badge print.",
      }),
    ).resolves.toEqual({ kind: "completed", nextStepKey: null });
    await expect(
      completeAutomationJob(worker!, submission.job.id, claim!.leaseToken, {
        outcome: "SUCCEEDED",
        summary: "SIMULATION ONLY: Technician onboarding plan completed.",
      }),
    ).resolves.toMatchObject({ kind: "completed", status: "COMPLETED" });
  });

  it("retries an onboarding failure from the failed step without rerunning completed steps", async () => {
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
    const submission = await submitAutomationJob(requester, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");
    const worker = await authenticateAutomationWorker(onboardingToken);
    const first = await claimNextAutomationJob(worker!, worker!.capabilities);
    expect(first?.jobId).toBe(submission.job.id);

    await completeAutomationJobStep(worker!, submission.job.id, first!.leaseToken, "ad-account", {
      outcome: "SUCCEEDED",
      summary: "SIMULATION ONLY: No real directory account was created.",
    });
    await completeAutomationJobStep(worker!, submission.job.id, first!.leaseToken, "exchange-mailbox", {
      outcome: "FAILED",
      errorCode: "TEMPORARY",
      summary: "Synthetic Exchange failure.",
    });
    await completeAutomationJob(worker!, submission.job.id, first!.leaseToken, {
      outcome: "FAILED",
      errorCode: "TEMPORARY",
      summary: "Onboarding will retry the failed step.",
    });

    await getPool().query("UPDATE automation_jobs SET available_at = now() WHERE id = $1", [submission.job.id]);
    const second = await claimNextAutomationJob(worker!, worker!.capabilities);
    expect(second?.jobId).toBe(submission.job.id);
    expect(second?.steps).toMatchObject([
      { stepKey: "ad-account", status: "COMPLETED", attemptCount: 1 },
      { stepKey: "exchange-mailbox", status: "RUNNING", attemptCount: 2 },
    ]);
  });

  it("renews only an active job lease held by the authenticated worker", async () => {
    const jobId = await submitMailboxJob();
    const worker = await authenticateAutomationWorker(exchangeToken);
    const claim = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
    expect(claim?.jobId).toBe(jobId);

    const renewed = await renewAutomationJobLease(worker!, jobId, claim!.leaseToken);
    expect(renewed.kind).toBe("renewed");
    if (renewed.kind !== "renewed") throw new Error("Expected a renewed lease.");
    expect(Date.parse(renewed.leaseExpiresAt)).toBeGreaterThan(Date.now());
    expect(renewed.leaseDurationSeconds).toBe(300);

    await expect(renewAutomationJobLease(worker!, jobId, randomUUID())).resolves.toEqual({ kind: "conflict" });
    await getPool().query("UPDATE automation_workers SET active = false WHERE worker_id = $1", [worker!.workerId]);
    await expect(renewAutomationJobLease(worker!, jobId, claim!.leaseToken)).resolves.toEqual({ kind: "conflict" });
    await getPool().query("UPDATE automation_workers SET active = true WHERE worker_id = $1", [worker!.workerId]);
    await getPool().query("UPDATE automation_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [
      jobId,
    ]);
    await expect(renewAutomationJobLease(worker!, jobId, claim!.leaseToken)).resolves.toEqual({ kind: "conflict" });
  });

  it("does not renew a lease that expires while waiting for the job row lock", async () => {
    const jobId = await submitMailboxJob();
    const worker = await authenticateAutomationWorker(exchangeToken);
    const claim = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
    expect(claim?.jobId).toBe(jobId);

    const blocker = await getPool().connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "UPDATE automation_jobs SET lease_expires_at = now() + interval '250 milliseconds' WHERE id = $1",
        [jobId],
      );
      const renewal = renewAutomationJobLease(worker!, jobId, claim!.leaseToken);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await blocker.query("COMMIT");

      await expect(renewal).resolves.toEqual({ kind: "conflict" });
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });

  it("does not complete a lease that expires while waiting for the job row lock", async () => {
    const jobId = await submitMailboxJob();
    const worker = await authenticateAutomationWorker(exchangeToken);
    const claim = await claimNextAutomationJob(worker!, ["EXCHANGE_MAILBOX_ENABLE"]);
    expect(claim?.jobId).toBe(jobId);

    const blocker = await getPool().connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "UPDATE automation_jobs SET lease_expires_at = now() + interval '250 milliseconds' WHERE id = $1",
        [jobId],
      );
      const completion = completeAutomationJob(worker!, jobId, claim!.leaseToken, { outcome: "SUCCEEDED" });
      await new Promise((resolve) => setTimeout(resolve, 400));
      await blocker.query("COMMIT");

      await expect(completion).resolves.toEqual({ kind: "conflict" });
      await expect(getAutomationJobStatus(approver, jobId)).resolves.toMatchObject({ status: "RUNNING" });
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });
});
