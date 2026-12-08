"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { canExecuteOperation } from "@/lib/domain/automation-authorization";
import type { Employee } from "@/lib/domain/models";

const operations = [
  ["EMPLOYEE_ONBOARDING", "Employee onboarding"],
  ["AD_ACCOUNT_CREATE", "Directory account"],
  ["EXCHANGE_MAILBOX_ENABLE", "Mailbox"],
  ["IDFLOW_CARDHOLDER_CREATE", "Cardholder"],
  ["IDFLOW_BADGE_PRINT", "Badge print"],
] as const;

export function AutomationRequest({
  maySubmit,
  role,
  windowsLab = false,
  windowsLabIdFlowEnabled = false,
  sourceRequest,
}: {
  maySubmit: boolean;
  role: Employee["role"];
  windowsLab?: boolean;
  windowsLabIdFlowEnabled?: boolean;
  sourceRequest?: { id: string; givenName: string; surname: string; email: string };
}) {
  const pendingSubmission = useRef<{ body: string; key: string } | null>(null);
  const [operation, setOperation] = useState<string>("EMPLOYEE_ONBOARDING");
  const [jobId, setJobId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [createCardholder, setCreateCardholder] = useState(!windowsLab);
  const [printBadge, setPrintBadge] = useState(!windowsLab);
  const employeeFields = operation === "EMPLOYEE_ONBOARDING" || operation === "AD_ACCOUNT_CREATE";
  const canCreateDirectoryAccount = canExecuteOperation(role, "AD_ACCOUNT_CREATE");
  const canCreateMailbox = canExecuteOperation(role, "EXCHANGE_MAILBOX_ENABLE");

  async function readStatus(response: Response) {
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
    setJobId(body.id);
    setMessage(`${body.id} · ${body.status} · ${body.executionMode}`);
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
    setMessage("");
    try {
      await readStatus(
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
      await readStatus(await fetch(`/api/automation/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The status could not be read.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {maySubmit && (
        <Card>
          <CardHeader>
            <CardTitle>New provisioning request</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-4 text-sm text-muted-foreground">
              Employee onboarding combines only the operations you select. Each operation is checked against your role
              separately.
            </p>
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm sm:col-span-2">
                Operation
                <select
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
                <Field label="Staff name" name="staffName" maxLength={255} />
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
                <p className="text-sm text-muted-foreground sm:col-span-2">
                  This environment runs in WindowsLab mode. Cardholder requests require separate Super Admin approval;
                  badge printing is unavailable.
                </p>
              )}
              {operation === "EMPLOYEE_ONBOARDING" && (
                <div className="space-y-3 sm:col-span-2">
                  {canCreateDirectoryAccount && (
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="adAccount" defaultChecked />
                      Create directory account
                    </label>
                  )}
                  {canCreateMailbox && (
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="mailbox" defaultChecked />
                      Create mailbox
                    </label>
                  )}
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="cardholder"
                      checked={createCardholder}
                      onChange={(event) => {
                        setCreateCardholder(event.target.checked);
                        if (!event.target.checked) setPrintBadge(false);
                      }}
                      disabled={windowsLab}
                    />
                    Create cardholder
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="printBadge"
                      checked={printBadge}
                      onChange={(event) => setPrintBadge(event.target.checked)}
                      disabled={windowsLab || !createCardholder}
                    />
                    Print badge (requires cardholder creation)
                  </label>
                </div>
              )}
              <Button type="submit" disabled={busy}>
                Submit request
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Job status</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={status} className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 grow gap-2 text-sm">
              Job ID
              <Input
                required
                value={jobId}
                onChange={(event) => setJobId(event.target.value)}
                maxLength={36}
                pattern="[0-9a-fA-F-]{36}"
              />
            </label>
            <Button disabled={busy} type="submit">
              Check status
            </Button>
          </form>
          {message && (
            <p role="status" className="mt-4 break-words text-sm">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {error}
            </p>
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
