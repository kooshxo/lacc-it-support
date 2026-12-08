import { redirect } from "next/navigation";
import { AutomationConsole } from "@/components/automation-console";
import { AutomationRequest } from "@/components/automation-request";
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
      <div>
        <h1 className="text-3xl font-semibold">Automation</h1>
        <p className="mt-2 text-muted-foreground">
          Requests run according to your role. Employee onboarding combines only the operations you select.
        </p>
      </div>
      {process.env.LOCAL_FIXTURE_ROLE && !process.env.VERCEL_ENV && process.env.NODE_ENV !== "production" && (
        <p className="rounded-md border p-3 text-sm">
          SIMULATION ONLY — local synthetic data. No directory, mailbox, cardholder or printer changes occur.
        </p>
      )}
      <AutomationRequest
        windowsLab={process.env.AUTOMATION_EXECUTION_MODE === "WindowsLab"}
        windowsLabIdFlowEnabled={
          process.env.AUTOMATION_EXECUTION_MODE === "WindowsLab" &&
          process.env.AUTOMATION_IDFLOW_ENABLED === "true" &&
          process.env.VERCEL_ENV !== "production"
        }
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
      {employee.role === "SUPER_ADMIN" && <AutomationConsole currentUserId={employee.applicationUserId} />}
    </div>
  );
}
