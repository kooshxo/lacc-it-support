import { describe, expect, it } from "vitest";
import { submittedWithinLast14Days } from "@/lib/domain/ticket-date";

describe("rolling ticket window", () => {
  const now = Date.parse("2026-12-08T12:00:00.000Z");

  it("includes tickets submitted within the last 14 days", () => {
    expect(submittedWithinLast14Days("2026-12-01T12:00:00.000Z", now)).toBe(true);
  });

  it("excludes tickets older than 14 days and future timestamps", () => {
    expect(submittedWithinLast14Days("2026-11-24T11:59:59.999Z", now)).toBe(false);
    expect(submittedWithinLast14Days("2026-12-08T12:00:00.001Z", now)).toBe(false);
  });

  it("excludes malformed timestamps", () => {
    expect(submittedWithinLast14Days("not a date", now)).toBe(false);
  });
});
