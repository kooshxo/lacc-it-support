import { authenticateMcpService } from "@/lib/automation-mcp-auth";
import { getMcpAutomationJobStatus } from "@/lib/automation-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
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

  const { jobId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  try {
    const job = await getMcpAutomationJobStatus(authentication.actor, jobId);
    return job
      ? Response.json(job, { headers: { "Cache-Control": "private, no-store" } })
      : Response.json({ error: "Not found" }, { status: 404 });
  } catch {
    return Response.json({ error: "The automation job service is unavailable." }, { status: 503 });
  }
}
