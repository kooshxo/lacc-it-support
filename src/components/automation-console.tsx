"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { isSupportedAutomationJobType } from "@/lib/automation-capabilities";

type Role = "TECHNICIAN" | "ADMIN" | "SUPER_ADMIN";
type PendingJob = {
  id: string;
  jobType: string;
  status: string;
  payload: unknown;
  executionMode: "SIMULATION_ONLY" | "WINDOWS_LAB";
  requesterId: string;
  requesterEmail: string;
  requesterDisplayName: string;
  createdAt: string;
};
type ManagedUser = { id: string; email: string; displayName: string; role: Role; active: boolean };
type AuditEvent = {
  id: string;
  jobId: string | null;
  actorDisplayName: string | null;
  eventType: string;
  details: Record<string, unknown>;
  occurredAt: string;
};

async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(typeof body?.error === "string" ? body.error : `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export function AutomationConsole({ currentUserId }: { currentUserId: string }) {
  const [jobs, setJobs] = useState<PendingJob[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [newUser, setNewUser] = useState({
    provider: "google" as "google" | "microsoft-entra-id",
    stableId: "",
    email: "",
    displayName: "",
    legacyEmployeeUid: "",
    role: "TECHNICIAN" as Role,
    active: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError(null);
      try {
        const [pending, managedUsers, audit] = await Promise.all([
          fetch("/api/automation/jobs", { cache: "no-store" }).then((response) => readResponse<PendingJob[]>(response)),
          fetch("/api/automation/users", { cache: "no-store" }).then((response) =>
            readResponse<ManagedUser[]>(response),
          ),
          fetch("/api/automation/audit", { cache: "no-store" }).then((response) =>
            readResponse<AuditEvent[]>(response),
          ),
        ]);
        if (!cancelled) {
          setJobs(pending);
          setUsers(managedUsers);
          setEvents(audit);
          setAuditCursor(audit.length === 100 ? audit[audit.length - 1].id : null);
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "The automation console could not load.");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  async function decide(jobId: string, decision: "APPROVED" | "REJECTED") {
    setBusy(jobId);
    setError(null);
    try {
      const response = await fetch(`/api/automation/jobs/${jobId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason: reason.trim() || undefined }),
      });
      await readResponse(response);
      setReason("");
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The job decision could not be saved.");
    } finally {
      setBusy(null);
    }
  }

  async function saveUser(user: ManagedUser) {
    setBusy(user.id);
    setError(null);
    try {
      const response = await fetch("/api/automation/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, role: user.role, active: user.active }),
      });
      await readResponse(response);
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The user access change could not be saved.");
    } finally {
      setBusy(null);
    }
  }

  async function createUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("new-user");
    setError(null);
    const identity =
      newUser.provider === "google"
        ? { provider: newUser.provider, googleSubject: newUser.stableId }
        : { provider: newUser.provider, entraObjectId: newUser.stableId };
    try {
      const response = await fetch("/api/automation/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...identity,
          email: newUser.email,
          displayName: newUser.displayName,
          legacyEmployeeUid: newUser.legacyEmployeeUid || undefined,
          role: newUser.role,
          active: newUser.active,
        }),
      });
      await readResponse(response);
      setNewUser((current) => ({ ...current, stableId: "", email: "", displayName: "", legacyEmployeeUid: "" }));
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The application user could not be created.");
    } finally {
      setBusy(null);
    }
  }

  async function loadOlderAudit() {
    if (!auditCursor) return;
    setBusy("audit");
    setError(null);
    try {
      const older = await fetch(`/api/automation/audit?before=${auditCursor}`, { cache: "no-store" }).then((response) =>
        readResponse<AuditEvent[]>(response),
      );
      setEvents((current) => [...current, ...older]);
      setAuditCursor(older.length === 100 ? older[older.length - 1].id : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Older audit events could not be loaded.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Provisioning approvals</CardTitle>
          <CardDescription>Review the immutable job parameters before deciding.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="grid gap-2 text-sm">
            Decision note (optional)
            <Input maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          {jobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No jobs are waiting for approval.</p>
          ) : (
            jobs.map((job) => {
              const isRequester = job.requesterId === currentUserId;
              return (
                <article key={job.id} className="rounded-lg border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-medium">{job.jobType.replaceAll("_", " ")}</h3>
                      <p className="text-sm text-muted-foreground">
                        {job.executionMode} · Requested by {job.requesterDisplayName} ({job.requesterEmail}) ·{" "}
                        {new Date(job.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        disabled={busy !== null || isRequester || !isSupportedAutomationJobType(job.jobType)}
                        onClick={() => void decide(job.id, "APPROVED")}
                      >
                        {job.jobType === "EMPLOYEE_ONBOARDING"
                          ? "Approve onboarding"
                          : job.executionMode === "SIMULATION_ONLY"
                            ? "Approve simulation"
                            : isSupportedAutomationJobType(job.jobType)
                              ? "Approve and queue"
                              : "Worker unavailable"}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy !== null || isRequester}
                        onClick={() => void decide(job.id, "REJECTED")}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                  {isRequester && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      A different Super Admin must decide this request.
                    </p>
                  )}
                  {job.executionMode === "SIMULATION_ONLY" ? (
                    <p className="mt-3 text-sm text-muted-foreground">
                      Simulation only. No directory, Exchange, ID Flow database, or printer changes will occur.
                    </p>
                  ) : job.jobType === "EMPLOYEE_ONBOARDING" ? (
                    <p className="mt-3 text-sm text-muted-foreground">
                      Windows lab execution. Directory accounts remain disabled until approved password delivery and
                      activation. Only the requested directory and mailbox steps can execute; ID Flow is unavailable.
                    </p>
                  ) : !isSupportedAutomationJobType(job.jobType) ? (
                    <p className="mt-3 text-sm text-muted-foreground">
                      No worker supports this operation yet. Approval is disabled; reject the request to close it.
                    </p>
                  ) : null}
                  <pre className="mt-3 overflow-auto rounded bg-muted p-3 text-xs">
                    {JSON.stringify(job.payload, null, 2)}
                  </pre>
                </article>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Application access</CardTitle>
          <CardDescription>
            Add users with the stable identifier from the provider currently enabled for sign-in.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
            onSubmit={(event) => void createUser(event)}
          >
            <label className="grid gap-2 text-sm">
              Identity provider
              <select
                className="h-10 rounded-md border bg-background px-3"
                value={newUser.provider}
                onChange={(event) =>
                  setNewUser((current) => ({ ...current, provider: event.target.value as typeof current.provider }))
                }
              >
                <option value="google">Google</option>
                <option value="microsoft-entra-id">Microsoft Entra ID</option>
              </select>
            </label>
            <label className="grid gap-2 text-sm">
              {newUser.provider === "google" ? "Google subject" : "Entra object ID"}
              <Input
                required
                maxLength={newUser.provider === "google" ? 512 : 36}
                value={newUser.stableId}
                onChange={(event) => setNewUser((current) => ({ ...current, stableId: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm">
              Display name
              <Input
                required
                maxLength={200}
                value={newUser.displayName}
                onChange={(event) => setNewUser((current) => ({ ...current, displayName: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm">
              Contact email
              <Input
                type="email"
                required
                maxLength={254}
                value={newUser.email}
                onChange={(event) => setNewUser((current) => ({ ...current, email: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm">
              Legacy ticket user ID (optional)
              <Input
                maxLength={256}
                value={newUser.legacyEmployeeUid}
                onChange={(event) => setNewUser((current) => ({ ...current, legacyEmployeeUid: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm">
              Role
              <select
                className="h-10 rounded-md border bg-background px-3"
                value={newUser.role}
                onChange={(event) => setNewUser((current) => ({ ...current, role: event.target.value as Role }))}
              >
                <option value="TECHNICIAN">Technician</option>
                <option value="ADMIN">Admin</option>
                <option value="SUPER_ADMIN">Super Admin</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={newUser.active}
                onChange={(event) => setNewUser((current) => ({ ...current, active: event.target.checked }))}
              />
              Allow sign-in immediately
            </label>
            <Button type="submit" disabled={busy !== null}>
              Add authorized identity
            </Button>
          </form>
          {users.map((user) => (
            <div key={user.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
              <div className="min-w-48 flex-1">
                <p className="font-medium">{user.displayName}</p>
                <p className="text-sm text-muted-foreground">{user.email}</p>
              </div>
              <select
                aria-label={`Role for ${user.email}`}
                className="h-10 rounded-md border bg-background px-3 text-sm"
                value={user.role}
                disabled={user.id === currentUserId}
                onChange={(event) =>
                  setUsers((current) =>
                    current.map((item) => (item.id === user.id ? { ...item, role: event.target.value as Role } : item)),
                  )
                }
              >
                <option value="TECHNICIAN">Technician</option>
                <option value="ADMIN">Admin</option>
                <option value="SUPER_ADMIN">Super Admin</option>
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={user.active}
                  onChange={(event) =>
                    setUsers((current) =>
                      current.map((item) => (item.id === user.id ? { ...item, active: event.target.checked } : item)),
                    )
                  }
                  disabled={user.id === currentUserId}
                />
                Active
              </label>
              <Button disabled={busy !== null || user.id === currentUserId} onClick={() => void saveUser(user)}>
                Save
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Automation audit history</CardTitle>
          <CardDescription>Newest events first; each page contains up to 100 records.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {events.map((event) => (
            <article key={event.id} className="rounded-lg border p-3 text-sm">
              <p className="font-medium">{event.eventType.replaceAll("_", " ")}</p>
              <p className="text-muted-foreground">
                {event.actorDisplayName ?? "System"} · {new Date(event.occurredAt).toLocaleString()}
                {event.jobId ? ` · Job ${event.jobId}` : ""}
              </p>
              <pre className="mt-2 overflow-auto text-xs">{JSON.stringify(event.details, null, 2)}</pre>
            </article>
          ))}
          {auditCursor && (
            <Button variant="outline" disabled={busy !== null} onClick={() => void loadOlderAudit()}>
              Load older events
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
