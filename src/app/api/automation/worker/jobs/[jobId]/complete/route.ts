import { completeAutomationJob, authenticateAutomationWorker } from "@/lib/automation-worker";
import { readJsonRequest } from "@/lib/automation-http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const completionSchema = z
  .object({
    leaseToken: z.uuid(),
    outcome: z.enum(["SUCCEEDED", "FAILED", "CANCELLED", "UNCERTAIN"]),
    errorCode: z
      .string()
      .regex(/^[A-Z0-9_]{1,64}$/)
      .optional(),
    summary: z.string().trim().max(500).optional(),
  })
  .strict();

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const token = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1] ?? null;
  let worker;
  try {
    worker = await authenticateAutomationWorker(token);
  } catch {
    return Response.json({ error: "The worker broker is unavailable." }, { status: 503 });
  }
  if (!worker) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { jobId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const body = await readJsonRequest(request, 2_048);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = completionSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The worker result is invalid." }, { status: 400 });

  try {
    const result = await completeAutomationJob(worker, jobId, parsed.data.leaseToken, parsed.data);
    if (result.kind === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result.kind === "conflict")
      return Response.json({ error: "The job lease is no longer valid." }, { status: 409 });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "The worker broker is unavailable." }, { status: 503 });
  }
}
