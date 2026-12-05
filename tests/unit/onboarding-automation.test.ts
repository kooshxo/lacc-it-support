import { describe, expect, it } from "vitest";
import { onboardingAutomationEmployee } from "@/lib/onboarding-automation";

describe("onboarding automation employee details", () => {
  it("reuses submitted name and contact email while requiring IT-only account details", () => {
    expect(
      onboardingAutomationEmployee(
        { first_name: "Ana", last_name: "Lopez", main_contact_email: "ana@thelatincenter.org" },
        { samAccountName: "alopez", department: "Programs", title: "Coordinator" },
      ),
    ).toEqual({
      givenName: "Ana",
      surname: "Lopez",
      displayName: "Ana Lopez",
      samAccountName: "alopez",
      userPrincipalName: "ana@thelatincenter.org",
      email: "ana@thelatincenter.org",
      department: "Programs",
      title: "Coordinator",
    });
  });
});
