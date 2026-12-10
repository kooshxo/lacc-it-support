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
    vi.stubEnv(
      "LACCPREVIEW_DATABASE_URL",
      "postgresql://preview@ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech/neondb?application_name=preview&sslmode=prefer",
    );
    vi.stubEnv("DATABASE_URL", "");

    const { getPool } = await import("@/lib/postgres");
    getPool();

    expect(poolFactory).toHaveBeenCalledWith({
      connectionString:
        "postgresql://preview@ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech/neondb?application_name=preview&sslmode=verify-full",
      max: 5,
      connectionTimeoutMillis: 5000,
    });
  });

  it("does not require TLS for a permitted local development database", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("APP_DATABASE_URL", "postgresql://local@127.0.0.1:5432/lacc_test");

    const { getPool } = await import("@/lib/postgres");
    getPool();

    expect(poolFactory).toHaveBeenCalledWith(
      expect.objectContaining({ connectionString: process.env.APP_DATABASE_URL }),
    );
  });

  it("rejects a Production endpoint in Preview before opening a pool", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("DATABASE_URL", "postgresql://production.example.test/neondb");
    vi.stubEnv("LACCPREVIEW_DATABASE_URL", "");
    const { getPool } = await import("@/lib/postgres");
    expect(() => getPool()).toThrow(/approved Neon endpoint/);
    expect(poolFactory).not.toHaveBeenCalled();
  });

  it("prefers the restricted application database principal", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv(
      "APP_DATABASE_URL",
      "postgresql://runtime@ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech/neondb?sslmode=disable",
    );
    vi.stubEnv("DATABASE_URL", "postgresql://owner@production.example.test/neondb");
    const { getPool } = await import("@/lib/postgres");
    getPool();
    expect(poolFactory).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionString:
          "postgresql://runtime@ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech/neondb?sslmode=verify-full",
      }),
    );
  });

  it("does not use the preview URL in production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv(
      "LACCPREVIEW_DATABASE_URL",
      "postgresql://preview@ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech/neondb",
    );
    vi.stubEnv("DATABASE_URL", "");

    const { getPool } = await import("@/lib/postgres");

    expect(() => getPool()).toThrow("The automation database is not configured.");
    expect(poolFactory).not.toHaveBeenCalled();
  });
});
