"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  automationPayloadPresentation,
  formatAutomationEvent,
  formatAutomationFields,
  formatAutomationStatus,
  formatExecutionMode,
  formatJobType,
} from "@/lib/automation-presentation";
import { isSupportedAutomationJobType } from "@/lib/automation-capabilities";

type Role = "TECHNICIAN" | "ADMIN" | "SUPER_ADMIN";
type IdentityProvider = "google" | "microsoft-entra-id";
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
    throw new Error(typeof body?.error === "string" ? body.error : "The request could not be completed.");
  }
  return response.json() as Promise<T>;
}

export function AutomationConsole({
  currentUserId,
  identityProvider,
}: {
  currentUserId: string;
  identityProvider: IdentityProvider;
}) {
  const [jobs, setJobs] = useState<PendingJob[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [newUser, setNewUser] = useState({
    stableId: "",
    email: "",
    displayName: "",
    legacyEmployeeUid: "",
    role: "TECHNICIAN" as Role,
    active: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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
        if (!cancelled) setError(cause instanceof Error ? cause.message : "The automation workspace could not load.");
      } finally {
        if (!cancelled) setLoading(false);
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
        body: JSON.stringify({ decision, reason: decisionNotes[jobId]?.trim() || undefined }),
      });
      await readResponse(response);
      setDecisionNotes((current) => ({ ...current, [jobId]: "" }));
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The approval decision could not be saved.");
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
      setError(cause instanceof Error ? cause.message : "The access change could not be saved.");
    } finally {
      setBusy(null);
    }
  }

  async function createUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("new-user");
    setError(null);
    const identity =
      identityProvider === "google"
        ? { provider: identityProvider, googleSubject: newUser.stableId }
        : { provider: identityProvider, entraObjectId: newUser.stableId };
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
      setError(cause instanceof Error ? cause.message : "The authorized identity could not be added.");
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
        <p
          className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
      {loading && (
        <p className="text-sm text-muted-foreground" role="status">
          Loading approval requests, access records, and audit history…
        </p>
      )}

      <section id="approval-requests" className="scroll-mt-24">
        <Card>
          <CardHeader>
            <p className="text-sm font-medium text-primary">Super Admin review</p>
            <CardTitle>Approval requests</CardTitle>
            <CardDescription>Review each employee, account, service, and operation before deciding.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {jobs.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                No requests are waiting for approval.
              </p>
            ) : (
              jobs.map((job) => {
                const isRequester = job.requesterId === currentUserId;
                const supported = isSupportedAutomationJobType(job.jobType);
                const requiresWindowsLabPreapproval = job.executionMode === "WINDOWS_LAB";
                const details = automationPayloadPresentation(job.jobType, job.payload);
                return (
                  <article key={job.id} className="space-y-4 rounded-xl border p-4 sm:p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold">{formatJobType(job.jobType)}</h3>
                          <Badge variant="secondary">{formatAutomationStatus(job.status)}</Badge>
                          <Badge variant={job.executionMode === "SIMULATION_ONLY" ? "outline" : "destructive"}>
                            {formatExecutionMode(job.executionMode)}
                          </Badge>
                        </div>
                        <p className="break-words text-sm text-muted-foreground">
                          Submitted by <span className="font-medium text-foreground">{job.requesterDisplayName}</span> (
                          {job.requesterEmail})
                          <span className="block sm:inline"> · {new Date(job.createdAt).toLocaleString()}</span>
                        </p>
                      </div>
                    </div>

                    <dl className="grid gap-3 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-2">
                      <SummaryValue label="Employee" value={details.employeeName ?? "Not specified"} />
                      <SummaryValue label="Department" value={details.department ?? "Not specified"} />
                      <SummaryValue label="Requested account" value={details.account ?? "Not applicable"} />
                      <SummaryValue label="Groups and permissions" value={details.groupPermissionSummary} />
                    </dl>
                    <div>
                      <h4 className="text-sm font-semibold">Operations requested</h4>
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {details.operations.map((operation) => (
                          <li key={operation} className="rounded-md border bg-background px-2.5 py-1.5 text-sm">
                            {operation}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold">All submitted details</h4>
                      <dl className="mt-2 grid gap-x-5 gap-y-2 rounded-lg border p-3 text-sm sm:grid-cols-2">
                        {details.fields.map((field, index) => (
                          <div key={`${field.label}-${index}`} className="min-w-0">
                            <dt className="text-xs text-muted-foreground">{field.label}</dt>
                            <dd className="break-words">{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    {isRequester && (
                      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-950">
                        A different active Super Admin must decide this request.
                      </p>
                    )}
                    {!supported && (
                      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-950">
                        No worker supports this request yet. Approval is disabled; reject it to close the request.
                      </p>
                    )}
                    {requiresWindowsLabPreapproval && (
                      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-950">
                        WindowsLab jobs can be created only through an approved one-use preapproval. This legacy request
                        cannot be approved or rejected from the standard job queue.
                      </p>
                    )}
                    {job.executionMode === "SIMULATION_ONLY" ? (
                      <p className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
                        Simulation only. Approving this request will not change Active Directory, Exchange, ID Flow, or
                        a printer.
                      </p>
                    ) : (
                      <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                        Windows lab execution may change connected systems. Approve only the listed operations.
                      </p>
                    )}

                    <details className="rounded-lg border px-3 py-2 text-sm">
                      <summary className="cursor-pointer font-medium">Technical details (JSON)</summary>
                      <pre className="mt-3 max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs">
                        {JSON.stringify(job.payload, null, 2)}
                      </pre>
                    </details>

                    <div className="grid gap-3 border-t pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                      <label className="grid gap-2 text-sm">
                        Decision note (optional)
                        <Input
                          maxLength={500}
                          value={decisionNotes[job.id] ?? ""}
                          placeholder="Optional reason for this decision"
                          onChange={(event) =>
                            setDecisionNotes((current) => ({ ...current, [job.id]: event.target.value }))
                          }
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          disabled={busy !== null || isRequester || !supported || requiresWindowsLabPreapproval}
                          onClick={() => void decide(job.id, "APPROVED")}
                        >
                          {busy === job.id ? "Saving…" : "Approve request"}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy !== null || isRequester || requiresWindowsLabPreapproval}
                          onClick={() => void decide(job.id, "REJECTED")}
                        >
                          Reject request
                        </Button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </CardContent>
        </Card>
      </section>

      <section id="authorized-users" className="scroll-mt-24">
        <Card>
          <CardHeader>
            <p className="text-sm font-medium text-primary">Super Admin access control</p>
            <CardTitle>Authorized application users</CardTitle>
            <CardDescription>
              Only the configured identity provider is accepted. Email is contact information; sign-in is matched by the
              stable provider ID.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
              onSubmit={(event) => void createUser(event)}
            >
              <p className="sm:col-span-2 text-sm font-semibold">Add an authorized identity</p>
              <label className="grid gap-2 text-sm">
                {identityProvider === "google" ? "Google account subject" : "Microsoft Entra object ID"}
                <Input
                  required
                  maxLength={identityProvider === "google" ? 512 : 36}
                  value={newUser.stableId}
                  placeholder={identityProvider === "google" ? "Verified Google subject" : "Verified Entra object ID"}
                  onChange={(event) => setNewUser((current) => ({ ...current, stableId: event.target.value }))}
                />
              </label>
              <label className="grid gap-2 text-sm">
                Display name
                <Input
                  required
                  maxLength={200}
                  value={newUser.displayName}
                  placeholder="Staff member name"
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
                  placeholder="name@thelatincenter.org"
                  onChange={(event) => setNewUser((current) => ({ ...current, email: event.target.value }))}
                />
              </label>
              <label className="grid gap-2 text-sm">
                Legacy ticket user ID (optional)
                <Input
                  maxLength={256}
                  value={newUser.legacyEmployeeUid}
                  placeholder="Existing ticket user ID"
                  onChange={(event) => setNewUser((current) => ({ ...current, legacyEmployeeUid: event.target.value }))}
                />
              </label>
              <label className="grid gap-2 text-sm">
                Automation role
                <select
                  className="h-11 rounded-md border bg-background px-3"
                  value={newUser.role}
                  onChange={(event) => setNewUser((current) => ({ ...current, role: event.target.value as Role }))}
                >
                  <option value="TECHNICIAN">Technician</option>
                  <option value="ADMIN">Admin</option>
                  <option value="SUPER_ADMIN">Super Admin</option>
                </select>
              </label>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={newUser.active}
                  onChange={(event) => setNewUser((current) => ({ ...current, active: event.target.checked }))}
                />
                Allow sign-in immediately
              </label>
              <Button className="sm:col-span-2 sm:justify-self-start" type="submit" disabled={busy !== null}>
                {busy === "new-user" ? "Adding…" : "Add authorized user"}
              </Button>
            </form>

            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[620px] text-left text-sm">
                <caption className="sr-only">Authorized users and automation roles</caption>
                <thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-3">
                      User
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Role
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Sign-in
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {users.map((user) => (
                    <tr key={user.id}>
                      <th scope="row" className="max-w-72 px-3 py-3 font-medium">
                        <span className="block truncate">{user.displayName}</span>
                        <span className="block truncate text-xs font-normal text-muted-foreground">{user.email}</span>
                      </th>
                      <td className="px-3 py-3">
                        <select
                          aria-label={`Automation role for ${user.email}`}
                          className="h-10 rounded-md border bg-background px-2"
                          value={user.role}
                          disabled={user.id === currentUserId}
                          onChange={(event) =>
                            setUsers((current) =>
                              current.map((item) =>
                                item.id === user.id ? { ...item, role: event.target.value as Role } : item,
                              ),
                            )
                          }
                        >
                          <option value="TECHNICIAN">Technician</option>
                          <option value="ADMIN">Admin</option>
                          <option value="SUPER_ADMIN">Super Admin</option>
                        </select>
                      </td>
                      <td className="px-3 py-3">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={user.active}
                            disabled={user.id === currentUserId}
                            onChange={(event) =>
                              setUsers((current) =>
                                current.map((item) =>
                                  item.id === user.id ? { ...item, active: event.target.checked } : item,
                                ),
                              )
                            }
                          />
                          <span>{user.active ? "Active" : "Inactive"}</span>
                        </label>
                      </td>
                      <td className="px-3 py-3">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy !== null || user.id === currentUserId}
                          onClick={() => void saveUser(user)}
                        >
                          {busy === user.id ? "Saving…" : "Save changes"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {users.length === 0 && !loading && (
              <p className="text-sm text-muted-foreground">No authorized application users were returned.</p>
            )}
          </CardContent>
        </Card>
      </section>

      <section id="audit-logs" className="scroll-mt-24">
        <Card>
          <CardHeader>
            <p className="text-sm font-medium text-primary">Administrative record</p>
            <CardTitle>Audit log</CardTitle>
            <CardDescription>Newest events first. Up to 100 events are shown per page.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {events.length === 0 && !loading ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                No audit events were returned.
              </p>
            ) : (
              events.map((event) => (
                <article key={event.id} className="rounded-lg border p-3 sm:p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="font-medium">{formatAutomationEvent(event.eventType)}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {event.actorDisplayName ?? "System"} · {new Date(event.occurredAt).toLocaleString()}
                      </p>
                    </div>
                    {event.jobId && (
                      <Badge variant="outline" title={`Request ID ${event.jobId}`}>
                        Request {event.jobId.slice(0, 8)}
                      </Badge>
                    )}
                  </div>
                  {Object.keys(event.details).length > 0 && (
                    <>
                      <dl className="mt-3 grid gap-x-5 gap-y-2 border-t pt-3 text-sm sm:grid-cols-2">
                        {formatAutomationFields(event.details).map((field, index) => (
                          <div key={`${field.label}-${index}`} className="min-w-0">
                            <dt className="text-xs text-muted-foreground">{field.label}</dt>
                            <dd className="break-words">{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                      <details className="mt-3 rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer font-medium">Technical details (JSON)</summary>
                        <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted p-3 text-xs">
                          {JSON.stringify(event.details, null, 2)}
                        </pre>
                      </details>
                    </>
                  )}
                </article>
              ))
            )}
            {auditCursor && (
              <Button variant="outline" disabled={busy !== null} onClick={() => void loadOlderAudit()}>
                {busy === "audit" ? "Loading…" : "Load older events"}
              </Button>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function SummaryValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{value}</dd>
    </div>
  );
}
