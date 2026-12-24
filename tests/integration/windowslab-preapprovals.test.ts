import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activateWindowsLabPreapproval,
  decideWindowsLabPreapproval,
  requestWindowsLabPreapproval,
} from "@/lib/windowslab-preapprovals";
import type { Employee } from "@/lib/domain/models";
import { getPool } from "@/lib/postgres";

const tenantId = randomUUID();
const requesterId = randomUUID();
const dominicId = randomUUID();
const alternateSuperAdminId = randomUUID();
const requester: Employee = {
  applicationUserId: requesterId,
  employeeUid: "windowslab-requester@example.test",
  email: "windowslab-requester@example.test",
  displayName: "Synthetic WindowsLab Requester",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};
const dominic: Employee = {
  ...requester,
  applicationUserId: dominicId,
  employeeUid: "DParrish@thelatincenter.org",
  email: "DParrish@thelatincenter.org",
  displayName: "Dominic Parrish",
  role: "SUPER_ADMIN",
};
const alternateSuperAdmin: Employee = {
  ...dominic,
  applicationUserId: alternateSuperAdminId,
  employeeUid: "alternate-super@example.test",
  email: "alternate-super@example.test",
  displayName: "Alternate Super Admin",
};

function setPreviewEnvironment(mode: "Simulation" | "WindowsLab") {
  // The target is supplied explicitly while this test uses an isolated local PostgreSQL container.
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("VERCEL_PROJECT_ID", "prj_2R3zXIkNq2U7uqxuuGLMNMt9IFxL");
  vi.stubEnv("VERCEL_GIT_COMMIT_REF", "feature/automation-integration");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "2103eea4a0e53965d2803e7254c97586e56e3f2b");
  vi.stubEnv("AUTOMATION_WINDOWS_LAB_DATABASE_TARGET", "ancient-hat-53275363/br-cold-violet-bb2w0uah/neondb");
  vi.stubEnv("AUTOMATION_EXECUTION_MODE", mode);
}

function targetEnvironment(mode: "Simulation" | "WindowsLab") {
  return {
    VERCEL_ENV: "preview",
    VERCEL_PROJECT_ID: "prj_2R3zXIkNq2U7uqxuuGLMNMt9IFxL",
    VERCEL_GIT_COMMIT_REF: "feature/automation-integration",
    VERCEL_GIT_COMMIT_SHA: "2103eea4a0e53965d2803e7254c97586e56e3f2b",
    AUTOMATION_WINDOWS_LAB_DATABASE_TARGET: "ancient-hat-53275363/br-cold-violet-bb2w0uah/neondb",
    AUTOMATION_EXECUTION_MODE: mode,
  };
}

async function seedUsers() {
  await getPool().query(
    "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, $5, 'ADMIN'), ($6, $2, $7, $8, $9, 'SUPER_ADMIN'), ($10, $2, $11, $12, $13, 'SUPER_ADMIN')",
    [
      requesterId,
      tenantId,
      randomUUID(),
      requester.email,
      requester.displayName,
      dominicId,
      randomUUID(),
      dominic.email,
      dominic.displayName,
      alternateSuperAdminId,
      randomUUID(),
      alternateSuperAdmin.email,
      alternateSuperAdmin.displayName,
    ],
  );
}

describe("WindowsLab one-use preapproval", () => {
  beforeAll(seedUsers);
  afterEach(() => vi.unstubAllEnvs());

  it("requires Dominic, binds the exact Preview payload and consumes approval once inside the window", async () => {
    setPreviewEnvironment("Simulation");
    const startsAt = new Date(Date.now() + 2_000).toISOString();
    const pending = await requestWindowsLabPreapproval(requester, startsAt, targetEnvironment("Simulation"));
    expect(pending.kind).toBe("created");
    if (pending.kind !== "created") return;
    expect(pending.preapproval).toMatchObject({
      status: "PENDING",
      requiredApproverId: dominicId,
      payload: {
        givenName: "Taylor",
        surname: "Example",
        displayName: "Taylor Example",
        samAccountName: "examplet",
        userPrincipalName: "taylor@thelatincenter.org",
        email: "texample@example.test",
      },
      target: {
        projectId: "prj_2R3zXIkNq2U7uqxuuGLMNMt9IFxL",
        gitRef: "feature/automation-integration",
        databaseTarget: "ancient-hat-53275363/br-cold-violet-bb2w0uah/neondb",
      },
      windowStartsAt: startsAt,
    });
    expect(pending.preapproval.windowEndsAt).toBe(new Date(new Date(startsAt).getTime() + 30 * 60_000).toISOString());

    await expect(
      decideWindowsLabPreapproval(
        alternateSuperAdmin,
        pending.preapproval.id,
        "APPROVED",
        undefined,
        targetEnvironment("Simulation"),
      ),
    ).resolves.toEqual({ kind: "conflict" });
    const approved = await decideWindowsLabPreapproval(
      dominic,
      pending.preapproval.id,
      "APPROVED",
      undefined,
      targetEnvironment("Simulation"),
    );
    expect(approved).toMatchObject({ kind: "decided", preapproval: { status: "APPROVED", approverId: dominicId } });

    await new Promise((resolve) => setTimeout(resolve, Math.max(0, new Date(startsAt).getTime() - Date.now() + 100)));
    setPreviewEnvironment("WindowsLab");
    const results = await Promise.all([
      activateWindowsLabPreapproval(requester, pending.preapproval.id, targetEnvironment("WindowsLab")),
      activateWindowsLabPreapproval(requester, pending.preapproval.id, targetEnvironment("WindowsLab")),
    ]);
    const created = results.find((result) => result.kind === "created");
    const replay = results.find((result) => result.kind === "replayed");
    expect(created?.kind).toBe("created");
    expect(replay?.kind).toBe("replayed");
    if (created?.kind !== "created") return;
    expect(replay?.kind === "replayed" ? replay.job.id : null).toBe(created.job.id);

    const [job, approval, preapproval, jobCount, events] = await Promise.all([
      getPool().query(
        "SELECT status, job_type, payload, execution_mode, approval_required, windowslab_preapproval_id, execution_expires_at FROM automation_jobs WHERE id = $1",
        [created.job.id],
      ),
      getPool().query("SELECT status, approver_id FROM automation_approvals WHERE job_id = $1", [created.job.id]),
      getPool().query("SELECT status, consumed_job_id FROM automation_windowslab_preapprovals WHERE id = $1", [
        pending.preapproval.id,
      ]),
      getPool().query("SELECT count(*)::int AS count FROM automation_jobs WHERE windowslab_preapproval_id = $1", [
        pending.preapproval.id,
      ]),
      getPool().query(
        "SELECT event_type FROM automation_audit_events WHERE details ->> 'preapprovalId' = $1 OR job_id = $2 ORDER BY id",
        [pending.preapproval.id, created.job.id],
      ),
    ]);
    expect(job.rows[0]).toMatchObject({
      status: "QUEUED",
      job_type: "AD_ACCOUNT_CREATE",
      payload: pending.preapproval.payload,
      execution_mode: "WindowsLab",
      approval_required: true,
      windowslab_preapproval_id: pending.preapproval.id,
      execution_expires_at: new Date(pending.preapproval.windowEndsAt),
    });
    expect(approval.rows).toEqual([{ status: "APPROVED", approver_id: dominicId }]);
    expect(preapproval.rows).toEqual([{ status: "CONSUMED", consumed_job_id: created.job.id }]);
    expect(jobCount.rows[0]?.count).toBe(1);
    expect(events.rows.map((row) => row.event_type)).toContain("WINDOWSLAB_PREAPPROVAL_APPROVED");
    expect(events.rows.map((row) => row.event_type)).toContain("WINDOWSLAB_PREAPPROVAL_CONSUMED");

    await getPool().query("UPDATE automation_jobs SET status = 'CANCELLED' WHERE id = $1", [created.job.id]);
    await getPool().query("UPDATE automation_job_steps SET status = 'CANCELLED' WHERE job_id = $1", [created.job.id]);
  });

  it("does not activate an approval against a different commit", async () => {
    setPreviewEnvironment("Simulation");
    const startsAt = new Date(Date.now() + 120_000).toISOString();
    const pending = await requestWindowsLabPreapproval(requester, startsAt, targetEnvironment("Simulation"));
    if (pending.kind !== "created") throw new Error("Expected a new preapproval.");
    await expect(
      decideWindowsLabPreapproval(
        dominic,
        pending.preapproval.id,
        "APPROVED",
        undefined,
        targetEnvironment("Simulation"),
      ),
    ).resolves.toMatchObject({
      kind: "decided",
    });
    setPreviewEnvironment("WindowsLab");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");

    await expect(
      activateWindowsLabPreapproval(requester, pending.preapproval.id, targetEnvironment("WindowsLab")),
    ).resolves.toEqual({
      kind: "conflict",
    });
    const result = await getPool().query("SELECT status FROM automation_windowslab_preapprovals WHERE id = $1", [
      pending.preapproval.id,
    ]);
    expect(result.rows).toEqual([{ status: "APPROVED" }]);
  });
});
