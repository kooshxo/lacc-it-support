import { getAutomationJobStatus } from "@/lib/automation-jobs";
import { getOptionalEmployee } from "@/lib/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { jobId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const job = await getAutomationJobStatus(actor, jobId);
    return job
      ? Response.json(job, { headers: { "Cache-Control": "private, no-store" } })
      : Response.json({ error: "Not found" }, { status: 404 });
  } catch {
    return Response.json({ error: "The automation job service is unavailable." }, { status: 503 });
  }
}
