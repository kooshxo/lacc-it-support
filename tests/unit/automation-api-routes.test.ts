import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/lib/domain/models";

vi.mock("@/lib/authz", () => ({ getOptionalEmployee: vi.fn() }));
vi.mock("@/lib/automation-audit", () => ({ listAutomationAuditEvents: vi.fn() }));
vi.mock("@/lib/automation-jobs", () => ({
  decideAutomationJob: vi.fn(),
  submitAutomationJob: vi.fn(),
}));
vi.mock("@/lib/automation-worker", () => ({
  authenticateAutomationWorker: vi.fn(),
  claimNextAutomationJob: vi.fn(),
  completeAutomationJobStep: vi.fn(),
  renewAutomationJobLease: vi.fn(),
}));

import { POST as claimJob } from "@/app/api/automation/worker/claim/route";
import { POST as submitJob } from "@/app/api/automation/jobs/route";
import { POST as decideJob } from "@/app/api/automation/jobs/[jobId]/decision/route";
import { POST as renewJobLease } from "@/app/api/automation/worker/jobs/[jobId]/renew/route";
import { POST as completeJobStep } from "@/app/api/automation/worker/jobs/[jobId]/steps/[stepKey]/complete/route";
import { GET as readAudit } from "@/app/api/automation/audit/route";
import { getOptionalEmployee } from "@/lib/authz";
import { listAutomationAuditEvents } from "@/lib/automation-audit";
import { decideAutomationJob, submitAutomationJob } from "@/lib/automation-jobs";
import {
  authenticateAutomationWorker,
  completeAutomationJobStep,
  renewAutomationJobLease,
} from "@/lib/automation-worker";

const admin: Employee = {
  applicationUserId: "00000000-0000-4000-8000-000000000001",
  employeeUid: "admin@example.test",
  email: "admin@example.test",
  displayName: "Admin",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};

describe("automation API request boundaries", () => {
  beforeEach(() => {
    vi.mocked(getOptionalEmployee).mockResolvedValue(admin);
    vi.mocked(submitAutomationJob).mockResolvedValue({
      kind: "created",
      job: {
        id: "00000000-0000-4000-8000-000000000002",
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        status: "QUEUED",
        attemptCount: 0,
        createdAt: new Date().toISOString(),
        executionMode: "SIMULATION_ONLY",
        operationResults: [],
      },
    });
    vi.mocked(decideAutomationJob).mockResolvedValue({
      kind: "decided",
      job: {
        id: "00000000-0000-4000-8000-000000000002",
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        status: "QUEUED",
        attemptCount: 0,
        createdAt: new Date().toISOString(),
        executionMode: "SIMULATION_ONLY",
        operationResults: [],
      },
    });
    vi.mocked(authenticateAutomationWorker).mockResolvedValue({
      workerId: "exchange-worker",
      capabilities: ["EXCHANGE_MAILBOX_ENABLE"],
    });
    vi.mocked(renewAutomationJobLease).mockResolvedValue({
      kind: "renewed",
      leaseExpiresAt: "2026-12-01T12:05:00.000Z",
      leaseDurationSeconds: 300,
    });
    vi.mocked(completeAutomationJobStep).mockResolvedValue({ kind: "completed", nextStepKey: "exchange-mailbox" });
  });

  it("rejects cross-origin job submissions", async () => {
    const response = await submitJob(
      new Request("https://app.example.test/api/automation/jobs", {
        method: "POST",
        headers: {
          Origin: "https://attacker.example.test",
          "Content-Type": "application/json",
          "Idempotency-Key": "test-key",
        },
        body: JSON.stringify({
          jobType: "EXCHANGE_MAILBOX_ENABLE",
          parameters: { userPrincipalName: "user@example.test" },
        }),
      }),
    );

    expect(response.status).toBe(403);
    expect(submitAutomationJob).not.toHaveBeenCalled();
  });

  it("prevents approval when no worker supports the operation", async () => {
    vi.mocked(decideAutomationJob).mockResolvedValueOnce({ kind: "unsupported" });
    const response = await decideJob(
      new Request("https://app.example.test/api/automation/jobs/00000000-0000-4000-8000-000000000002/decision", {
        method: "POST",
        headers: { Origin: "https://app.example.test", "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED" }),
      }),
      { params: Promise.resolve({ jobId: "00000000-0000-4000-8000-000000000002" }) },
    );

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: "This operation is not supported by a worker yet.",
    });
  });

  it("rejects cross-origin approval decisions", async () => {
    const response = await decideJob(
      new Request("https://app.example.test/api/automation/jobs/00000000-0000-4000-8000-000000000002/decision", {
        method: "POST",
        headers: { Origin: "https://attacker.example.test", "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED" }),
      }),
      { params: Promise.resolve({ jobId: "00000000-0000-4000-8000-000000000002" }) },
    );

    expect(response.status).toBe(403);
    expect(decideAutomationJob).not.toHaveBeenCalled();
  });

  it("records an onboarding step only through the authenticated worker lease", async () => {
    const jobId = "00000000-0000-4000-8000-000000000002";
    const leaseToken = "00000000-0000-4000-8000-000000000003";
    const response = await completeJobStep(
      new Request(`https://app.example.test/api/automation/worker/jobs/${jobId}/steps/ad-account/complete`, {
        method: "POST",
        headers: {
          Authorization: "Bearer synthetic-worker-token-value",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          leaseToken,
          outcome: "SUCCEEDED",
          summary: "SIMULATION ONLY: No real directory account was created.",
        }),
      }),
      { params: Promise.resolve({ jobId, stepKey: "ad-account" }) },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ nextStepKey: "exchange-mailbox" });
    expect(completeAutomationJobStep).toHaveBeenCalledWith(
      expect.objectContaining({ workerId: "exchange-worker" }),
      jobId,
      leaseToken,
      "ad-account",
      expect.objectContaining({ outcome: "SUCCEEDED" }),
    );
  });

  it("rejects a worker mode mismatch instead of reporting an empty healthy poll", async () => {
    vi.mocked(authenticateAutomationWorker).mockResolvedValueOnce({
      workerId: "lab-worker",
      capabilities: ["EXCHANGE_MAILBOX_ENABLE"],
      executionMode: "WindowsLab",
    });
    const response = await claimJob(
      new Request("https://app.example.test/api/automation/worker/claim", {
        method: "POST",
        headers: { Authorization: "Bearer synthetic-worker-token-value", "Content-Type": "application/json" },
        body: JSON.stringify({ capabilities: ["EXCHANGE_MAILBOX_ENABLE"], executionMode: "Simulation" }),
      }),
    );
    expect(response.status).toBe(409);
  });

  it("logs only the safe database error code when worker claims fail", async () => {
    const databaseError = Object.assign(new Error("password must not appear in logs"), { code: "28P01" });
    vi.mocked(authenticateAutomationWorker).mockRejectedValueOnce(databaseError);
    const logError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const response = await claimJob(
        new Request("https://app.example.test/api/automation/worker/claim", {
          method: "POST",
          headers: {
            Authorization: "Bearer synthetic-worker-token-value",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ capabilities: ["EMPLOYEE_ONBOARDING"] }),
        }),
      );

      expect(response.status).toBe(503);
      expect(logError).toHaveBeenCalledWith("Automation worker claim failed.", {
        errorName: "Error",
        errorCode: "28P01",
      });
      expect(JSON.stringify(logError.mock.calls)).not.toContain("password must not appear in logs");
    } finally {
      logError.mockRestore();
    }
  });

  it("rejects oversized submission bodies when Content-Length is absent", async () => {
    const request = new Request("https://app.example.test/api/automation/jobs", {
      method: "POST",
      headers: {
        Origin: "https://app.example.test",
        "Content-Type": "application/json",
        "Idempotency-Key": "test-key",
      },
      body: JSON.stringify({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { userPrincipalName: `${"a".repeat(40_000)}@example.test` },
      }),
    });
    expect(request.headers.get("Content-Length")).toBeNull();

    const response = await submitJob(request);

    expect(response.status).toBe(413);
    expect(submitAutomationJob).not.toHaveBeenCalled();
  });

  it("rejects audit cursors outside PostgreSQL's bigint range", async () => {
    const response = await readAudit(
      new Request("https://app.example.test/api/automation/audit?before=9999999999999999999"),
    );

    expect(response.status).toBe(400);
    expect(listAutomationAuditEvents).not.toHaveBeenCalled();
  });

  it("renews a lease using the authenticated worker and lease token", async () => {
    const jobId = "00000000-0000-4000-8000-000000000002";
    const leaseToken = "00000000-0000-4000-8000-000000000003";
    const response = await renewJobLease(
      new Request(`https://app.example.test/api/automation/worker/jobs/${jobId}/renew`, {
        method: "POST",
        headers: {
          Authorization: "Bearer synthetic-worker-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ leaseToken }),
      }),
      { params: Promise.resolve({ jobId }) },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      leaseExpiresAt: "2026-12-01T12:05:00.000Z",
      leaseDurationSeconds: 300,
    });
    expect(authenticateAutomationWorker).toHaveBeenCalledWith("synthetic-worker-token");
    expect(renewAutomationJobLease).toHaveBeenCalledWith(
      { workerId: "exchange-worker", capabilities: ["EXCHANGE_MAILBOX_ENABLE"] },
      jobId,
      leaseToken,
    );
  });
});
