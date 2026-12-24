import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/lib/domain/models";

const { employee, healthCheck } = vi.hoisted(() => ({ employee: vi.fn(), healthCheck: vi.fn() }));
vi.mock("@/lib/authz", () => ({ getOptionalEmployee: employee }));
vi.mock("@/lib/excel", () => ({ getRepository: () => ({ healthCheck }) }));
import { GET } from "@/app/api/health/route";

const actor: Employee = {
  employeeUid: "health-test",
  email: "health@example.invalid",
  displayName: "Health Test",
  departmentUid: "IT",
  locationUid: "",
  role: "ADMIN",
  active: true,
};

describe("health API authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    healthCheck.mockResolvedValue({ readable: true, writable: true });
  });
  it.each(["ADMIN", "SUPER_ADMIN"] as const)("allows %s to inspect repository health", async (role) => {
    employee.mockResolvedValue({ ...actor, role });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ readable: true, writable: true });
  });
  it.each(["TECHNICIAN", "IT_AGENT", null] as const)("denies repository health to %s", async (role) => {
    employee.mockResolvedValue(role ? { ...actor, role } : null);
    expect((await GET()).status).toBe(403);
    expect(healthCheck).not.toHaveBeenCalled();
  });
});
