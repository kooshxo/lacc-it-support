import { redirect } from "next/navigation";
import { AutomationConsole } from "@/components/automation-console";
import { AutomationRequest } from "@/components/automation-request";
import { WindowsLabPreapprovalPanel } from "@/components/windowslab-preapproval-panel";
import { requireAgent } from "@/lib/authz";
import { canSubmitProvisioningJobs } from "@/lib/domain/automation-authorization";
import { getOnboardingRequest } from "@/lib/sql/it-operations";
import { onboardingAutomationEmployee } from "@/lib/onboarding-automation";

export default async function AutomationPage({
  searchParams,
}: {
  searchParams: Promise<{ onboardingRequestId?: string }>;
}) {
  const employee = await requireAgent();
  if (!employee.applicationUserId) redirect("/access-denied");
  const { onboardingRequestId } = await searchParams;
  const source =
    onboardingRequestId && employee.role !== "TECHNICIAN" ? await getOnboardingRequest(onboardingRequestId) : null;
  if (onboardingRequestId && !source) redirect("/it/onboarding");
  const reusedEmployee = source
    ? onboardingAutomationEmployee(source, { samAccountName: "", department: "", title: "" })
    : null;
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-sm font-medium text-primary">IT operations</p>
        <h1 className="text-3xl font-semibold tracking-tight">Provisioning and approvals</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Submit employee setup and service requests, track their progress, and review access and decisions when your
          role permits.
        </p>
      </header>
      <div className="rounded-lg border bg-card p-3 text-sm" role="status">
        {process.env.AUTOMATION_EXECUTION_MODE === "WindowsLab" ? (
          <>
            <span className="font-semibold">Windows lab:</span> approved requests may affect connected systems.
          </>
        ) : (
          <>
            <span className="font-semibold">Simulation only:</span> requests do not make changes to connected systems.
          </>
        )}
      </div>
      <nav aria-label="Provisioning workspace sections" className="flex flex-wrap gap-2 rounded-xl border bg-card p-3">
        {canSubmitProvisioningJobs(employee) && <WorkspaceLink href="#new-request">New employee setup</WorkspaceLink>}
        <WorkspaceLink href="#request-status">Track a request</WorkspaceLink>
        {(employee.role === "ADMIN" || employee.role === "SUPER_ADMIN") && (
          <WorkspaceLink href="#windowslab-preapproval">WindowsLab preapproval</WorkspaceLink>
        )}
        {employee.role === "SUPER_ADMIN" && (
          <>
            <WorkspaceLink href="#approval-requests">Approval requests</WorkspaceLink>
            <WorkspaceLink href="#authorized-users">Authorized users</WorkspaceLink>
            <WorkspaceLink href="#audit-logs">Audit log</WorkspaceLink>
          </>
        )}
      </nav>
      {process.env.LOCAL_FIXTURE_ROLE && !process.env.VERCEL_ENV && process.env.NODE_ENV !== "production" && (
        <p className="rounded-md border p-3 text-sm">
          Local synthetic data is enabled. No directory, Exchange, ID Flow, or printer changes occur.
        </p>
      )}
      <section id="employee-requests" className="scroll-mt-24">
        <h2 className="sr-only">Employee onboarding and service requests</h2>
        <AutomationRequest
          windowsLab={process.env.AUTOMATION_EXECUTION_MODE === "WindowsLab"}
          windowsLabIdFlowEnabled={
            process.env.AUTOMATION_EXECUTION_MODE === "WindowsLab" &&
            process.env.AUTOMATION_IDFLOW_ENABLED === "true" &&
            process.env.VERCEL_ENV !== "production"
          }
          upnSuffix={process.env.AUTOMATION_UPN_SUFFIX ?? ""}
          maySubmit={canSubmitProvisioningJobs(employee)}
          role={employee.role}
          sourceRequest={
            source && reusedEmployee
              ? {
                  id: source.id,
                  givenName: reusedEmployee.givenName,
                  surname: reusedEmployee.surname,
                  email: reusedEmployee.email,
                }
              : undefined
          }
        />
      </section>
      {(employee.role === "ADMIN" || employee.role === "SUPER_ADMIN") && (
        <WindowsLabPreapprovalPanel currentUserId={employee.applicationUserId} />
      )}
      {employee.role === "SUPER_ADMIN" && (
        <AutomationConsole
          currentUserId={employee.applicationUserId}
          identityProvider={process.env.AUTH_PROVIDER === "microsoft-entra-id" ? "microsoft-entra-id" : "google"}
        />
      )}
    </div>
  );
}

function WorkspaceLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      className="inline-flex min-h-10 items-center rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={href}
    >
      {children}
    </a>
  );
}
