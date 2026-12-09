import { listAutomationAuditEvents } from "@/lib/automation-audit";
import { getOptionalEmployee } from "@/lib/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const before = new URL(request.url).searchParams.get("before") ?? undefined;
  if (
    before !== undefined &&
    (!/^[1-9]\d{0,18}$/.test(before) || (before.length === 19 && before > "9223372036854775807"))
  ) {
    return Response.json({ error: "The audit cursor is invalid." }, { status: 400 });
  }

  try {
    const events = await listAutomationAuditEvents(actor, before);
    return events === null
      ? Response.json({ error: "Forbidden" }, { status: 403 })
      : Response.json(events, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "The automation audit service is unavailable." }, { status: 503 });
  }
}
