import "server-only";
import type { Employee } from "@/lib/domain/models";
import { getPool } from "./postgres";

export interface AutomationAuditEvent {
  id: string;
  jobId: string | null;
  actorId: string | null;
  actorDisplayName: string | null;
  eventType: string;
  details: Record<string, unknown>;
  occurredAt: string;
}

export async function listAutomationAuditEvents(
  actor: Employee,
  beforeId?: string,
): Promise<AutomationAuditEvent[] | null> {
  if (actor.role !== "SUPER_ADMIN") return null;
  const result = await getPool().query<{
    id: string;
    job_id: string | null;
    actor_id: string | null;
    actor_display_name: string | null;
    event_type: string;
    details: Record<string, unknown>;
    occurred_at: Date;
  }>(
    "SELECT events.id::text, events.job_id, events.actor_id, users.display_name AS actor_display_name, events.event_type, events.details, events.occurred_at FROM automation_audit_events events LEFT JOIN application_users users ON users.id = events.actor_id WHERE ($1::bigint IS NULL OR events.id < $1::bigint) ORDER BY events.id DESC LIMIT 100",
    [beforeId ?? null],
  );

  return result.rows.map((row) => ({
    id: row.id,
    jobId: row.job_id,
    actorId: row.actor_id,
    actorDisplayName: row.actor_display_name,
    eventType: row.event_type,
    details: row.details,
    occurredAt: row.occurred_at.toISOString(),
  }));
}
