import { getOptionalEmployee } from "@/lib/authz";
import { getToolkitReleaseInfo } from "@/lib/infrastructure-toolkit";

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
  if (actor.role !== "SUPER_ADMIN") return Response.json({ error: "Forbidden" }, { status: 403 });

  try {
    const release = await getToolkitReleaseInfo();
    return Response.json(release, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json(
      { error: "No verified toolkit release is available." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
