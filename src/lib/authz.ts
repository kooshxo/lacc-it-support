import "server-only";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import type { Employee } from "@/lib/domain/models";
import { getApplicationUserByEntraIdentity, getApplicationUserByGoogleSubject } from "@/lib/application-users";
import { hasValidProviderIdentity, shouldUseDevelopmentAuthBypass } from "@/lib/auth-policy";
import { getRepository } from "@/lib/excel";

export async function getOptionalEmployee(): Promise<Employee | null> {
  if (process.env.AUTH_BYPASS === "true" && process.env.NODE_ENV === "production") return null;
  if (shouldUseDevelopmentAuthBypass(process.env.AUTH_BYPASS, process.env.NODE_ENV))
    return getRepository().getEmployeeByEmail(process.env.DEMO_USER_EMAIL ?? "it.staff@thelatincenter.org");

  const user = (await auth())?.user;
  const provider = user?.authProvider;
  if (!provider || provider !== (process.env.AUTH_PROVIDER ?? "google")) return null;

  const tenantId = user.entraTenantId;
  const objectId = user.entraObjectId;
  if (
    !hasValidProviderIdentity(
      { provider, googleSubject: user.googleSubject, tenantId, objectId },
      process.env.AUTH_ENTRA_TENANT_ID ?? "",
    )
  )
    return null;
  if (provider === "microsoft-entra-id")
    return tenantId && objectId ? getApplicationUserByEntraIdentity(tenantId, objectId) : null;
  return user.googleSubject ? getApplicationUserByGoogleSubject(user.googleSubject) : null;
}

export async function requireEmployee() {
  const employee = await getOptionalEmployee();
  if (!employee) redirect("/api/auth/signin");
  return employee;
}
export async function requireAgent() {
  return requireEmployee();
}
export async function requireAdmin() {
  const employee = await requireEmployee();
  if (employee.role !== "ADMIN" && employee.role !== "SUPER_ADMIN") redirect("/access-denied");
  return employee;
}
