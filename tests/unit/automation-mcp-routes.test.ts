import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/lib/domain/models";

vi.mock("@/lib/application-users", () => ({ getApplicationUserById: vi.fn() }));
vi.mock("@/lib/automation-jobs", () => ({
  getMcpAutomationJobStatus: vi.fn(),
  submitMcpOnboardingOperation: vi.fn(),
}));

import { GET as getJobStatus } from "@/app/api/automation/mcp/jobs/[jobId]/route";
import { POST as requestOperation } from "@/app/api/automation/mcp/jobs/route";
import { getApplicationUserById } from "@/lib/application-users";
import { getMcpAutomationJobStatus, submitMcpOnboardingOperation } from "@/lib/automation-jobs";

const token = "A".repeat(48);
const digest = createHash("sha256").update(token, "ascii").digest("hex");
const requester: Employee = {
  applicationUserId: "00000000-0000-4000-8000-000000000010",
  employeeUid: "requester@example.test",
  email: "requester@example.test",
  displayName: "Automation Requester",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};

const job = {
  id: "00000000-0000-4000-8000-000000000011",
  jobType: "AD_ACCOUNT_CREATE" as const,
  status: "PENDING_APPROVAL",
  attemptCount: 0,
  createdAt: "2026-12-19T12:00:00.000Z",
  executionMode: "SIMULATION_ONLY" as const,
  operationResults: [],
};

function authorizedHeaders() {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

describe("automation MCP API", () => {
  beforeEach(() => {
    process.env.VERCEL_ENV = "preview";
    process.env.AUTOMATION_MCP_ENABLED = "true";
    process.env.AUTOMATION_MCP_TOKEN_SHA256 = digest;
    process.env.AUTOMATION_MCP_REQUESTER_ID = requester.applicationUserId;
    process.env.AUTOMATION_MCP_TOKEN_EXPIRES_AT = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    vi.mocked(getApplicationUserById).mockResolvedValue(requester);
    vi.mocked(submitMcpOnboardingOperation).mockResolvedValue({ kind: "created", job });
    vi.mocked(getMcpAutomationJobStatus).mockResolvedValue({
      jobId: job.id,
      jobType: "AD_ACCOUNT_CREATE",
      status: "PENDING_APPROVAL",
      attemptCount: 0,
      createdAt: job.createdAt,
      executionMode: "SIMULATION_ONLY",
      operations: [],
    });
  });

  it("submits a typed operation for the configured active requester and returns no employee data", async () => {
    const input = {
      onboardingRequestId: "00000000-0000-4000-8000-000000000012",
      operation: "AD_ACCOUNT_CREATE",
      samAccountName: "qa-sim",
      department: "Testing",
      title: "Synthetic",
    };
    const response = await requestOperation(
      new Request("https://preview.example.test/api/automation/mcp/jobs", {
        method: "POST",
        headers: authorizedHeaders(),
        body: JSON.stringify(input),
      }),
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      jobId: job.id,
      jobType: "AD_ACCOUNT_CREATE",
      status: "PENDING_APPROVAL",
      attemptCount: 0,
      createdAt: job.createdAt,
      executionMode: "SIMULATION_ONLY",
    });
    expect(getApplicationUserById).toHaveBeenCalledWith(requester.applicationUserId);
    expect(submitMcpOnboardingOperation).toHaveBeenCalledWith(requester, input);
  });

  it("does not accept arbitrary command or requester identity fields", async () => {
    const response = await requestOperation(
      new Request("https://preview.example.test/api/automation/mcp/jobs", {
        method: "POST",
        headers: authorizedHeaders(),
        body: JSON.stringify({
          onboardingRequestId: "00000000-0000-4000-8000-000000000012",
          operation: "AD_ACCOUNT_CREATE",
          samAccountName: "qa-sim",
          department: "Testing",
          title: "Synthetic",
          command: "Get-ADUser *",
          requesterId: "00000000-0000-4000-8000-000000000099",
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(submitMcpOnboardingOperation).not.toHaveBeenCalled();
  });

  it("rejects ID Flow requests at the MCP boundary", async () => {
    const response = await requestOperation(
      new Request("https://preview.example.test/api/automation/mcp/jobs", {
        method: "POST",
        headers: authorizedHeaders(),
        body: JSON.stringify({
          onboardingRequestId: "00000000-0000-4000-8000-000000000012",
          operation: "IDFLOW_CARDHOLDER_CREATE",
          department: "Testing",
          title: "Synthetic",
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(submitMcpOnboardingOperation).not.toHaveBeenCalled();
  });

  it("rejects missing bearer authentication before resolving the requester", async () => {
    const response = await requestOperation(
      new Request("https://preview.example.test/api/automation/mcp/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          onboardingRequestId: "00000000-0000-4000-8000-000000000012",
          operation: "AD_ACCOUNT_CREATE",
          samAccountName: "qa-sim",
          department: "Testing",
          title: "Synthetic",
        }),
      }),
    );

    expect(response.status).toBe(401);
    expect(getApplicationUserById).not.toHaveBeenCalled();
  });

  it("fails closed outside the Preview deployment environment", async () => {
    process.env.VERCEL_ENV = "production";
    const response = await requestOperation(
      new Request("https://lacc-it-support.vercel.app/api/automation/mcp/jobs", {
        method: "POST",
        headers: authorizedHeaders(),
        body: JSON.stringify({
          onboardingRequestId: "00000000-0000-4000-8000-000000000012",
          operation: "AD_ACCOUNT_CREATE",
          samAccountName: "qa-sim",
          department: "Testing",
          title: "Synthetic",
        }),
      }),
    );

    expect(response.status).toBe(503);
    expect(getApplicationUserById).not.toHaveBeenCalled();
    expect(submitMcpOnboardingOperation).not.toHaveBeenCalled();
  });

  it("returns only the authenticated requester's sanitized job status", async () => {
    const response = await getJobStatus(
      new Request(`https://preview.example.test/api/automation/mcp/jobs/${job.id}`, {
        headers: authorizedHeaders(),
      }),
      { params: Promise.resolve({ jobId: job.id }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ jobId: job.id, status: "PENDING_APPROVAL" });
    expect(getMcpAutomationJobStatus).toHaveBeenCalledWith(requester, job.id);
  });
});
