import { describe, expect, it } from "vitest";
import { suggestAutomationAccountIdentifiers } from "@/lib/automation-account-identifiers";

describe("automation account identifier suggestions", () => {
  it("uses the first surname and first initial while preserving a configured UPN suffix", () => {
    expect(suggestAutomationAccountIdentifiers("Jonathan", "Moratin de la Cruz", "example.org")).toEqual({
      samAccountName: "moratinj",
      email: "jmoratin@thelatincenter.org",
      userPrincipalName: "jmoratin@example.org",
    });
  });

  it("normalizes capitalization, accents, spaces, and punctuation", () => {
    expect(suggestAutomationAccountIdentifiers(" José ", "  O’Neil-Smith de la Cruz ", "example.org")).toEqual({
      samAccountName: "oneilsmithj",
      email: "joneilsmith@thelatincenter.org",
      userPrincipalName: "joneilsmith@example.org",
    });
  });

  it("does not invent a UPN suffix or silently resolve a collision", () => {
    expect(suggestAutomationAccountIdentifiers("Jonathan", "Moratin", "")).toEqual({
      samAccountName: "moratinj",
      email: "jmoratin@thelatincenter.org",
      userPrincipalName: "",
    });
  });

  it("truncates account names to the Active Directory sAMAccountName limit", () => {
    expect(
      suggestAutomationAccountIdentifiers("Jonathan", "Supercalifragilisticexpialidocious Surname", "example.org")
        .samAccountName,
    ).toHaveLength(20);
  });
});
