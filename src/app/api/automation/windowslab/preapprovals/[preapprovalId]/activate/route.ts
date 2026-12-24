import { z } from "zod";
import { getOptionalEmployee } from "@/lib/authz";
import { isSameOriginJsonRequest, readJsonRequest } from "@/lib/automation-http";
import { activateWindowsLabPreapproval } from "@/lib/windowslab-preapprovals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const activationSchema = z.object({}).strict();

export async function POST(request: Request, { params }: { params: Promise<{ preapprovalId: string }> }) {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")
    return Response.json({ error: "Forbidden" }, { status: 403 });
  if (!isSameOriginJsonRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const { preapprovalId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(preapprovalId))
    return Response.json({ error: "Not found" }, { status: 404 });
  const body = await readJsonRequest(request, 1_024);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  if (!activationSchema.safeParse(body.value).success)
    return Response.json({ error: "The activation request is invalid." }, { status: 400 });

  try {
    const result = await activateWindowsLabPreapproval(actor, preapprovalId);
    if (result.kind === "forbidden") return Response.json({ error: "Forbidden" }, { status: 403 });
    if (result.kind === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result.kind === "unavailable" || result.kind === "conflict")
      return Response.json(
        { error: "Activation requires Dominic's unexpired one-use approval and the exact WindowsLab Preview target." },
        { status: 409 },
      );
    return Response.json(result.job, {
      status: result.kind === "created" ? 201 : 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json({ error: "The WindowsLab approval service is unavailable." }, { status: 503 });
  }
}
