import { z } from "zod";

const mailboxParameters = z
  .object({
    userPrincipalName: z.email().max(256),
  })
  .strict();

const employeeParameters = z
  .object({
    givenName: z.string().trim().min(1).max(100),
    surname: z.string().trim().min(1).max(100),
    displayName: z.string().trim().min(1).max(200),
    samAccountName: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[a-zA-Z0-9.-]+$/),
    userPrincipalName: z.email().max(256),
    email: z.email().max(256),
    department: z.string().trim().max(255),
    title: z.string().trim().max(255),
  })
  .strict();

export const automationJobRequestSchema = z.discriminatedUnion("jobType", [
  z.object({ jobType: z.literal("AD_ACCOUNT_CREATE"), parameters: employeeParameters }).strict(),
  z.object({ jobType: z.literal("EXCHANGE_MAILBOX_ENABLE"), parameters: mailboxParameters }).strict(),
  z
    .object({
      jobType: z.literal("IDFLOW_CARDHOLDER_CREATE"),
      parameters: z
        .object({
          staffName: z.string().trim().min(1).max(255),
          department: z.string().trim().max(255),
          title: z.string().trim().max(255),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      jobType: z.literal("IDFLOW_BADGE_PRINT"),
      parameters: z.object({ cardholderId: z.number().int().positive().max(2_147_483_647) }).strict(),
    })
    .strict(),
  z
    .object({
      jobType: z.literal("EMPLOYEE_ONBOARDING"),
      parameters: z
        .object({
          employee: employeeParameters,
          createMailbox: z.boolean(),
          createCardholder: z.boolean(),
          printBadge: z.boolean(),
        })
        .strict()
        .refine((parameters) => !parameters.printBadge || parameters.createCardholder, {
          message: "Badge printing requires cardholder creation in the same onboarding request.",
          path: ["printBadge"],
        }),
    })
    .strict(),
]);

export const automationJobDecisionSchema = z
  .object({ decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().trim().max(500).optional() })
  .strict();

export type AutomationJobRequest = z.infer<typeof automationJobRequestSchema>;

export { isSupportedAutomationJobType } from "./automation-capabilities";
