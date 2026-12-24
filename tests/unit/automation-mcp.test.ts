import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isValidMcpServiceRequest, mcpOperationRequestSchema, sanitizeMcpAutomationStatus } from "@/lib/automation-mcp";

describe("automation MCP service boundary", () => {
  it("authenticates only an HTTPS bearer token matching the configured digest", () => {
    const token = "A".repeat(48);
    const digest = createHash("sha256").update(token, "ascii").digest("hex");
    const request = new Request("https://preview.example.test/api/automation/mcp/jobs", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(isValidMcpServiceRequest(request, digest)).toBe(true);
    expect(isValidMcpServiceRequest(request, undefined)).toBe(false);
    expect(
      isValidMcpServiceRequest(
        new Request("https://preview.example.test/api/automation/mcp/jobs", {
          headers: { Authorization: `Bearer ${"B".repeat(48)}` },
        }),
        digest,
      ),
    ).toBe(false);
  });

  it("rejects non-TLS and malformed service credentials", () => {
    const token = "A".repeat(48);
    const digest = createHash("sha256").update(token, "ascii").digest("hex");
    const http = new Request("http://preview.example.test/api/automation/mcp/jobs", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const malformed = new Request("https://preview.example.test/api/automation/mcp/jobs", {
      headers: { Authorization: `Bearer ${token} extra` },
    });

    expect(isValidMcpServiceRequest(http, digest)).toBe(false);
    expect(isValidMcpServiceRequest(malformed, digest)).toBe(false);
  });

  it("accepts only AD account operations", () => {
    const base = {
      onboardingRequestId: "00000000-0000-4000-8000-000000000001",
      samAccountName: "qa-sim",
      department: "Testing",
      title: "Synthetic",
    };

    expect(mcpOperationRequestSchema.safeParse({ ...base, operation: "AD_ACCOUNT_CREATE" }).success).toBe(true);
    expect(
      mcpOperationRequestSchema.safeParse({
        onboardingRequestId: base.onboardingRequestId,
        operation: "IDFLOW_CARDHOLDER_CREATE",
        department: base.department,
        title: base.title,
      }).success,
    ).toBe(false);
    expect(mcpOperationRequestSchema.safeParse({ ...base, operation: "IDFLOW_CARDHOLDER_CREATE" }).success).toBe(false);
    expect(mcpOperationRequestSchema.safeParse({ ...base, operation: "EXCHANGE_MAILBOX_ENABLE" }).success).toBe(false);
    expect(
      mcpOperationRequestSchema.safeParse({ ...base, operation: "AD_ACCOUNT_CREATE", command: "whoami" }).success,
    ).toBe(false);
  });

  it("returns only allowlisted status and error codes, never worker summaries", () => {
    const status = sanitizeMcpAutomationStatus({
      id: "00000000-0000-4000-8000-000000000002",
      jobType: "AD_ACCOUNT_CREATE",
      status: "FAILED",
      attemptCount: 1,
      createdAt: "2026-12-19T12:00:00.000Z",
      executionMode: "WINDOWS_LAB",
      operationResults: [
        {
          stepKey: "ad-account",
          status: "FAILED",
          attemptCount: 1,
          outcome: {
            outcome: "FAILED",
            errorCode: "DIRECTORY_RESPONSE_UNCONFIRMED",
            summary: "Private User <person@example.test> did not receive account password Secret!",
          },
          updatedAt: "2026-12-19T12:01:00.000Z",
        },
      ],
    });

    expect(status.operations).toEqual([
      {
        operation: "AD_ACCOUNT_CREATE",
        status: "FAILED",
        attemptCount: 1,
        result: "FAILED",
        failureCode: "DIRECTORY_RESPONSE_UNCONFIRMED",
        updatedAt: "2026-12-19T12:01:00.000Z",
      },
    ]);
    expect(JSON.stringify(status)).not.toContain("person@example.test");
    expect(JSON.stringify(status)).not.toContain("Secret!");
  });

  it("does not expose ID Flow status through the MCP boundary", () => {
    const status = sanitizeMcpAutomationStatus({
      id: "00000000-0000-4000-8000-000000000003",
      jobType: "IDFLOW_CARDHOLDER_CREATE",
      status: "COMPLETED",
      attemptCount: 1,
      createdAt: "2026-12-19T12:00:00.000Z",
      executionMode: "SIMULATION_ONLY",
      operationResults: [
        {
          stepKey: "idflow-cardholder",
          status: "COMPLETED",
          attemptCount: 1,
          outcome: { outcome: "SUCCEEDED", summary: "Synthetic ID Flow row created." },
          updatedAt: "2026-12-19T12:01:00.000Z",
        },
      ],
    });

    expect(status.jobType).toBe("UNKNOWN");
    expect(status.operations).toEqual([]);
  });
});
