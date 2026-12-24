"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Preapproval = {
  id: string;
  jobType: "AD_ACCOUNT_CREATE";
  status: "PENDING" | "APPROVED" | "REJECTED" | "CONSUMED" | "EXPIRED";
  requesterId: string;
  requesterEmail: string;
  requesterDisplayName: string;
  requiredApproverId: string;
  approverId: string | null;
  approverDisplayName: string | null;
  payload: Record<string, unknown>;
  payloadSha256: string;
  target: Record<string, unknown>;
  targetSha256: string;
  windowStartsAt: string;
  windowEndsAt: string;
  requestedAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  consumedJobId: string | null;
  jobStatus: string | null;
};

type Readiness = { mode: string; canRequest: boolean; canActivate: boolean; reason: string | null };
type ReadResponse = { readiness: Readiness; preapprovals: Preapproval[] };

async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(typeof body?.error === "string" ? body.error : "The request could not be completed.");
  }
  return response.json() as Promise<T>;
}

function formatUtc(value: string): string {
  return (
    new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(value)) + " UTC"
  );
}

function endAfterThirtyMinutes(start: string): string | null {
  const date = new Date(start);
  if (!Number.isFinite(date.getTime())) return null;
  return new Date(date.getTime() + 30 * 60 * 1000).toISOString();
}

export function WindowsLabPreapprovalPanel({ currentUserId }: { currentUserId: string }) {
  const [preapprovals, setPreapprovals] = useState<Preapproval[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [windowStartsAt, setWindowStartsAt] = useState("2026-12-28T23:00:00.000Z");
  const [reviewed, setReviewed] = useState<Record<string, boolean>>({});
  const [activationChecks, setActivationChecks] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const windowEndsAt = useMemo(() => endAfterThirtyMinutes(windowStartsAt), [windowStartsAt]);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const result = await fetch("/api/automation/windowslab/preapprovals", { cache: "no-store" }).then((response) =>
          readResponse<ReadResponse>(response),
        );
        if (current) {
          setPreapprovals(result.preapprovals);
          setReadiness(result.readiness);
          setError(null);
        }
      } catch (cause) {
        if (current)
          setError(cause instanceof Error ? cause.message : "WindowsLab approval status could not be loaded.");
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [refreshKey]);

  async function requestApproval(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("request");
    setError(null);
    try {
      await readResponse<Preapproval>(
        await fetch("/api/automation/windowslab/preapprovals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ windowStartsAt }),
        }),
      );
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The preapproval request could not be saved.");
    } finally {
      setBusy(null);
    }
  }

  async function decide(id: string, decision: "APPROVED" | "REJECTED") {
    setBusy(id);
    setError(null);
    try {
      await readResponse<Preapproval>(
        await fetch(`/api/automation/windowslab/preapprovals/${id}/decision`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        }),
      );
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The preapproval decision could not be saved.");
    } finally {
      setBusy(null);
    }
  }

  async function activate(id: string) {
    setBusy(id);
    setError(null);
    try {
      const job = await readResponse<{ id: string; status: string }>(
        await fetch(`/api/automation/windowslab/preapprovals/${id}/activate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
      );
      setError(
        `The one-use approval is consumed. Job ${job.id} is ${job.status}; restore Preview to Simulation after this test.`,
      );
      setActivationChecks((current) => ({ ...current, [id]: false }));
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The approved test could not be activated.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="windowslab-preapproval" className="scroll-mt-24">
      <Card>
        <CardHeader>
          <p className="text-sm font-medium text-primary">Approval first · exact test only</p>
          <CardTitle>WindowsLab one-use preapproval</CardTitle>
          <CardDescription>
            Dominic must approve this immutable account, Preview target, and 30-minute UTC window before an operator can
            switch the Preview to WindowsLab or create a job. Approval alone creates no job.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <p
              className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="rounded-lg border p-3 text-sm" role="status">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">Current mode:</span>
              <Badge variant={readiness?.mode === "WindowsLab" ? "destructive" : "outline"}>
                {readiness?.mode ?? "Checking"}
              </Badge>
              {readiness?.reason && <span className="text-muted-foreground">{readiness.reason}</span>}
            </div>
            <p className="mt-2 text-muted-foreground">
              The request path is available only on the verified LACC Preview in Simulation. Activation is available
              only on that same project, branch, commit, and Neon target while its exact approved window is open.
            </p>
          </div>

          <form className="grid gap-3 rounded-xl border p-4" onSubmit={(event) => void requestApproval(event)}>
            <h3 className="font-semibold">Request Dominic’s review</h3>
            <p className="text-sm text-muted-foreground">
              The server supplies the fixed synthetic account and target details. Choose the UTC start; the window is
              exactly 30 minutes.
            </p>
            <label className="grid gap-2 text-sm">
              Maintenance window starts at (UTC, ISO 8601)
              <Input
                required
                pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z"
                value={windowStartsAt}
                onChange={(event) => setWindowStartsAt(event.target.value)}
                aria-describedby="windowslab-window-end"
              />
            </label>
            <p id="windowslab-window-end" className="text-sm text-muted-foreground">
              Ends: {windowEndsAt ? formatUtc(windowEndsAt) : "Enter a valid UTC timestamp."}
            </p>
            <Button type="submit" disabled={!readiness?.canRequest || busy !== null || !windowEndsAt}>
              {busy === "request" ? "Saving request…" : "Request Dominic’s approval"}
            </Button>
          </form>

          <div className="rounded-lg border bg-muted/30 p-4 text-sm">
            <h3 className="font-semibold">Fixed test scope</h3>
            <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
              <Value label="Synthetic account" value="Taylor Example · examplet" />
              <Value label="UPN" value="taylor@thelatincenter.org" />
              <Value label="Email fixture" value="texample@example.test" />
              <Value label="Department · title" value="IT · Technician" />
              <Value label="Preview" value="LACC `feature/automation-integration`" />
              <Value label="Database" value="lacc-unified-preview · feature-automation-integration · neondb" />
              <Value label="Directory target" value="LACCDC03 · OU=Automation-Lab,DC=thelatincenter,DC=org" />
              <Value label="Account state" value="Disabled; no password; no group assignments" />
              <Value label="Other integrations" value="Exchange Fake; ID Flow and Feenics disabled" />
            </dl>
          </div>

          <div className="space-y-3">
            <h3 className="font-semibold">Approval records</h3>
            {preapprovals.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                No preapproval requests are recorded.
              </p>
            ) : (
              preapprovals.map((item) => {
                const canDecide = item.status === "PENDING" && item.requiredApproverId === currentUserId;
                const canActivate = item.status === "APPROVED" && readiness?.canActivate;
                const target = item.target as {
                  projectId?: string;
                  gitRef?: string;
                  commitSha?: string;
                  databaseTarget?: string;
                };
                return (
                  <article key={item.id} className="space-y-3 rounded-xl border p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          item.status === "APPROVED"
                            ? "secondary"
                            : item.status === "CONSUMED"
                              ? "destructive"
                              : "outline"
                        }
                      >
                        {item.status}
                      </Badge>
                      <span className="break-all font-mono text-xs">{item.id}</span>
                    </div>
                    <dl className="grid gap-2 text-sm sm:grid-cols-2">
                      <Value label="Requester" value={`${item.requesterDisplayName} (${item.requesterEmail})`} />
                      <Value label="Required approver" value="Dominic Parrish · active Super Admin record required" />
                      <Value
                        label="Window"
                        value={`${formatUtc(item.windowStartsAt)} – ${formatUtc(item.windowEndsAt)}`}
                      />
                      <Value
                        label="Preview target"
                        value={`Project ${target.projectId ?? "unknown"} · ${target.gitRef ?? "unknown"} · ${target.commitSha ?? "unknown"}`}
                      />
                      <Value label="Database binding" value={target.databaseTarget ?? "unknown"} />
                      <Value label="Payload SHA-256" value={item.payloadSha256} />
                      <Value label="Target SHA-256" value={item.targetSha256} />
                      {item.consumedJobId && (
                        <Value
                          label="Consumed by job"
                          value={`${item.consumedJobId} · ${item.jobStatus ?? "unknown"}`}
                        />
                      )}
                    </dl>
                    <details className="rounded-lg border px-3 py-2 text-sm">
                      <summary className="cursor-pointer font-medium">Full approved account and target details</summary>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <pre className="overflow-auto rounded-md bg-muted p-3 text-xs">
                          {JSON.stringify(item.payload, null, 2)}
                        </pre>
                        <pre className="overflow-auto rounded-md bg-muted p-3 text-xs">
                          {JSON.stringify(item.target, null, 2)}
                        </pre>
                      </div>
                    </details>
                    {canDecide && (
                      <div className="space-y-2 border-t pt-3">
                        <label className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={reviewed[item.id] ?? false}
                            onChange={(event) =>
                              setReviewed((current) => ({ ...current, [item.id]: event.target.checked }))
                            }
                            className="mt-1 size-4 accent-primary"
                          />
                          <span>
                            I reviewed the exact synthetic account, disabled/no-groups scope, Preview target, and UTC
                            window above.
                          </span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            disabled={!reviewed[item.id] || busy !== null}
                            onClick={() => void decide(item.id, "APPROVED")}
                          >
                            Approve exact test
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy !== null}
                            onClick={() => void decide(item.id, "REJECTED")}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    )}
                    {item.status === "PENDING" && !canDecide && (
                      <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                        Waiting for Dominic’s approval. No job exists and no worker can claim this request.
                      </p>
                    )}
                    {item.status === "APPROVED" && !readiness?.canActivate && (
                      <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                        Approved, but paused. The authorized operator must first confirm availability and rollback, stop
                        LACC04, and switch only this Preview branch to WindowsLab for the approved window.
                      </p>
                    )}
                    {canActivate && (
                      <div className="space-y-2 border-t pt-3">
                        <label className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={activationChecks[item.id] ?? false}
                            onChange={(event) =>
                              setActivationChecks((current) => ({ ...current, [item.id]: event.target.checked }))
                            }
                            className="mt-1 size-4 accent-primary"
                          />
                          <span>
                            Dominic and the LACC04 administrator confirmed availability; the worker is stopped and its
                            WindowsLab registration is inactive; the rollback snapshot is ready; its only capability is
                            AD_ACCOUNT_CREATE; its group list is empty; account creation is disabled; Exchange is Fake;
                            and ID Flow/Feenics are off.
                          </span>
                        </label>
                        <Button
                          type="button"
                          disabled={!activationChecks[item.id] || busy !== null}
                          onClick={() => void activate(item.id)}
                        >
                          Activate one-use approved test
                        </Button>
                      </div>
                    )}
                    {item.status === "CONSUMED" && (
                      <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                        This approval cannot be reused. Restore the Preview and worker to Simulation after the test and
                        verify health before the window ends.
                      </p>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function Value({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
