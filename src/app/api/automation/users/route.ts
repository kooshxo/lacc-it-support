import {
  createApplicationUserForAdmin,
  listApplicationUsersForAdmin,
  updateApplicationUserAccess,
} from "@/lib/application-user-admin";
import { getOptionalEmployee } from "@/lib/authz";
import { isSameOriginJsonRequest, readJsonRequest } from "@/lib/automation-http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const userAccessSchema = z
  .object({
    userId: z.uuid(),
    role: z.enum(["TECHNICIAN", "ADMIN", "SUPER_ADMIN"]),
    active: z.boolean(),
  })
  .strict();
const userIdentityFields = {
  email: z.email().max(254),
  displayName: z.string().trim().min(1).max(200),
  legacyEmployeeUid: z.string().trim().min(1).max(256).optional(),
  role: z.enum(["TECHNICIAN", "ADMIN", "SUPER_ADMIN"]),
  active: z.boolean(),
};
const newUserSchema = z.discriminatedUnion("provider", [
  z
    .object({ provider: z.literal("google"), googleSubject: z.string().trim().min(1).max(512), ...userIdentityFields })
    .strict(),
  z.object({ provider: z.literal("microsoft-entra-id"), entraObjectId: z.uuid(), ...userIdentityFields }).strict(),
]);

export async function GET() {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const users = await listApplicationUsersForAdmin(actor);
    return users === null
      ? Response.json({ error: "Forbidden" }, { status: 403 })
      : Response.json(users, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "The application user service is unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  let actor;
  try {
    actor = await getOptionalEmployee();
  } catch {
    return Response.json({ error: "The authentication service is unavailable." }, { status: 503 });
  }
  if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSameOriginJsonRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const body = await readJsonRequest(request, 2_048);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = userAccessSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The user access change is invalid." }, { status: 400 });

  try {
    const result = await updateApplicationUserAccess(actor, parsed.data.userId, parsed.data.role, parsed.data.active);
    if (result.kind === "forbidden") return Response.json({ error: "Forbidden" }, { status: 403 });
    if (result.kind === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result.kind === "last-super-admin") {
      return Response.json({ error: "At least one active Super Admin must remain." }, { status: 409 });
    }
    return Response.json(result.user, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "The application user service is unavailable." }, { status: 503 });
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

  const body = await readJsonRequest(request, 2_048);
  if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
  if (body.kind === "invalid") return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
  const parsed = newUserSchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "The application user is invalid." }, { status: 400 });

  try {
    const result = await createApplicationUserForAdmin(actor, parsed.data);
    if (result.kind === "forbidden") return Response.json({ error: "Forbidden" }, { status: 403 });
    if (result.kind === "provider-not-configured") {
      return Response.json({ error: "The requested identity provider is not configured." }, { status: 409 });
    }
    if (result.kind === "conflict") {
      return Response.json({ error: "The identity or legacy ticket user ID is already assigned." }, { status: 409 });
    }
    return Response.json(result.user, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "The application user service is unavailable." }, { status: 503 });
  }
}
