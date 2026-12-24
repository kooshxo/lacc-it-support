export const windowsLabTestScope = {
  jobType: "AD_ACCOUNT_CREATE",
  parameters: {
    givenName: "Taylor",
    surname: "Example",
    displayName: "Taylor Example",
    samAccountName: "examplet",
    userPrincipalName: "taylor@thelatincenter.org",
    email: "texample@example.test",
    department: "IT",
    title: "Technician",
  },
  target: {
    directory: {
      server: "LACCDC03",
      targetOu: "OU=Automation-Lab,DC=thelatincenter,DC=org",
      upnSuffix: "thelatincenter.org",
      accountEnabled: false,
      groupIds: [] as string[],
    },
    integrations: {
      exchange: "Fake",
      idFlow: "Disabled",
      feenics: "Disabled",
    },
  },
} as const;

export const expectedWindowsLabTarget = {
  vercelProjectId: "prj_2R3zXIkNq2U7uqxuuGLMNMt9IFxL",
  gitRef: "feature/automation-integration",
  databaseTarget: "ancient-hat-53275363/br-cold-violet-bb2w0uah/neondb",
} as const;

export interface WindowsLabPreviewTarget {
  environment: "Preview";
  projectId: string;
  gitRef: string;
  commitSha: string;
  databaseTarget: string;
  directory: typeof windowsLabTestScope.target.directory;
  integrations: typeof windowsLabTestScope.target.integrations;
}

export type WindowsLabEnvironmentResult =
  | { ok: true; target: WindowsLabPreviewTarget }
  | {
      ok: false;
      reason:
        | "preview-only"
        | "project-mismatch"
        | "branch-mismatch"
        | "database-mismatch"
        | "commit-missing"
        | "mode-mismatch";
    };

export function resolveWindowsLabEnvironment(
  environment: NodeJS.ProcessEnv | Record<string, string | undefined>,
  requiredMode: "Simulation" | "WindowsLab",
): WindowsLabEnvironmentResult {
  if (environment.VERCEL_ENV !== "preview") return { ok: false, reason: "preview-only" };
  if (environment.VERCEL_PROJECT_ID !== expectedWindowsLabTarget.vercelProjectId)
    return { ok: false, reason: "project-mismatch" };
  if (environment.VERCEL_GIT_COMMIT_REF !== expectedWindowsLabTarget.gitRef)
    return { ok: false, reason: "branch-mismatch" };
  if (environment.AUTOMATION_WINDOWS_LAB_DATABASE_TARGET !== expectedWindowsLabTarget.databaseTarget)
    return { ok: false, reason: "database-mismatch" };
  const commitSha = environment.VERCEL_GIT_COMMIT_SHA ?? "";
  if (!/^[0-9a-f]{40}$/i.test(commitSha)) return { ok: false, reason: "commit-missing" };
  if ((environment.AUTOMATION_EXECUTION_MODE ?? "Simulation") !== requiredMode)
    return { ok: false, reason: "mode-mismatch" };

  return {
    ok: true,
    target: {
      environment: "Preview",
      projectId: expectedWindowsLabTarget.vercelProjectId,
      gitRef: expectedWindowsLabTarget.gitRef,
      commitSha: commitSha.toLowerCase(),
      databaseTarget: expectedWindowsLabTarget.databaseTarget,
      directory: windowsLabTestScope.target.directory,
      integrations: windowsLabTestScope.target.integrations,
    },
  };
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
