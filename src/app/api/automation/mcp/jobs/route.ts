import { authenticateMcpService } from "@/lib/automation-mcp-auth";
import { mcpOperationRequestSchema } from "@/lib/automation-mcp";
import { readJsonRequest } from "@/lib/automation-http";
import { submitMcpOnboardingOperation } from "@/lib/automation-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let authentication;
  try {
    authentication = await authenticateMcpService(request);
  } catch {
    return Response.json({ error: "The automation service is unavailable." }, { status: 503 });
  }
  if (authentication.kind !== "authenticated") {
    const status = authentication.kind === "unauthorized" ? 401 : authentication.kind === "forbidden" ? 403 : 503;
    const error = status === 401 ? "Unauthorized" : status === 403 ? "Forbidden" : "Unavailable";
    return Response.json({ error }, { status });
  }
  if (request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "The request must use JSON." }, { status: 400 });
  }

  const body = await readJsonRequest(request, 4_096);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = mcpOperationRequestSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The requested operation is invalid." }, { status: 400 });

  try {
    const result = await submitMcpOnboardingOperation(authentication.actor, parsed.data);
    if (result.kind === "forbidden") return Response.json({ error: "Forbidden" }, { status: 403 });
    if (result.kind === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result.kind === "conflict")
      return Response.json({ error: "The request conflicts with an existing operation." }, { status: 409 });
    const { job } = result;
    return Response.json(
      {
        jobId: job.id,
        jobType: job.jobType,
        status: job.status,
        attemptCount: job.attemptCount,
        createdAt: job.createdAt,
        executionMode: job.executionMode,
      },
      {
        status: result.kind === "created" ? 201 : 200,
        headers: { "Cache-Control": "private, no-store", Location: `/api/automation/mcp/jobs/${job.id}` },
      },
    );
  } catch {
    return Response.json({ error: "The automation job service is unavailable." }, { status: 503 });
  }
}
