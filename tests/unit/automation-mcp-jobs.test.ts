import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/lib/domain/models";

vi.mock("@/lib/postgres", () => ({ getPool: vi.fn() }));

import { submitMcpOnboardingOperation } from "@/lib/automation-jobs";
import { getPool } from "@/lib/postgres";

const actor: Employee = {
  applicationUserId: "00000000-0000-4000-8000-000000000020",
  employeeUid: "requester@example.test",
  email: "requester@example.test",
  displayName: "Synthetic Requester",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};

describe("MCP automation jobs", () => {
  beforeEach(() => {
    process.env.AUTOMATION_EXECUTION_MODE = "Simulation";
  });

  it("creates an approval-pending operation from a source onboarding record", async () => {
    const onboarding = {
      first_name: "Synthetic",
      last_name: "Mcp",
      main_contact_email: "synthetic.mcp@example.test",
      automation_job_id: null,
    };
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.startsWith("SELECT first_name")) return { rows: [onboarding] };
        if (sql.startsWith("SELECT j.requester_id")) return { rows: [] };
        if (sql.startsWith("INSERT INTO automation_jobs"))
          return {
            rows: [
              {
                id: "00000000-0000-4000-8000-000000000021",
                job_type: "AD_ACCOUNT_CREATE",
                status: "PENDING_APPROVAL",
                payload_sha256: "a".repeat(64),
                execution_mode: "Simulation",
                attempt_count: 0,
                created_at: new Date("2026-12-19T12:00:00.000Z"),
              },
            ],
          };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [onboarding] }),
      connect: vi.fn().mockResolvedValue(client),
    };
    vi.mocked(getPool).mockReturnValue(pool as unknown as ReturnType<typeof getPool>);

    const result = await submitMcpOnboardingOperation(actor, {
      onboardingRequestId: "00000000-0000-4000-8000-000000000022",
      operation: "AD_ACCOUNT_CREATE",
      samAccountName: "synthetic-mcp",
      department: "Testing",
      title: "Synthetic",
    });

    expect(result).toMatchObject({
      kind: "created",
      job: { status: "PENDING_APPROVAL", executionMode: "SIMULATION_ONLY" },
    });
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO automation_approvals"),
      expect.any(Array),
    );
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO automation_audit_events"),
      expect.arrayContaining([
        expect.any(String),
        actor.applicationUserId,
        expect.objectContaining({
          approvalRequired: true,
          submissionChannel: "MCP_TUNNEL",
          sourceOnboardingRequestId: "00000000-0000-4000-8000-000000000022",
        }),
      ]),
    );
    expect(client.release).toHaveBeenCalledOnce();
  });
});
