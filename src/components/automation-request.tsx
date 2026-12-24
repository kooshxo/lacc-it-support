"use client";

import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { canExecuteOperation } from "@/lib/domain/automation-authorization";
import { suggestAutomationAccountIdentifiers } from "@/lib/automation-account-identifiers";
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
  upnSuffix = "",
  windowsLabIdFlowEnabled = false,
  sourceRequest,
}: {
  maySubmit: boolean;
  role: Employee["role"];
  windowsLab?: boolean;
  upnSuffix?: string;
  windowsLabIdFlowEnabled?: boolean;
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
  const [givenName, setGivenName] = useState(sourceRequest?.givenName ?? "");
  const [surname, setSurname] = useState(sourceRequest?.surname ?? "");
  const [identifiers, setIdentifiers] = useState(() =>
    suggestAutomationAccountIdentifiers(sourceRequest?.givenName ?? "", sourceRequest?.surname ?? "", upnSuffix),
  );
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
      email: text("email"),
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
      {maySubmit && windowsLab && (
        <Card id="new-request" className="scroll-mt-24">
          <CardHeader>
            <p className="text-sm font-medium text-primary">WindowsLab is gated</p>
            <CardTitle>Direct job submission is unavailable</CardTitle>
            <CardDescription>
              A WindowsLab request must use the one-use preapproval for the exact synthetic AD account, Preview target,
              and maintenance window. Approval is recorded before the Preview mode is changed.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
      {maySubmit && !windowsLab && (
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
              <div className="grid gap-2 text-sm sm:col-span-2">
                <label htmlFor="automation-request-type">Request type</label>
                <select
                  id="automation-request-type"
                  aria-describedby="automation-request-type-hint"
                  className="min-h-11 rounded-md border bg-background px-3"
                  value={operation}
                  onChange={(event) => setOperation(event.target.value)}
                >
                  {operations
                    .filter(([value]) =>
                      value === "EMPLOYEE_ONBOARDING"
                        ? true
                        : canExecuteOperation(role, value) &&
                          (!windowsLab || (value === "IDFLOW_CARDHOLDER_CREATE" && windowsLabIdFlowEnabled)),
                    )
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </select>
                <span id="automation-request-type-hint" className="text-xs text-muted-foreground">
                  Choose employee setup or a single service request. The requested operations appear below.
                </span>
              </div>
              {employeeFields && (
                <>
                  <Field
                    label="Given name"
                    name="givenName"
                    maxLength={100}
                    placeholder="Jonathan"
                    hint="Enter the employee’s first name."
                    value={givenName}
                    onChange={(event) => {
                      const nextGivenName = event.target.value;
                      setGivenName(nextGivenName);
                      setIdentifiers(suggestAutomationAccountIdentifiers(nextGivenName, surname, upnSuffix));
                    }}
                    readOnly={Boolean(sourceRequest)}
                  />
                  <Field
                    label="Surname"
                    name="surname"
                    maxLength={100}
                    placeholder="Moratin de la Cruz"
                    hint="Enter the full surname. The first surname is used to suggest account identifiers."
                    value={surname}
                    onChange={(event) => {
                      const nextSurname = event.target.value;
                      setSurname(nextSurname);
                      setIdentifiers(suggestAutomationAccountIdentifiers(givenName, nextSurname, upnSuffix));
                    }}
                    readOnly={Boolean(sourceRequest)}
                  />
                  <Field
                    label="Suggested username"
                    name="accountName"
                    maxLength={20}
                    pattern="[a-zA-Z0-9.-]+"
                    value={identifiers.samAccountName}
                    placeholder="moratinj"
                    hint="Suggested from the first surname and first initial. If AD reports a conflict, confirm an alternative with IT and submit a new request."
                    onChange={(event) =>
                      setIdentifiers((current) => ({ ...current, samAccountName: event.target.value }))
                    }
                  />
                  <Field
                    label="LACC work email"
                    name="email"
                    type="email"
                    maxLength={254}
                    value={sourceRequest?.email ?? identifiers.email}
                    placeholder="jmoratin@thelatincenter.org"
                    hint="Suggested from the first initial and first surname."
                    readOnly
                  />
                </>
              )}
              {(employeeFields || operation === "EXCHANGE_MAILBOX_ENABLE") && (
                <Field
                  label="User principal name"
                  name="upn"
                  type="email"
                  maxLength={256}
                  value={sourceRequest?.email ?? identifiers.userPrincipalName}
                  placeholder={upnSuffix ? "jmoratin@approved-domain" : "Waiting for the approved directory suffix"}
                  hint={
                    sourceRequest
                      ? "Reusing the email address from the existing onboarding request."
                      : upnSuffix
                        ? "Generated using the approved directory suffix."
                        : "The directory suffix must be confirmed by an administrator. Enter the approved UPN; do not guess."
                  }
                  onChange={(event) =>
                    setIdentifiers((current) => ({ ...current, userPrincipalName: event.target.value }))
                  }
                  readOnly={Boolean(sourceRequest)}
                />
              )}
              {operation === "IDFLOW_CARDHOLDER_CREATE" && (
                <Field
                  label="Employee name"
                  name="staffName"
                  maxLength={255}
                  placeholder="Jonathan Moratin de la Cruz"
                  hint="Enter the employee’s full name as it should appear on the badge."
                />
              )}
              {(employeeFields || operation === "IDFLOW_CARDHOLDER_CREATE") && (
                <>
                  <Field
                    label="Department"
                    name="department"
                    required={false}
                    maxLength={255}
                    placeholder="Human Resources"
                    hint="Use the department name supplied by HR."
                  />
                  <Field
                    label="Job title"
                    name="title"
                    required={false}
                    maxLength={255}
                    placeholder="Administrative Assistant"
                    hint="Use the job title supplied by HR."
                  />
                </>
              )}
              {operation === "IDFLOW_BADGE_PRINT" && (
                <Field
                  label="Cardholder ID"
                  name="cardholderId"
                  type="number"
                  min={1}
                  max={2147483647}
                  placeholder="Assigned after cardholder creation"
                  hint="Use the ID assigned by the badge system. It is not an employee ID."
                />
              )}
              {windowsLab && (
                <p className="text-sm text-amber-900 sm:col-span-2">
                  WindowsLab cardholder requests require separate Super Admin approval; badge printing is unavailable.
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
                placeholder="Request ID from the confirmation above"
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

function Field({ label, hint, ...props }: { label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  const id = props.id ?? props.name;
  const hintId = hint && id ? `${id}-hint` : undefined;
  return (
    <div className="grid gap-2 text-sm">
      <label htmlFor={id}>{label}</label>
      <Input id={id} aria-describedby={hintId} required {...props} />
      {hint && (
        <span id={hintId} className="text-xs leading-5 text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  );
}
