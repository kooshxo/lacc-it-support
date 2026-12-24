import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({ auth: vi.fn(), google: vi.fn(), entra: vi.fn(), repository: vi.fn() }));
vi.mock("@/auth", () => ({ auth: boundary.auth }));
vi.mock("@/lib/application-users", () => ({
  getApplicationUserByGoogleSubject: boundary.google,
  getApplicationUserByEntraIdentity: boundary.entra,
}));
vi.mock("@/lib/excel", () => ({ getRepository: () => ({ getEmployeeByEmail: boundary.repository }) }));
import { getOptionalEmployee, requireAdmin } from "@/lib/authz";

const administrator = {
  applicationUserId: "00000000-0000-4000-8000-000000000003",
  employeeUid: "local-admin",
  email: "admin@example.invalid",
  displayName: "Local Admin",
  departmentUid: "IT",
  locationUid: "",
  role: "SUPER_ADMIN",
  active: true,
};

describe("merged portal identity boundary", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_BYPASS", "false");
    vi.stubEnv("AUTH_PROVIDER", "google");
    vi.stubEnv("DATA_BACKEND", "sql");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("LOCAL_FIXTURE_ROLE", "");
    boundary.auth.mockResolvedValue(null);
    boundary.repository.mockResolvedValue(null);
    boundary.google.mockResolvedValue(null);
    boundary.entra.mockResolvedValue(null);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("resolves a Google session by stable subject even with SQL ticketing", async () => {
    boundary.auth.mockResolvedValue({
      user: { authProvider: "google", googleSubject: "subject", email: "changed@example.invalid" },
    });
    boundary.google.mockImplementation((subject) => (subject === "subject" ? administrator : null));
    expect(await getOptionalEmployee()).toEqual(administrator);
  });

  it("does not grant application access from a matching email without a stable identity", async () => {
    boundary.auth.mockResolvedValue({ user: { authProvider: "google", email: administrator.email } });
    boundary.repository.mockResolvedValue(administrator);
    expect(await getOptionalEmployee()).toBeNull();
  });

  it("rejects a session from a disabled identity provider", async () => {
    vi.stubEnv("AUTH_PROVIDER", "microsoft-entra-id");
    boundary.auth.mockResolvedValue({ user: { authProvider: "google", googleSubject: "subject" } });
    boundary.google.mockResolvedValue(administrator);
    expect(await getOptionalEmployee()).toBeNull();
  });

  it("keeps shared IT login limited to its legacy ticketing identity", async () => {
    boundary.auth.mockResolvedValue({ user: { id: "shared-it", email: "it-staff@shared.invalid" } });
    const employee = await getOptionalEmployee();
    expect(employee?.role).toBe("IT_AGENT");
    expect(employee?.applicationUserId).toBeUndefined();
  });

  it.each(["TECHNICIAN", "ADMIN", "SUPER_ADMIN"])("supports a fixed local fixture role %s", async (role) => {
    vi.stubEnv("AUTH_BYPASS", "true");
    vi.stubEnv("DATA_BACKEND", "fixture");
    vi.stubEnv("LOCAL_FIXTURE_ROLE", role);
    boundary.google.mockImplementation((subject) =>
      subject === `local-fixture-${role.toLowerCase()}` ? { ...administrator, role } : null,
    );
    expect((await getOptionalEmployee())?.role).toBe(role);
  });

  it.each(["preview", "production"])("refuses local fixture authentication in hosted %s", async (environment) => {
    vi.stubEnv("AUTH_BYPASS", "true");
    vi.stubEnv("DATA_BACKEND", "fixture");
    vi.stubEnv("LOCAL_FIXTURE_ROLE", "SUPER_ADMIN");
    vi.stubEnv("VERCEL_ENV", environment);
    boundary.google.mockResolvedValue(administrator);
    expect(await getOptionalEmployee()).toBeNull();
  });

  it("allows a stable Super Admin to open the existing admin health page", async () => {
    boundary.auth.mockResolvedValue({ user: { authProvider: "google", googleSubject: "subject" } });
    boundary.google.mockResolvedValue(administrator);
    expect(await requireAdmin()).toEqual(administrator);
  });
});
