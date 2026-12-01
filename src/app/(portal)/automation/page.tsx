import { redirect } from "next/navigation";
import { AutomationConsole } from "@/components/automation-console";
import { AutomationRequest } from "@/components/automation-request";
import { requireAgent } from "@/lib/authz";
import { canSubmitProvisioningJobs } from "@/lib/domain/automation-authorization";

export default async function AutomationPage() {
  const employee = await requireAgent();
  if (!employee.applicationUserId) redirect("/access-denied");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold">Automation</h1>
        <p className="mt-2 text-muted-foreground">Provisioning requests require approval by a different Super Admin.</p>
      </div>
      {process.env.LOCAL_FIXTURE_ROLE && !process.env.VERCEL_ENV && process.env.NODE_ENV !== "production" && (
        <p className="rounded-md border p-3 text-sm">
          SIMULATION ONLY — local synthetic data. No directory, mailbox, cardholder or printer changes occur.
        </p>
      )}
      <AutomationRequest maySubmit={canSubmitProvisioningJobs(employee)} />
      {employee.role === "SUPER_ADMIN" && <AutomationConsole currentUserId={employee.applicationUserId} />}
    </div>
  );
}
