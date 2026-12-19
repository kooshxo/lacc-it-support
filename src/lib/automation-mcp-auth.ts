import "server-only";
import type { Employee } from "@/lib/domain/models";
import { getApplicationUserById } from "@/lib/application-users";
import { isValidMcpServiceRequest } from "@/lib/automation-mcp";

export type McpServiceAuthentication =
  { kind: "authenticated"; actor: Employee } | { kind: "unauthorized" | "forbidden" | "unavailable" };

export async function authenticateMcpService(request: Request): Promise<McpServiceAuthentication> {
  const requesterId = process.env.AUTOMATION_MCP_REQUESTER_ID;
  const tokenSha256 = process.env.AUTOMATION_MCP_TOKEN_SHA256;
  const tokenExpiresAt = Date.parse(process.env.AUTOMATION_MCP_TOKEN_EXPIRES_AT ?? "");
  const now = Date.now();
  if (
    process.env.VERCEL_ENV !== "preview" ||
    process.env.AUTOMATION_MCP_ENABLED !== "true" ||
    !requesterId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requesterId) ||
    !tokenSha256 ||
    !/^[0-9a-f]{64}$/i.test(tokenSha256) ||
    !Number.isFinite(tokenExpiresAt) ||
    tokenExpiresAt <= now ||
    tokenExpiresAt > now + 90 * 24 * 60 * 60 * 1000
  )
    return { kind: "unavailable" };

  if (!isValidMcpServiceRequest(request, tokenSha256)) return { kind: "unauthorized" };
  const actor = await getApplicationUserById(requesterId);
  if (!actor || (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")) return { kind: "forbidden" };
  return { kind: "authenticated", actor };
}
