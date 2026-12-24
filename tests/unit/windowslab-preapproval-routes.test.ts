import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/lib/domain/models";

vi.mock("@/lib/authz", () => ({ getOptionalEmployee: vi.fn() }));
vi.mock("@/lib/windowslab-preapprovals", () => ({
  activateWindowsLabPreapproval: vi.fn(),
  decideWindowsLabPreapproval: vi.fn(),
  getWindowsLabPreapprovalReadiness: vi.fn(() => ({
    mode: "Simulation",
    canRequest: true,
    canActivate: false,
    reason: null,
  })),
  listWindowsLabPreapprovals: vi.fn(),
  requestWindowsLabPreapproval: vi.fn(),
}));

import { POST as requestApproval, GET as listApprovals } from "@/app/api/automation/windowslab/preapprovals/route";
import { POST as decideApproval } from "@/app/api/automation/windowslab/preapprovals/[preapprovalId]/decision/route";
import { POST as activateApproval } from "@/app/api/automation/windowslab/preapprovals/[preapprovalId]/activate/route";
import { getOptionalEmployee } from "@/lib/authz";
import {
  activateWindowsLabPreapproval,
  decideWindowsLabPreapproval,
  getWindowsLabPreapprovalReadiness,
  listWindowsLabPreapprovals,
  requestWindowsLabPreapproval,
} from "@/lib/windowslab-preapprovals";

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

const superAdmin: Employee = {
  ...admin,
  applicationUserId: "00000000-0000-4000-8000-000000000002",
  role: "SUPER_ADMIN",
  displayName: "Dominic Parrish",
  email: "DParrish@thelatincenter.org",
};

const start = "2026-12-28T23:00:00.000Z";

describe("WindowsLab approval-first API", () => {
  beforeEach(() => {
    vi.mocked(getOptionalEmployee).mockResolvedValue(admin);
    vi.mocked(requestWindowsLabPreapproval).mockResolvedValue({ kind: "forbidden" });
    vi.mocked(decideWindowsLabPreapproval).mockResolvedValue({ kind: "forbidden" });
    vi.mocked(activateWindowsLabPreapproval).mockResolvedValue({ kind: "forbidden" });
    vi.mocked(listWindowsLabPreapprovals).mockResolvedValue([]);
    vi.mocked(getWindowsLabPreapprovalReadiness).mockReturnValue({
      mode: "Simulation",
      canRequest: true,
      canActivate: false,
      reason: null,
    });
  });

  it("requires same-origin JSON before creating a preapproval request", async () => {
    const response = await requestApproval(
      new Request("https://app.example.test/api/automation/windowslab/preapprovals", {
        method: "POST",
        headers: {
          Origin: "https://attacker.example.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ windowStartsAt: start }),
      }),
    );
    expect(response.status).toBe(403);
    expect(requestWindowsLabPreapproval).not.toHaveBeenCalled();
  });

  it("submits only the exact UTC maintenance start from an Admin request", async () => {
    vi.mocked(requestWindowsLabPreapproval).mockResolvedValueOnce({ kind: "forbidden" });
    const response = await requestApproval(
      new Request("https://app.example.test/api/automation/windowslab/preapprovals", {
        method: "POST",
        headers: { Origin: "https://app.example.test", "Content-Type": "application/json" },
        body: JSON.stringify({ windowStartsAt: start }),
      }),
    );
    expect(response.status).toBe(403);
    expect(requestWindowsLabPreapproval).toHaveBeenCalledWith(admin, start);
  });

  it("does not let an Admin approve Dominic's preapproval", async () => {
    const id = "00000000-0000-4000-8000-000000000003";
    const response = await decideApproval(
      new Request(`https://app.example.test/api/automation/windowslab/preapprovals/${id}/decision`, {
        method: "POST",
        headers: { Origin: "https://app.example.test", "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED" }),
      }),
      { params: Promise.resolve({ preapprovalId: id }) },
    );
    expect(response.status).toBe(403);
    expect(decideWindowsLabPreapproval).not.toHaveBeenCalled();
  });

  it("allows activation only for an authenticated Admin or Super Admin and passes no client payload", async () => {
    vi.mocked(getOptionalEmployee).mockResolvedValueOnce(superAdmin);
    const id = "00000000-0000-4000-8000-000000000003";
    const response = await activateApproval(
      new Request(`https://app.example.test/api/automation/windowslab/preapprovals/${id}/activate`, {
        method: "POST",
        headers: { Origin: "https://app.example.test", "Content-Type": "application/json" },
        body: "{}",
      }),
      { params: Promise.resolve({ preapprovalId: id }) },
    );
    expect(response.status).toBe(403);
    expect(activateWindowsLabPreapproval).toHaveBeenCalledWith(superAdmin, id);
  });

  it("lets an Admin view only their own preapproval records", async () => {
    const response = await listApprovals();
    expect(response.status).toBe(200);
    expect(listWindowsLabPreapprovals).toHaveBeenCalledWith(admin);
  });
});
