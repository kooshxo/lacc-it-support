import { getOptionalEmployee } from "@/lib/authz";
import { isSameOriginJsonRequest, readJsonRequest } from "@/lib/automation-http";
import { automationJobRequestSchema } from "@/lib/automation-payload";
import { listPendingAutomationJobs, submitAutomationJob } from "@/lib/automation-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const jobs = await listPendingAutomationJobs(actor);
    return jobs === null
      ? Response.json({ error: "Forbidden" }, { status: 403 })
      : Response.json(jobs, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "The automation job service is unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSameOriginJsonRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 200)
    return Response.json({ error: "A valid Idempotency-Key header is required." }, { status: 400 });
  const body = await readJsonRequest(request, 32_768);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });

  const parsed = automationJobRequestSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The automation job parameters are invalid." }, { status: 400 });

  try {
    const sourceOnboardingRequestId = request.headers.get("X-Onboarding-Request-ID")?.trim();
    if (
      sourceOnboardingRequestId &&
      (sourceOnboardingRequestId.length > 200 || /[\u0000-\u001f]/.test(sourceOnboardingRequestId))
    )
      return Response.json({ error: "The onboarding request reference is invalid." }, { status: 400 });
    const result = await submitAutomationJob(actor, parsed.data, idempotencyKey, sourceOnboardingRequestId);
    if (result.kind === "forbidden") return Response.json({ error: "Forbidden" }, { status: 403 });
    if (result.kind === "conflict")
      return Response.json(
        { error: "The Idempotency-Key was already used for different job parameters." },
        { status: 409 },
      );
    return Response.json(result.job, {
      status: result.kind === "created" ? 201 : 200,
      headers: { "Cache-Control": "private, no-store", Location: `/api/automation/jobs/${result.job.id}` },
    });
  } catch {
    return Response.json({ error: "The automation job service is unavailable." }, { status: 503 });
  }
}
