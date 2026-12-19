import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AutomationJobStatus } from "@/lib/automation-jobs";

const onboardingRequestId = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
const department = z.string().trim().min(1).max(255);
const title = z.string().trim().min(1).max(255);

export const mcpOperationRequestSchema = z.discriminatedUnion("operation", [
  z
    .object({
      onboardingRequestId,
      operation: z.literal("AD_ACCOUNT_CREATE"),
      samAccountName: z
        .string()
        .trim()
        .min(1)
        .max(20)
        .regex(/^[a-zA-Z0-9.-]+$/),
      department,
      title,
    })
    .strict(),
  z
    .object({
      onboardingRequestId,
      operation: z.literal("IDFLOW_CARDHOLDER_CREATE"),
      department,
      title,
    })
    .strict(),
]);

export type McpOperationRequest = z.infer<typeof mcpOperationRequestSchema>;

export function isValidMcpServiceRequest(request: Request, expectedSha256: string | undefined): boolean {
  if (!expectedSha256 || !/^[0-9a-f]{64}$/i.test(expectedSha256)) return false;
  try {
    if (new URL(request.url).protocol !== "https:") return false;
  } catch {
    return false;
  }

  const authorization = request.headers.get("Authorization");
  const match = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43,256})$/);
  if (!match) return false;

  const supplied = Buffer.from(createHash("sha256").update(match[1], "ascii").digest("hex"), "hex");
  const expected = Buffer.from(expectedSha256, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export interface McpAutomationOperationStatus {
  operation: "AD_ACCOUNT_CREATE" | "IDFLOW_CARDHOLDER_CREATE";
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED" | "MANUAL_RECONCILIATION";
  attemptCount: number;
  result: "PENDING" | "SUCCEEDED" | "FAILED" | "UNCERTAIN";
  failureCode?: string;
  updatedAt: string;
}

export interface McpAutomationJobStatus {
  jobId: string;
  jobType: "AD_ACCOUNT_CREATE" | "IDFLOW_CARDHOLDER_CREATE" | "UNKNOWN";
  status:
    | "PENDING_APPROVAL"
    | "APPROVED"
    | "REJECTED"
    | "QUEUED"
    | "RUNNING"
    | "COMPLETED"
    | "FAILED"
    | "CANCELLED"
    | "MANUAL_RECONCILIATION"
    | "UNKNOWN";
  attemptCount: number;
  createdAt: string;
  executionMode: "SIMULATION_ONLY" | "WINDOWS_LAB";
  operations: McpAutomationOperationStatus[];
}

const allowedFailureCodes = new Set([
  "DIRECTORY_RESPONSE_UNCONFIRMED",
  "IDFLOW_RESPONSE_UNCONFIRMED",
  "INVALID_JOB",
  "INVALID_AUTHORIZATION_OR_CAPABILITY",
  "LIVE_PLAN_UNSUPPORTED",
  "LIVE_ADAPTER_UNAVAILABLE",
  "STEP_REPORT_TIMEOUT",
  "STEP_SEQUENCE_MISMATCH",
  "STEP_FAILED",
  "STEP_UNCERTAIN",
  "PROCESSING_INTERRUPTED",
  "STEP_PROCESSING_TIMEOUT",
  "STEP_REPORT_FAILED",
]);

const operationByStep = {
  "ad-account": "AD_ACCOUNT_CREATE",
  "idflow-cardholder": "IDFLOW_CARDHOLDER_CREATE",
} as const;

export function sanitizeMcpAutomationStatus(job: AutomationJobStatus): McpAutomationJobStatus {
  const status = new Set([
    "PENDING_APPROVAL",
    "APPROVED",
    "REJECTED",
    "QUEUED",
    "RUNNING",
    "COMPLETED",
    "FAILED",
    "CANCELLED",
    "MANUAL_RECONCILIATION",
  ]).has(job.status)
    ? (job.status as McpAutomationJobStatus["status"])
    : "UNKNOWN";

  const jobType =
    job.jobType === "IDFLOW_CARDHOLDER_CREATE" || job.jobType === "AD_ACCOUNT_CREATE" ? job.jobType : "UNKNOWN";
  const operations = job.operationResults.flatMap((step) => {
    if (!(step.stepKey in operationByStep)) return [];
    const outcome = step.outcome;
    const result: McpAutomationOperationStatus["result"] =
      outcome.outcome === "SUCCEEDED" || outcome.outcome === "FAILED" || outcome.outcome === "UNCERTAIN"
        ? outcome.outcome
        : "PENDING";
    const failureCode =
      typeof outcome.errorCode === "string" && allowedFailureCodes.has(outcome.errorCode)
        ? outcome.errorCode
        : result === "FAILED" || result === "UNCERTAIN"
          ? "OPERATION_FAILED"
          : undefined;
    const stepStatus = new Set(["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED", "MANUAL_RECONCILIATION"]).has(
      step.status,
    )
      ? (step.status as McpAutomationOperationStatus["status"])
      : "PENDING";

    return [
      {
        operation: operationByStep[step.stepKey as keyof typeof operationByStep],
        status: stepStatus,
        attemptCount: step.attemptCount,
        result,
        ...(failureCode ? { failureCode } : {}),
        updatedAt: step.updatedAt,
      },
    ];
  });

  return {
    jobId: job.id,
    jobType,
    status,
    attemptCount: job.attemptCount,
    createdAt: job.createdAt,
    executionMode: job.executionMode,
    operations,
  };
}
