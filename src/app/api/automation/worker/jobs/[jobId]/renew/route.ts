import { readJsonRequest } from "@/lib/automation-http";
import { authenticateAutomationWorker, renewAutomationJobLease } from "@/lib/automation-worker";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const renewalSchema = z.object({ leaseToken: z.uuid() }).strict();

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

  const body = await readJsonRequest(request, 1_024);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = renewalSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The lease renewal is invalid." }, { status: 400 });

  try {
    const result = await renewAutomationJobLease(worker, jobId, parsed.data.leaseToken);
    if (result.kind === "conflict")
      return Response.json({ error: "The job lease is no longer valid." }, { status: 409 });
    return Response.json(
      { leaseExpiresAt: result.leaseExpiresAt, leaseDurationSeconds: result.leaseDurationSeconds },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "The worker broker is unavailable." }, { status: 503 });
  }
}
