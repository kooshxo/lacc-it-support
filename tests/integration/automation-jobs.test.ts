import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  decideAutomationJob,
  getAutomationJobStatus,
  listPendingAutomationJobs,
  submitAutomationJob,
} from "@/lib/automation-jobs";
import { automationJobRequestSchema } from "@/lib/automation-payload";
import { hashAutomationJob } from "@/lib/automation-job-hash";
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

  it("creates an approval-bound job and replays an identical request", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "new.staff@example.test" },
    });
    const key = randomUUID();
    const first = await submitAutomationJob(admin, request, key);
    expect(first.kind).toBe("created");
    if (first.kind !== "created") return;
    expect(first.job.status).toBe("PENDING_APPROVAL");
    const replay = await submitAutomationJob(admin, request, key);
    expect(replay).toMatchObject({ kind: "replayed", job: { id: first.job.id, status: "PENDING_APPROVAL" } });
    const approval = await getPool().query(
      "SELECT status, job_type, requester_id, payload_sha256 FROM automation_approvals WHERE job_id = $1",
      [first.job.id],
    );
    expect(approval.rows[0]).toMatchObject({
      status: "PENDING",
      job_type: request.jobType,
      requester_id: adminId,
      payload_sha256: hashAutomationJob(request.jobType, request.parameters),
    });
    const audit = await getPool().query("SELECT event_type FROM automation_audit_events WHERE job_id = $1", [
      first.job.id,
    ]);
    expect(audit.rows.map((row) => row.event_type)).toEqual(["JOB_SUBMITTED"]);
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
    await expect(getAutomationJobStatus(admin, jobId)).resolves.toMatchObject({ status: "PENDING_APPROVAL" });
    await expect(getAutomationJobStatus(technician, jobId)).resolves.toBeNull();
    await expect(getAutomationJobStatus(superAdmin, jobId)).resolves.toMatchObject({ id: jobId });
  });

  it("requires a non-requesting Super Admin to decide and audits the queued outcome", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "approval@example.test" },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    await expect(decideAutomationJob(technician, submission.job.id, "APPROVED")).resolves.toEqual({
      kind: "forbidden",
    });
    await expect(decideAutomationJob(admin, submission.job.id, "APPROVED")).resolves.toEqual({
      kind: "forbidden",
    });
    await expect(decideAutomationJob(superAdmin, submission.job.id, "APPROVED", "Reviewed")).resolves.toMatchObject({
      kind: "decided",
      job: { id: submission.job.id, status: "QUEUED" },
    });

    const events = await getPool().query(
      "SELECT event_type, actor_id FROM automation_audit_events WHERE job_id = $1 ORDER BY id",
      [submission.job.id],
    );
    expect(events.rows.map((row) => row.event_type)).toEqual(["JOB_SUBMITTED", "JOB_APPROVED", "JOB_QUEUED"]);
    expect(events.rows[1].actor_id).toBe(superAdminId);
    await getPool().query("UPDATE automation_jobs SET status = 'CANCELLED' WHERE id = $1", [submission.job.id]);
    await getPool().query(
      "UPDATE automation_job_steps SET status = 'CANCELLED' WHERE job_id = $1 AND status = 'PENDING'",
      [submission.job.id],
    );
  });

  it("approves an ID Flow job for a capability-authorized simulation worker", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "IDFLOW_CARDHOLDER_CREATE",
      parameters: { staffName: "Legacy Example", department: "IT", title: "Technician" },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    await expect(decideAutomationJob(superAdmin, submission.job.id, "APPROVED")).resolves.toMatchObject({
      kind: "decided",
      job: { id: submission.job.id, status: "QUEUED" },
    });
    const statuses = await getPool().query(
      "SELECT jobs.status AS job_status, approvals.status AS approval_status FROM automation_jobs jobs JOIN automation_approvals approvals ON approvals.job_id = jobs.id WHERE jobs.id = $1",
      [submission.job.id],
    );
    expect(statuses.rows).toEqual([{ job_status: "QUEUED", approval_status: "APPROVED" }]);
  });

  it("shows pending immutable parameters only to Super Admins", async () => {
    const request = automationJobRequestSchema.parse({
      jobType: "EXCHANGE_MAILBOX_ENABLE",
      parameters: { userPrincipalName: "review@example.test" },
    });
    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");

    await expect(listPendingAutomationJobs(admin)).resolves.toBeNull();
    await expect(listPendingAutomationJobs(superAdmin)).resolves.toContainEqual(
      expect.objectContaining({
        id: submission.job.id,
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

  it("omits onboarding operations that were not requested", async () => {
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
    await expect(decideAutomationJob(superAdmin, submission.job.id, "APPROVED")).resolves.toMatchObject({
      job: { executionMode: "SIMULATION_ONLY" },
    });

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

  it("pins WindowsLab execution at submission and never relabels existing simulation requests", async () => {
    vi.stubEnv("AUTOMATION_EXECUTION_MODE", "WindowsLab");
    try {
      const request = automationJobRequestSchema.parse({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { userPrincipalName: "lab@example.test" },
      });
      const submitted = await submitAutomationJob(admin, request, randomUUID());
      if (submitted.kind !== "created") throw new Error("Expected a new job.");
      expect(submitted.job.executionMode).toBe("WINDOWS_LAB");
      vi.stubEnv("AUTOMATION_EXECUTION_MODE", "Simulation");
      await expect(getAutomationJobStatus(admin, submitted.job.id)).resolves.toMatchObject({
        executionMode: "WINDOWS_LAB",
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
    const selfSubmitted = await submitAutomationJob(superAdmin, request, randomUUID());
    if (selfSubmitted.kind !== "created") throw new Error("Expected a new job.");
    await expect(decideAutomationJob(superAdmin, selfSubmitted.job.id, "REJECTED")).resolves.toEqual({
      kind: "forbidden",
    });

    const submission = await submitAutomationJob(admin, request, randomUUID());
    if (submission.kind !== "created") throw new Error("Expected a new job.");
    await expect(decideAutomationJob(superAdmin, submission.job.id, "REJECTED", "Not approved")).resolves.toMatchObject(
      {
        kind: "decided",
        job: { id: submission.job.id, status: "REJECTED" },
      },
    );
    await expect(decideAutomationJob(superAdmin, submission.job.id, "APPROVED")).resolves.toEqual({
      kind: "conflict",
    });
    await expect(decideAutomationJob(superAdmin, randomUUID(), "REJECTED")).resolves.toEqual({ kind: "not-found" });
  });
});
