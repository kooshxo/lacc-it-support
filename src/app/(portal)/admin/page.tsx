import { AlertTriangle, CheckCircle2, Database, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { AutomationConsole } from "@/components/automation-console";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAdmin } from "@/lib/authz";
import { getRepository } from "@/lib/excel";

export default async function AdminPage() {
  const employee = await requireAdmin();
  const health = await getRepository().healthCheck();
  const healthy = health.status === "healthy" && health.backend === "graph";
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-medium text-primary">Administration</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">System health</h1>
        <p className="mt-2 text-muted-foreground">
          Safe diagnostics without exposing workbook credentials or employee data.
        </p>
      </div>
      {!healthy && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>
            {health.status === "unconfigured" ? "Workbook connection is not configured" : "Workbook needs attention"}
          </AlertTitle>
          <AlertDescription>{health.problems.join(" ")}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <HealthCard
          icon={<Database />}
          label="Backend"
          value={health.backend === "graph" ? "Microsoft Graph" : "Local fixture"}
          ok={health.backend === "graph"}
        />
        <HealthCard
          icon={<FileSpreadsheet />}
          label="Workbook readable"
          value={health.workbookReadable ? "Yes" : "No"}
          ok={health.workbookReadable}
        />
        <HealthCard
          icon={<ShieldCheck />}
          label="Workbook writable"
          value={health.workbookWritable ? "Yes" : "No"}
          ok={health.workbookWritable}
        />
        <HealthCard
          icon={<CheckCircle2 />}
          label="Schema"
          value={health.schemaVersion ?? "Not verified"}
          ok={Boolean(health.schemaVersion)}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Validation results</CardTitle>
          <CardDescription>
            Checked {new Date(health.checkedAt).toLocaleString()} in {health.latencyMs} ms
          </CardDescription>
        </CardHeader>
        <CardContent>
          {health.missingTables.length ? (
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {health.missingTables.map((table) => (
                <li key={table}>{table}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">All required tables were found.</p>
          )}
        </CardContent>
      </Card>
      {employee.role === "SUPER_ADMIN" && employee.applicationUserId && (
        <AutomationConsole currentUserId={employee.applicationUserId} />
      )}
    </div>
  );
}
function HealthCard({
  icon,
  label,
  value,
  ok,
}: {
  icon: React.ReactElement;
  label: string;
  value: string;
  ok: boolean;
}) {
  return (
    <Card>
      <CardContent className="flex gap-4 p-5">
        <div
          className={`grid size-10 place-items-center rounded-xl [&_svg]:size-5 ${ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}
        >
          {icon}
        </div>
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 font-semibold">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
