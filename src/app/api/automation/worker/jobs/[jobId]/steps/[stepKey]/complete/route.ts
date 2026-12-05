import { readJsonRequest } from "@/lib/automation-http";
import { authenticateAutomationWorker, completeAutomationJobStep } from "@/lib/automation-worker";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stepSchema = z
  .object({
    leaseToken: z.uuid(),
    outcome: z.enum(["SUCCEEDED", "FAILED", "UNCERTAIN"]),
    errorCode: z
      .string()
      .regex(/^[A-Z0-9_]{1,64}$/)
      .optional(),
    summary: z.string().trim().max(500).optional(),
    cardholderId: z.number().int().positive().max(2_147_483_647).optional(),
  })
  .strict();
const validStepKeys = new Set(["ad-account", "exchange-mailbox", "idflow-cardholder", "idflow-badge-print"]);

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string; stepKey: string }> }) {
  const token = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1] ?? null;
  let worker;
  try {
    worker = await authenticateAutomationWorker(token);
  } catch {
    return Response.json({ error: "The worker broker is unavailable." }, { status: 503 });
  }
  if (!worker) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { jobId, stepKey } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId) || !validStepKeys.has(stepKey)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "The request must use JSON." }, { status: 400 });
  }
  const body = await readJsonRequest(request, 2_048);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = stepSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The onboarding step result is invalid." }, { status: 400 });

  try {
    const result = await completeAutomationJobStep(worker, jobId, parsed.data.leaseToken, stepKey, parsed.data);
    if (result.kind === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result.kind === "conflict")
      return Response.json({ error: "The job lease or step is no longer valid." }, { status: 409 });
    return Response.json({ nextStepKey: result.nextStepKey }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "The worker broker is unavailable." }, { status: 503 });
  }
}
