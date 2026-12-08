import { getOptionalEmployee } from "@/lib/authz";
import { getToolkitReleaseDocumentation } from "@/lib/infrastructure-toolkit";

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
    const documentation = await getToolkitReleaseDocumentation(version);
    return new Response(documentation, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      { error: "Toolkit command documentation is unavailable." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
