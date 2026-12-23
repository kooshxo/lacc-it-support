import { getOptionalEmployee } from "@/lib/authz";
import { downloadToolkitRelease } from "@/lib/infrastructure-toolkit";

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
  if (actor.role !== "SUPER_ADMIN") return Response.json({ error: "Forbidden" }, { status: 403 });

  const version = new URL(request.url).searchParams.get("version") ?? "";
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    return Response.json({ error: "The toolkit version is invalid." }, { status: 400 });
  }

  try {
    const release = await downloadToolkitRelease(version);
    return new Response(new Uint8Array(release.bytes), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(release.bytes.length),
        "Content-Disposition": `attachment; filename="${release.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Toolkit-Version": release.version,
        "X-Toolkit-SHA256": release.sha256,
      },
    });
  } catch {
    return Response.json(
      { error: "The requested verified toolkit package is unavailable." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
