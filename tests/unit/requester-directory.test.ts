import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (callback: () => Promise<unknown>) => callback }));
const { readHistoricalRequesterRows } = vi.hoisted(() => ({ readHistoricalRequesterRows: vi.fn() }));
vi.mock("@/lib/google-sheets/client", () => ({ readHistoricalRequesterRows }));

import { listRecentRequesterDirectory } from "@/lib/google-sheets/requester-directory";
import type { Ticket } from "@/lib/domain/models";

const ticket: Ticket = {
  ticketUid: "ticket-1",
  ticketNumber: "LACC-1001",
  operationUid: "operation-1",
  requesterUid: "employee-1",
  requesterEmail: "preview.user@example.test",
  requesterName: "Preview User",
  subject: "Test request",
  description: "Synthetic Preview request",
  category: "OTHER",
  priority: "P3",
  status: "NEW",
  assigneeUid: "",
  departmentUid: "department-1",
  locationUid: "location-1",
  assetUid: "",
  impact: "ONE",
  workBlocked: false,
  workaroundAvailable: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  resolvedAt: "",
  version: 1,
};

describe("requester directory", () => {
  beforeEach(() => {
    readHistoricalRequesterRows.mockReset();
    readHistoricalRequesterRows.mockResolvedValue([]);
  });

  it("builds the SQL ticket directory without reading historical Google Sheets rows", async () => {
    const result = await listRecentRequesterDirectory([ticket], { includeHistorical: false });

    expect(result).toEqual([
      {
        email: "preview.user@example.test",
        names: ["Preview User"],
        phones: [],
        mostRecentRequest: ticket.createdAt,
        ticketCount: 1,
        openTicketCount: 1,
        identityConflict: false,
      },
    ]);
    expect(readHistoricalRequesterRows).not.toHaveBeenCalled();
  });

  it("continues to merge historical Google Sheets rows by default", async () => {
    readHistoricalRequesterRows.mockResolvedValue([
      ["Timestamp", "", "", "", "Email"],
      ["12/1/2026 10:00:00", "Historical User", "", "", "history@example.test"],
    ]);

    const result = await listRecentRequesterDirectory([]);

    expect(result.map(({ email, names }) => ({ email, names }))).toEqual([
      { email: "history@example.test", names: ["Historical User"] },
    ]);
    expect(readHistoricalRequesterRows).toHaveBeenCalledOnce();
  });
});
