"use client";

import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { canExecuteOperation } from "@/lib/domain/automation-authorization";
import {
  formatAutomationResult,
  formatAutomationStatus,
  formatExecutionMode,
  formatJobType,
  formatStepName,
} from "@/lib/automation-presentation";
import type { Employee } from "@/lib/domain/models";

const operations = [
  ["EMPLOYEE_ONBOARDING", "Employee onboarding"],
  ["AD_ACCOUNT_CREATE", "Create Active Directory account"],
  ["EXCHANGE_MAILBOX_ENABLE", "Enable Exchange mailbox"],
  ["IDFLOW_CARDHOLDER_CREATE", "Create ID Flow cardholder"],
  ["IDFLOW_BADGE_PRINT", "Print badge"],
] as const;

type OperationResult = {
  stepKey: string;
  status: string;
  attemptCount: number;
  outcome: Record<string, unknown>;
  updatedAt: string;
};

type JobStatus = {
  id: string;
  jobType: string;
  status: string;
  attemptCount: number;
  createdAt: string;
  executionMode: "SIMULATION_ONLY" | "WINDOWS_LAB";
  operationResults?: OperationResult[];
};

export function AutomationRequest({
  maySubmit,
  role,
  windowsLab = false,
  sourceRequest,
}: {
  maySubmit: boolean;
  role: Employee["role"];
  windowsLab?: boolean;
  sourceRequest?: { id: string; givenName: string; surname: string; email: string };
}) {
  const pendingSubmission = useRef<{ body: string; key: string } | null>(null);
  const [operation, setOperation] = useState<string>("EMPLOYEE_ONBOARDING");
  const [jobId, setJobId] = useState("");
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [createCardholder, setCreateCardholder] = useState(!windowsLab);
  const [printBadge, setPrintBadge] = useState(!windowsLab);
  const employeeFields = operation === "EMPLOYEE_ONBOARDING" || operation === "AD_ACCOUNT_CREATE";
  const canCreateDirectoryAccount = canExecuteOperation(role, "AD_ACCOUNT_CREATE");
  const canCreateMailbox = canExecuteOperation(role, "EXCHANGE_MAILBOX_ENABLE");

  async function readStatus(response: Response): Promise<JobStatus> {
    const body = (await response.json()) as JobStatus | { error?: string };
    if (!response.ok) throw new Error("error" in body ? body.error : "The request could not be completed.");
    const status = body as JobStatus;
    setJobId(status.id);
    setJobStatus(status);
    return status;
  }

  async function refreshStatus(id: string) {
    await readStatus(await fetch(`/api/automation/jobs/${encodeURIComponent(id)}`, { cache: "no-store" }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (key: string) => String(values.get(key) ?? "").trim();
    const employee = {
      givenName: text("givenName"),
      surname: text("surname"),
      displayName: `${text("givenName")} ${text("surname")}`,
      samAccountName: text("accountName"),
      userPrincipalName: text("upn"),
      email: text("upn"),
      department: text("department"),
      title: text("title"),
    };
    const parameters =
      operation === "EMPLOYEE_ONBOARDING"
        ? {
            employee,
            createMailbox: values.has("mailbox"),
            createAdAccount: values.has("adAccount"),
            createCardholder: values.has("cardholder"),
            printBadge: values.has("printBadge"),
          }
        : operation === "AD_ACCOUNT_CREATE"
          ? employee
          : operation === "EXCHANGE_MAILBOX_ENABLE"
            ? { userPrincipalName: text("upn") }
            : operation === "IDFLOW_CARDHOLDER_CREATE"
              ? { staffName: text("staffName"), department: text("department"), title: text("title") }
              : { cardholderId: Number(text("cardholderId")) };
    const body = JSON.stringify({ jobType: operation, parameters });
    if (pendingSubmission.current?.body !== body) pendingSubmission.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      const submitted = await readStatus(
        await fetch("/api/automation/jobs", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": pendingSubmission.current.key,
            ...(sourceRequest ? { "X-Onboarding-Request-ID": sourceRequest.id } : {}),
          },
          body,
        }),
      );
      pendingSubmission.current = null;
      await refreshStatus(submitted.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  async function status(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await refreshStatus(jobId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request status could not be read.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {maySubmit && (
        <Card id="new-request" className="scroll-mt-24">
          <CardHeader>
            <p className="text-sm font-medium text-primary">Employee setup and service requests</p>
            <CardTitle>Start a provisioning request</CardTitle>
            <CardDescription>
              Choose the operations requested. Each operation is checked against your role before it can be queued.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p
              className={`mb-4 rounded-lg border p-3 text-sm ${windowsLab ? "border-amber-300 bg-amber-50 text-amber-950" : "border-emerald-200 bg-emerald-50 text-emerald-950"}`}
              role="status"
            >
              <span className="font-semibold">{windowsLab ? "Windows lab" : "Simulation only"}.</span>{" "}
              {windowsLab
                ? "Requests may affect connected systems. Review every operation before submitting."
                : "No directory, Exchange, ID Flow, or printer changes will occur."}
            </p>
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm sm:col-span-2">
                Request type
                <select
                  className="min-h-11 rounded-md border bg-background px-3"
                  value={operation}
                  onChange={(event) => setOperation(event.target.value)}
                >
                  {operations
                    .filter(([value]) =>
                      value === "EMPLOYEE_ONBOARDING"
                        ? true
                        : canExecuteOperation(role, value) && (!windowsLab || !value.startsWith("IDFLOW_")),
                    )
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
              {employeeFields && (
                <>
                  <Field
                    label="Given name"
                    name="givenName"
                    maxLength={100}
                    defaultValue={sourceRequest?.givenName}
                    readOnly={Boolean(sourceRequest)}
                  />
                  <Field
                    label="Surname"
                    name="surname"
                    maxLength={100}
                    defaultValue={sourceRequest?.surname}
                    readOnly={Boolean(sourceRequest)}
                  />
                  <Field label="Account name" name="accountName" maxLength={20} pattern="[a-zA-Z0-9.-]+" />
                </>
              )}
              {(employeeFields || operation === "EXCHANGE_MAILBOX_ENABLE") && (
                <Field
                  label="User principal name"
                  name="upn"
                  type="email"
                  maxLength={256}
                  defaultValue={sourceRequest?.email}
                  readOnly={Boolean(sourceRequest)}
                />
              )}
              {operation === "IDFLOW_CARDHOLDER_CREATE" && (
                <Field label="Employee name" name="staffName" maxLength={255} />
              )}
              {(employeeFields || operation === "IDFLOW_CARDHOLDER_CREATE") && (
                <>
                  <Field label="Department" name="department" required={false} maxLength={255} />
                  <Field label="Job title" name="title" required={false} maxLength={255} />
                </>
              )}
              {operation === "IDFLOW_BADGE_PRINT" && (
                <Field label="Cardholder ID" name="cardholderId" type="number" min={1} max={2147483647} />
              )}
              {windowsLab && (
                <p className="text-sm text-amber-900 sm:col-span-2">
                  Badge and cardholder operations are unavailable in Windows lab mode.
                </p>
              )}
              {operation === "EMPLOYEE_ONBOARDING" && (
                <fieldset className="grid gap-3 rounded-lg border p-4 sm:col-span-2">
                  <legend className="px-1 text-sm font-semibold">Operations to request</legend>
                  {canCreateDirectoryAccount && (
                    <label className="flex min-h-9 items-start gap-3 text-sm">
                      <input className="mt-1 size-4" type="checkbox" name="adAccount" defaultChecked />
                      <span>Create Active Directory account</span>
                    </label>
                  )}
                  {canCreateMailbox && (
                    <label className="flex min-h-9 items-start gap-3 text-sm">
                      <input className="mt-1 size-4" type="checkbox" name="mailbox" defaultChecked />
                      <span>Enable Exchange mailbox</span>
                    </label>
                  )}
                  <label className="flex min-h-9 items-start gap-3 text-sm">
                    <input
                      className="mt-1 size-4"
                      type="checkbox"
                      name="cardholder"
                      checked={createCardholder}
                      onChange={(event) => {
                        setCreateCardholder(event.target.checked);
                        if (!event.target.checked) setPrintBadge(false);
                      }}
                      disabled={windowsLab}
                    />
                    <span>Create ID Flow cardholder record</span>
                  </label>
                  <label className="flex min-h-9 items-start gap-3 text-sm">
                    <input
                      className="mt-1 size-4"
                      type="checkbox"
                      name="printBadge"
                      checked={printBadge}
                      onChange={(event) => setPrintBadge(event.target.checked)}
                      disabled={windowsLab || !createCardholder}
                    />
                    <span>Print badge (requires cardholder creation)</span>
                  </label>
                </fieldset>
              )}
              <Button type="submit" disabled={busy}>
                {busy ? "Submitting…" : "Submit request"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card id="request-status" className="scroll-mt-24">
        <CardHeader>
          <p className="text-sm font-medium text-primary">Request tracking</p>
          <CardTitle>Track a request</CardTitle>
          <CardDescription>
            Enter the request ID shown after submission to check the latest status and results.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={status} className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 grow gap-2 text-sm">
              Request ID
              <Input
                required
                value={jobId}
                onChange={(event) => setJobId(event.target.value)}
                maxLength={36}
                pattern="[0-9a-fA-F-]{36}"
                autoComplete="off"
              />
            </label>
            <Button disabled={busy} type="submit">
              {busy ? "Checking…" : "Check request"}
            </Button>
          </form>
          {error && (
            <p
              role="alert"
              className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              {error}
            </p>
          )}
          {jobStatus && (
            <div className="mt-5 space-y-4 border-t pt-4" aria-live="polite">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{formatJobType(jobStatus.jobType)}</h3>
                <Badge variant={jobStatus.status === "FAILED" ? "destructive" : "secondary"}>
                  {formatAutomationStatus(jobStatus.status)}
                </Badge>
                <Badge variant={jobStatus.executionMode === "SIMULATION_ONLY" ? "outline" : "destructive"}>
                  {formatExecutionMode(jobStatus.executionMode)}
                </Badge>
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Submitted</dt>
                  <dd>{new Date(jobStatus.createdAt).toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Worker attempts</dt>
                  <dd>{jobStatus.attemptCount}</dd>
                </div>
              </dl>
              {jobStatus.operationResults?.length ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold">Operation results</h4>
                  {jobStatus.operationResults.map((result) => (
                    <article key={result.stepKey} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h5 className="font-medium">{formatStepName(result.stepKey)}</h5>
                        <Badge
                          variant={
                            result.status === "FAILED" || result.status === "MANUAL_RECONCILIATION"
                              ? "destructive"
                              : "outline"
                          }
                        >
                          {formatAutomationStatus(result.status)}
                        </Badge>
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">
                        {Object.keys(result.outcome).length
                          ? formatAutomationResult(result.outcome)
                          : result.status === "PENDING"
                            ? "Waiting for the worker to start this operation."
                            : result.status === "RUNNING"
                              ? "The worker is processing this operation."
                              : "No result details were returned."}
                      </p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Operation results will appear here when the worker reports them.
                </p>
              )}
              <details className="rounded-lg border px-3 py-2 text-sm">
                <summary className="cursor-pointer font-medium">Technical request ID</summary>
                <code className="mt-2 block break-all text-xs text-muted-foreground">{jobStatus.id}</code>
              </details>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, ...props }: { label: string } & React.ComponentProps<typeof Input>) {
  return (
    <label className="grid gap-2 text-sm">
      {label}
      <Input required {...props} />
    </label>
  );
}
