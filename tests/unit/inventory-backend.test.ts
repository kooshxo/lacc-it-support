import { afterEach, describe, expect, it, vi } from "vitest";
import { isInventorySqlEnabled } from "@/lib/inventory/config";

describe("inventory backend configuration", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("enables SQL inventory without changing the general data backend", () => {
    vi.stubEnv("DATA_BACKEND", "");
    vi.stubEnv("INVENTORY_BACKEND", "sql");

    expect(isInventorySqlEnabled()).toBe(true);
  });

  it("uses an explicit inventory backend before the legacy setting", () => {
    vi.stubEnv("DATA_BACKEND", "sql");
    vi.stubEnv("INVENTORY_BACKEND", "google");

    expect(isInventorySqlEnabled()).toBe(false);
  });

  it("keeps existing deployments on SQL inventory when no override is set", () => {
    vi.stubEnv("DATA_BACKEND", "sql");
    vi.stubEnv("INVENTORY_BACKEND", "");

    expect(isInventorySqlEnabled()).toBe(true);
  });
});
