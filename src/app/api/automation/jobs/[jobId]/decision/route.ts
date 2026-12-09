import { decideAutomationJob } from "@/lib/automation-jobs";
import { isSameOriginJsonRequest, readJsonRequest } from "@/lib/automation-http";
import { getOptionalEmployee } from "@/lib/authz";
import { automationJobDecisionSchema } from "@/lib/automation-payload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSameOriginJsonRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const { jobId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const body = await readJsonRequest(request, 2_048);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = automationJobDecisionSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The approval decision is invalid." }, { status: 400 });

  try {
    const result = await decideAutomationJob(actor, jobId, parsed.data.decision, parsed.data.reason);
    if (result.kind === "forbidden") return Response.json({ error: "Forbidden" }, { status: 403 });
    if (result.kind === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result.kind === "unsupported")
      return Response.json({ error: "This operation is not supported by a worker yet." }, { status: 422 });
    if (result.kind === "conflict")
      return Response.json({ error: "The job is no longer awaiting approval." }, { status: 409 });
    return Response.json(result.job, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "The automation job service is unavailable." }, { status: 503 });
  }
}
