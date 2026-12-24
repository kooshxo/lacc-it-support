import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/postgres";

const pool = getPool();
const tenantId = randomUUID();
const requesterId = randomUUID();
const approverId = randomUUID();
const adminApproverId = randomUUID();
const workerId = `integration-${randomUUID()}`;
const jobId = randomUUID();
const payloadHash = "a".repeat(64);

describe("automation PostgreSQL constraints", () => {
  beforeAll(async () => {
    await pool.query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, $6), ($7, $2, $8, $9, $10, $11), ($12, $2, $13, $14, $15, $16)",
      [
        requesterId,
        tenantId,
        randomUUID(),
        "requester@example.test",
        "Requester",
        "ADMIN",
        approverId,
        randomUUID(),
        "approver@example.test",
        "Approver",
        "SUPER_ADMIN",
        adminApproverId,
        randomUUID(),
        "admin-approver@example.test",
        "Admin Approver",
        "ADMIN",
      ],
    );
    await pool.query(
      "INSERT INTO automation_workers (worker_id, token_sha256, capabilities) VALUES ($1, $2, ARRAY['EXCHANGE_MAILBOX_ENABLE'])",
      [workerId, randomUUID().replaceAll("-", "").padEnd(64, "a")],
    );
    await pool.query(
      "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', 'PENDING_APPROVAL', $2, $3, $4, $5)",
      [jobId, requesterId, randomUUID(), { mailbox: "synthetic@example.test" }, payloadHash],
    );
    await pool.query(
      "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', $2, 'PENDING', $3)",
      [jobId, requesterId, payloadHash],
    );
  });

  it("rejects an approval for parameters that differ from the immutable job", async () => {
    await expect(
      pool.query(
        "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', $2, 'PENDING', $3)",
        [jobId, requesterId, "b".repeat(64)],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("Approval parameters must match") });
  });

  it("requires approvals to start pending so decisions cannot bypass audit events", async () => {
    const unapprovedJobId = randomUUID();
    await pool.query(
      "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', 'PENDING_APPROVAL', $2, $3, '{}'::jsonb, $4)",
      [unapprovedJobId, requesterId, randomUUID(), payloadHash],
    );
    await expect(
      pool.query(
        "INSERT INTO automation_approvals (job_id, job_type, requester_id, approver_id, status, payload_sha256, decided_at) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', $2, $3, 'APPROVED', $4, now())",
        [unapprovedJobId, requesterId, approverId, payloadHash],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("must be created pending") });
  });

  it("does not let a database status update bypass the approval decision", async () => {
    await expect(
      pool.query(
        "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256) VALUES ('EXCHANGE_MAILBOX_ENABLE', 'QUEUED', $1, $2, '{}'::jsonb, $3)",
        [requesterId, randomUUID(), payloadHash],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("must start pending approval") });
    await expect(
      pool.query("UPDATE automation_jobs SET status = 'APPROVED' WHERE id = $1", [jobId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("approved Super Admin decision") });
    await expect(
      pool.query("UPDATE automation_jobs SET status = 'QUEUED' WHERE id = $1", [jobId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("Invalid automation job status transition") });
  });

  it("authorizes direct execution per selected onboarding component in PostgreSQL", async () => {
    const technicianId = randomUUID();
    await pool.query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, 'Technician', 'TECHNICIAN')",
      [technicianId, tenantId, randomUUID(), `technician-${technicianId}@example.test`],
    );
    const cardholderJobId = randomUUID();
    await pool.query(
      "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256, approval_required) VALUES ($1, 'IDFLOW_CARDHOLDER_CREATE', 'QUEUED', $2, $3, '{}'::jsonb, $4, false)",
      [cardholderJobId, technicianId, randomUUID(), "f".repeat(64)],
    );

    await expect(
      pool.query(
        "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, approval_required) VALUES ('AD_ACCOUNT_CREATE', 'QUEUED', $1, $2, '{}'::jsonb, $3, false)",
        [technicianId, randomUUID(), "a".repeat(64)],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("authorized for every selected operation") });

    await expect(
      pool.query(
        "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, approval_required) VALUES ('EMPLOYEE_ONBOARDING', 'QUEUED', $1, $2, $3, $4, false)",
        [
          technicianId,
          randomUUID(),
          { createAdAccount: true, createMailbox: false, createCardholder: true, printBadge: true },
          "b".repeat(64),
        ],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("authorized for every selected operation") });

    await pool.query(
      "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, approval_required) VALUES ('EMPLOYEE_ONBOARDING', 'QUEUED', $1, $2, $3, $4, false)",
      [
        technicianId,
        randomUUID(),
        { createAdAccount: false, createMailbox: false, createCardholder: true, printBadge: true },
        "c".repeat(64),
      ],
    );
  });

  it("does not allow a pending approval requirement to be removed", async () => {
    await expect(
      pool.query("UPDATE automation_jobs SET approval_required = false, status = 'QUEUED' WHERE id = $1", [jobId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("immutable") });
  });

  it("rejects changes to immutable job fields and unauthorized approval", async () => {
    await expect(
      pool.query("UPDATE automation_jobs SET payload = $2 WHERE id = $1", [jobId, { mailbox: "changed@example.test" }]),
    ).rejects.toMatchObject({ message: expect.stringContaining("parameters are immutable") });
    await expect(
      pool.query("UPDATE automation_jobs SET job_type = 'AD_ACCOUNT_CREATE' WHERE id = $1", [jobId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("parameters are immutable") });
    await expect(
      pool.query("UPDATE automation_jobs SET requester_id = $2 WHERE id = $1", [jobId, approverId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("parameters are immutable") });
    await expect(
      pool.query(
        "UPDATE automation_approvals SET status = 'APPROVED', approver_id = requester_id, decided_at = now() WHERE job_id = $1",
        [jobId],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("cannot approve or reject their own job") });
    await expect(
      pool.query(
        "UPDATE automation_approvals SET status = 'APPROVED', approver_id = $2, decided_at = now() WHERE job_id = $1",
        [jobId, adminApproverId],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("active SUPER_ADMIN") });
  });

  it("keeps audit events append-only", async () => {
    const event = await pool.query(
      "INSERT INTO automation_audit_events (job_id, actor_id, event_type) VALUES ($1, $2, 'IntegrationTest') RETURNING id",
      [jobId, requesterId],
    );
    await expect(
      pool.query("UPDATE automation_audit_events SET event_type = 'Changed' WHERE id = $1", [event.rows[0].id]),
    ).rejects.toMatchObject({ message: expect.stringContaining("append-only") });
  });

  it("requires worker credentials to use a 64-character lowercase hexadecimal value", async () => {
    await expect(
      pool.query(
        "INSERT INTO automation_workers (worker_id, token_sha256, capabilities) VALUES ($1, 'plaintext-token', ARRAY['EXCHANGE_MAILBOX_ENABLE'])",
        [`invalid-${randomUUID()}`],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("allows only the AD capability for WindowsLab workers", async () => {
    await pool.query(
      "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, execution_mode) VALUES ($1, $2, ARRAY['AD_ACCOUNT_CREATE'], 'WindowsLab')",
      [`ad-${randomUUID()}`, randomUUID().replaceAll("-", "").padEnd(64, "a")],
    );
    await expect(
      pool.query(
        "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, execution_mode) VALUES ($1, $2, ARRAY['AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE'], 'WindowsLab')",
        [`exchange-${randomUUID()}`, randomUUID().replaceAll("-", "").padEnd(64, "b")],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      pool.query(
        "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, execution_mode) VALUES ($1, $2, ARRAY['IDFLOW_CARDHOLDER_CREATE'], 'WindowsLab')",
        [`idflow-${randomUUID()}`, randomUUID().replaceAll("-", "").padEnd(64, "c")],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("rejects every WindowsLab job without its approved one-use preapproval", async () => {
    await expect(
      pool.query(
        "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, execution_mode, approval_required) VALUES ('IDFLOW_CARDHOLDER_CREATE', 'QUEUED', $1, $2, $3, $4, 'WindowsLab', false)",
        [requesterId, randomUUID(), { staffName: "Synthetic", department: "Test", title: "Fixture" }, "f".repeat(64)],
      ),
    ).rejects.toThrow("WindowsLab job requires an exact approved preapproval");

    await expect(
      pool.query(
        "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, execution_mode, approval_required) VALUES ('IDFLOW_CARDHOLDER_CREATE', 'PENDING_APPROVAL', $1, $2, $3, $4, 'WindowsLab', true)",
        [requesterId, randomUUID(), { staffName: "Synthetic", department: "Test", title: "Fixture" }, "d".repeat(64)],
      ),
    ).rejects.toThrow("WindowsLab job requires an exact approved preapproval");

    await expect(
      pool.query(
        "INSERT INTO automation_jobs (job_type, status, requester_id, idempotency_key, payload, payload_sha256, execution_mode, approval_required) VALUES ('AD_ACCOUNT_CREATE', 'QUEUED', $1, $2, $3, $4, 'WindowsLab', false)",
        [requesterId, randomUUID(), { displayName: "Synthetic Fixture" }, "e".repeat(64)],
      ),
    ).rejects.toThrow("WindowsLab job requires an exact approved preapproval");
  });

  it("allows a non-self Super Admin decision to move a job into the queue", async () => {
    const approvedJobId = randomUUID();
    const approvedPayloadHash = "d".repeat(64);
    await pool.query(
      "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256) VALUES ($1, 'IDFLOW_CARDHOLDER_CREATE', 'PENDING_APPROVAL', $2, $3, '{}'::jsonb, $4)",
      [approvedJobId, requesterId, randomUUID(), approvedPayloadHash],
    );
    await pool.query(
      "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, 'IDFLOW_CARDHOLDER_CREATE', $2, 'PENDING', $3)",
      [approvedJobId, requesterId, approvedPayloadHash],
    );
    await pool.query(
      "UPDATE automation_approvals SET status = 'APPROVED', approver_id = $2, decided_at = now() WHERE job_id = $1",
      [approvedJobId, approverId],
    );
    await expect(
      pool.query("DELETE FROM automation_approvals WHERE job_id = $1", [approvedJobId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("cannot be deleted") });
    await pool.query("UPDATE automation_jobs SET status = 'APPROVED' WHERE id = $1", [approvedJobId]);
    await pool.query("UPDATE automation_jobs SET status = 'QUEUED' WHERE id = $1", [approvedJobId]);
    const result = await pool.query("SELECT status FROM automation_jobs WHERE id = $1", [approvedJobId]);
    expect(result.rows[0].status).toBe("QUEUED");
    const audit = await pool.query(
      "SELECT event_type FROM automation_audit_events WHERE job_id = $1 AND event_type = 'JOB_APPROVED'",
      [approvedJobId],
    );
    expect(audit.rowCount).toBe(1);
  });

  it("preserves a valid approval if its approver is later deactivated", async () => {
    const historicalApproverId = randomUUID();
    const historicalTenantId = randomUUID();
    const approvedJobId = randomUUID();
    const approvedPayloadHash = "e".repeat(64);
    await pool.query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, 'SUPER_ADMIN')",
      [
        historicalApproverId,
        historicalTenantId,
        randomUUID(),
        "historical-approver@example.test",
        "Historical Approver",
      ],
    );
    await pool.query(
      "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', 'PENDING_APPROVAL', $2, $3, '{}'::jsonb, $4)",
      [approvedJobId, requesterId, randomUUID(), approvedPayloadHash],
    );
    await pool.query(
      "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, 'EXCHANGE_MAILBOX_ENABLE', $2, 'PENDING', $3)",
      [approvedJobId, requesterId, approvedPayloadHash],
    );
    await pool.query(
      "UPDATE automation_approvals SET status = 'APPROVED', approver_id = $2, decided_at = now() WHERE job_id = $1",
      [approvedJobId, historicalApproverId],
    );
    await pool.query("UPDATE application_users SET role = 'TECHNICIAN', active = false WHERE id = $1", [
      historicalApproverId,
    ]);

    await pool.query("UPDATE automation_jobs SET status = 'APPROVED' WHERE id = $1", [approvedJobId]);
    await pool.query("UPDATE automation_jobs SET status = 'QUEUED' WHERE id = $1", [approvedJobId]);
    await pool.query(
      "UPDATE automation_jobs SET status = 'RUNNING', lease_worker_id = $2, lease_token = gen_random_uuid(), lease_expires_at = now() + interval '5 minutes' WHERE id = $1",
      [approvedJobId, workerId],
    );
    await pool.query(
      "UPDATE automation_jobs SET status = 'COMPLETED', lease_worker_id = NULL, lease_token = NULL, lease_expires_at = NULL WHERE id = $1",
      [approvedJobId],
    );
  });
});
