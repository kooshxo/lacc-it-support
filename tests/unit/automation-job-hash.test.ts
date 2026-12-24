import { describe, expect, it } from "vitest";
import { hashAutomationJob } from "@/lib/automation-job-hash";

describe("automation request hashes", () => {
  it("is stable when equivalent object properties arrive in a different order", () => {
    expect(
      hashAutomationJob("EXCHANGE_MAILBOX_ENABLE", {
        userPrincipalName: "j.smith@example.test",
        displayName: "John Smith",
      }),
    ).toBe(
      hashAutomationJob("EXCHANGE_MAILBOX_ENABLE", {
        displayName: "John Smith",
        userPrincipalName: "j.smith@example.test",
      }),
    );
  });

  it("changes when the operation or any parameter changes", () => {
    const base = hashAutomationJob("EXCHANGE_MAILBOX_ENABLE", { userPrincipalName: "j.smith@example.test" });
    expect(hashAutomationJob("AD_ACCOUNT_CREATE", { userPrincipalName: "j.smith@example.test" })).not.toBe(base);
    expect(hashAutomationJob("EXCHANGE_MAILBOX_ENABLE", { userPrincipalName: "different@example.test" })).not.toBe(
      base,
    );
  });
});
