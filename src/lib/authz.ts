import "server-only";
import { redirect } from "next/navigation";
import { staffRole } from "@/lib/identity";
import { auth } from "@/auth";
import type { Employee } from "@/lib/domain/models";
import { getApplicationUserByGoogleSubject, getApplicationUserByEntraIdentity } from "@/lib/application-users";
import { hasValidProviderIdentity } from "@/lib/auth-policy";
import { getRepository } from "@/lib/excel";

export async function getOptionalEmployee(): Promise<Employee | null> {
  let email: string | null | undefined;
  if (process.env.AUTH_BYPASS === "true" && process.env.NODE_ENV !== "production" && !process.env.VERCEL_ENV) {
    const fixtureRole = process.env.LOCAL_FIXTURE_ROLE;
    if (fixtureRole) {
      if (
        (process.env.TICKET_BACKEND ?? process.env.DATA_BACKEND) !== "fixture" ||
        !["TECHNICIAN", "ADMIN", "SUPER_ADMIN"].includes(fixtureRole)
      )
        return null;
      return getApplicationUserByGoogleSubject(`local-fixture-${fixtureRole.toLowerCase()}`);
    }
    if (process.env.DATA_BACKEND === "sql")
      return {
        employeeUid: "e2e-shared-it",
        email: "it-staff@shared.invalid",
        displayName: "IT Staff",
        departmentUid: "IT",
        locationUid: "",
        role: "IT_AGENT",
        active: true,
      };
    email = process.env.DEMO_USER_EMAIL ?? "it.staff@thelatincenter.org";
  } else {
    const session = await auth();
    email = session?.user?.email;
    if (
      session?.user?.authProvider &&
      session.user.authProvider !== "credentials" &&
      session.user.authProvider !== process.env.AUTH_PROVIDER
    )
      return null;
    if (session?.user?.authProvider === "google") {
      return session.user.googleSubject ? getApplicationUserByGoogleSubject(session.user.googleSubject) : null;
    }
    if (session?.user?.authProvider === "microsoft-entra-id") {
      const identity = {
        provider: session.user.authProvider,
        tenantId: session.user.entraTenantId,
        objectId: session.user.entraObjectId,
      };
      if (!hasValidProviderIdentity(identity, process.env.AUTH_ENTRA_TENANT_ID ?? "")) return null;
      return getApplicationUserByEntraIdentity(session.user.entraTenantId!, session.user.entraObjectId!);
    }
    if (process.env.LOCAL_FIXTURE_ROLE && !session?.user) return null;
    if (process.env.DATA_BACKEND === "sql") {
      if (session?.user?.id !== "shared-it") return null;
      return {
        employeeUid: "shared-it",
        email: "it-staff@shared.invalid",
        displayName: "IT Staff",
        departmentUid: "IT",
        locationUid: "",
        role: "IT_AGENT",
        active: true,
      };
    }
    if (session?.user?.id === "shared-it") {
      return null;
    }
  }
  if (!email) return null;
  if (process.env.NODE_ENV === "production" && staffRole(email) === "EMPLOYEE") return null;
  return getRepository().getEmployeeByEmail(email);
}

export async function requireEmployee() {
  const employee = await getOptionalEmployee();
  if (!employee) redirect("/api/auth/signin");
  return employee;
}
export async function requireAgent() {
  const employee = await requireEmployee();
  if (employee.role === "EMPLOYEE") redirect("/access-denied");
  return employee;
}
export async function requireAdmin() {
  const employee = await requireEmployee();
  if (employee.role !== "ADMIN" && employee.role !== "SUPER_ADMIN") redirect("/access-denied");
  return employee;
}
