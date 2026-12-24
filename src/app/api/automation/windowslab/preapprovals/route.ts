import { z } from "zod";
import { getOptionalEmployee } from "@/lib/authz";
import { isSameOriginJsonRequest, readJsonRequest } from "@/lib/automation-http";
import {
  getWindowsLabPreapprovalReadiness,
  listWindowsLabPreapprovals,
  requestWindowsLabPreapproval,
} from "@/lib/windowslab-preapprovals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({ windowStartsAt: z.iso.datetime() }).strict();

export async function GET() {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")
    return Response.json({ error: "Forbidden" }, { status: 403 });

  try {
    const preapprovals = await listWindowsLabPreapprovals(actor);
    if (!preapprovals) return Response.json({ error: "Forbidden" }, { status: 403 });
    return Response.json(
      { readiness: getWindowsLabPreapprovalReadiness(), preapprovals },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return Response.json({ error: "The WindowsLab approval service is unavailable." }, { status: 503 });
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
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")
    return Response.json({ error: "Forbidden" }, { status: 403 });
  if (!isSameOriginJsonRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const body = await readJsonRequest(request, 2_048);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = requestSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The maintenance window is invalid." }, { status: 400 });
  if (!getWindowsLabPreapprovalReadiness().canRequest)
    return Response.json(
      { error: "The verified Preview is not in Simulation or its target binding is incomplete." },
      { status: 409 },
    );

  try {
    const result = await requestWindowsLabPreapproval(actor, parsed.data.windowStartsAt);
    if (result.kind === "forbidden")
      return Response.json({ error: "The required independent approver is not available." }, { status: 403 });
    if (result.kind === "unavailable")
      return Response.json(
        { error: "The verified Preview target or maintenance window is unavailable." },
        { status: 409 },
      );
    if (result.kind !== "created" && result.kind !== "existing")
      return Response.json({ error: "The preapproval request could not be created." }, { status: 409 });
    return Response.json(result.preapproval, {
      status: result.kind === "created" ? 201 : 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json({ error: "The WindowsLab approval service is unavailable." }, { status: 503 });
  }
}
