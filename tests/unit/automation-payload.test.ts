import { describe, expect, it } from "vitest";
import {
  hasSimulatedAutomationSteps,
  isSimulatedAutomationJobType,
  isSupportedAutomationJobType,
} from "@/lib/automation-capabilities";
import { automationJobRequestSchema, automationOperations } from "@/lib/automation-payload";

describe("automation job payload validation", () => {
  it("accepts the minimal mailbox request shape", () => {
    expect(
      automationJobRequestSchema.safeParse({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { userPrincipalName: "j.smith@thelatincenter.org" },
      }).success,
    ).toBe(true);
  });

  it("rejects passwords, photos, and arbitrary command fields", () => {
    expect(
      automationJobRequestSchema.safeParse({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { userPrincipalName: "j.smith@thelatincenter.org", password: "synthetic-secret" },
      }).success,
    ).toBe(false);
    expect(
      automationJobRequestSchema.safeParse({
        jobType: "IDFLOW_CARDHOLDER_CREATE",
        parameters: { staffName: "Test User", department: "IT", title: "Technician", photo: "synthetic-photo" },
      }).success,
    ).toBe(false);
    expect(
      automationJobRequestSchema.safeParse({
        jobType: "EXCHANGE_MAILBOX_ENABLE",
        parameters: { command: "arbitrary" },
      }).success,
    ).toBe(false);
  });

  it("enables only implemented standalone automation capabilities", () => {
    expect(isSupportedAutomationJobType("AD_ACCOUNT_CREATE")).toBe(true);
    expect(isSupportedAutomationJobType("EXCHANGE_MAILBOX_ENABLE")).toBe(true);
    expect(isSupportedAutomationJobType("IDFLOW_CARDHOLDER_CREATE")).toBe(true);
    expect(isSupportedAutomationJobType("IDFLOW_BADGE_PRINT")).toBe(true);
    expect(isSupportedAutomationJobType("EMPLOYEE_ONBOARDING")).toBe(true);
    expect(isSupportedAutomationJobType("UNKNOWN")).toBe(false);
    expect(isSimulatedAutomationJobType("EMPLOYEE_ONBOARDING")).toBe(false);
    expect(hasSimulatedAutomationSteps("EMPLOYEE_ONBOARDING")).toBe(true);
  });

  it("accepts only positive 32-bit ID Flow cardholder identifiers", () => {
    const payload = (cardholderId: number) => ({
      jobType: "IDFLOW_BADGE_PRINT" as const,
      parameters: { cardholderId },
    });

    expect(automationJobRequestSchema.safeParse(payload(2_147_483_647)).success).toBe(true);
    expect(automationJobRequestSchema.safeParse(payload(2_147_483_648)).success).toBe(false);
  });

  it("accepts onboarding plans that select only the operations a technician may run", () => {
    const parsed = automationJobRequestSchema.safeParse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "QA",
          surname: "Simulation",
          displayName: "QA Simulation",
          samAccountName: "qa-sim",
          userPrincipalName: "qa-sim@example.test",
          email: "qa-sim@example.test",
          department: "Testing",
          title: "Synthetic",
        },
        createAdAccount: false,
        createMailbox: false,
        createCardholder: true,
        printBadge: true,
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(automationOperations(parsed.data)).toEqual(["IDFLOW_CARDHOLDER_CREATE", "IDFLOW_BADGE_PRINT"]);
    }
  });

  it("rejects onboarding plans with no selected operation", () => {
    const parsed = automationJobRequestSchema.safeParse({
      jobType: "EMPLOYEE_ONBOARDING",
      parameters: {
        employee: {
          givenName: "QA",
          surname: "Simulation",
          displayName: "QA Simulation",
          samAccountName: "qa-sim",
          userPrincipalName: "qa-sim@example.test",
          email: "qa-sim@example.test",
          department: "Testing",
          title: "Synthetic",
        },
        createAdAccount: false,
        createMailbox: false,
        createCardholder: false,
        printBadge: false,
      },
    });
    expect(parsed.success).toBe(false);
  });
});
