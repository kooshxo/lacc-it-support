import { describe, expect, it } from "vitest";
import { hasValidProviderIdentity, shouldUseDevelopmentAuthBypass } from "@/lib/auth-policy";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { entraProviderOptions } from "@/lib/entra-provider-options";

const tenantId = "tenant-123";

describe("staff sign-in policy", () => {
  it("never enables the development auth bypass in production", () => {
    expect(shouldUseDevelopmentAuthBypass("true", "development")).toBe(true);
    expect(shouldUseDevelopmentAuthBypass("true", "production")).toBe(false);
    expect(shouldUseDevelopmentAuthBypass("false", "development")).toBe(false);
  });

  it("requires an immutable Google subject", () => {
    expect(hasValidProviderIdentity({ provider: "google", googleSubject: "stable-subject" }, tenantId)).toBe(true);
    expect(hasValidProviderIdentity({ provider: "google", googleSubject: "" }, tenantId)).toBe(false);
  });

  it("requires an Entra object ID from the configured tenant", () => {
    expect(hasValidProviderIdentity({ provider: "microsoft-entra-id", tenantId, objectId: "object-1" }, tenantId)).toBe(
      true,
    );
    expect(
      hasValidProviderIdentity(
        { provider: "microsoft-entra-id", tenantId: "other-tenant", objectId: "object-1" },
        tenantId,
      ),
    ).toBe(false);
    expect(hasValidProviderIdentity({ provider: "microsoft-entra-id", tenantId, objectId: "" }, tenantId)).toBe(false);
  });

  it("does not treat email or an unknown provider as an identity key", () => {
    expect(hasValidProviderIdentity({ provider: "google", email: "authorized@thelatincenter.org" }, tenantId)).toBe(
      false,
    );
    expect(hasValidProviderIdentity({ provider: "unknown", googleSubject: "subject" }, tenantId)).toBe(false);
  });

  it("asks Entra to show the account picker during sign-in", () => {
    const provider = MicrosoftEntraID(entraProviderOptions(tenantId, "client-id", "client-secret"));

    expect(provider.options?.authorization).toMatchObject({ params: { prompt: "select_account" } });
  });
});
