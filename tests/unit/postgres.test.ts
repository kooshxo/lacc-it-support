import { afterEach, describe, expect, it, vi } from "vitest";

const poolFactory = vi.hoisted(() =>
  vi.fn(function () {
    return {};
  }),
);

vi.mock("@vercel/functions", () => ({ attachDatabasePool: vi.fn() }));
vi.mock("pg", () => ({ Pool: poolFactory }));

describe("automation database connection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.clearAllMocks();
    delete (globalThis as typeof globalThis & { laccPostgresPool?: unknown }).laccPostgresPool;
  });

  it("uses the isolated Neon integration URL only in Vercel Preview", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("LACCPREVIEW_DATABASE_URL", "postgresql://preview.example.test/database");
    vi.stubEnv("DATABASE_URL", "");

    const { getPool } = await import("@/lib/postgres");
    getPool();

    expect(poolFactory).toHaveBeenCalledWith({
      connectionString: "postgresql://preview.example.test/database",
      max: 5,
      connectionTimeoutMillis: 5000,
    });
  });

  it("does not use the preview URL in production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("LACCPREVIEW_DATABASE_URL", "postgresql://preview.example.test/database");
    vi.stubEnv("DATABASE_URL", "");

    const { getPool } = await import("@/lib/postgres");

    expect(() => getPool()).toThrow("The automation database is not configured.");
    expect(poolFactory).not.toHaveBeenCalled();
  });
});
