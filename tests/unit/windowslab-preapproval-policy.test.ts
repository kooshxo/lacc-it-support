import { describe, expect, it } from "vitest";
import { resolveWindowsLabEnvironment, windowsLabTestScope } from "@/lib/windowslab-preapproval-policy";

const validEnvironment = {
  VERCEL_ENV: "preview",
  VERCEL_PROJECT_ID: "prj_2R3zXIkNq2U7uqxuuGLMNMt9IFxL",
  VERCEL_GIT_COMMIT_REF: "feature/automation-integration",
  VERCEL_GIT_COMMIT_SHA: "2103eea4a0e53965d2803e7254c97586e56e3f2b",
  AUTOMATION_EXECUTION_MODE: "Simulation",
  AUTOMATION_WINDOWS_LAB_DATABASE_TARGET: "ancient-hat-53275363/br-cold-violet-bb2w0uah/neondb",
};

describe("WindowsLab preapproval policy", () => {
  it("binds the exact synthetic disabled account and approved Preview target", () => {
    expect(windowsLabTestScope).toMatchObject({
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
          targetOu: "OU=Automation-Lab,DC=thelatincenter,DC=org",
          accountEnabled: false,
          groupIds: [],
        },
      },
    });
  });

  it("accepts only the configured Preview project, branch, database, commit, and mode", () => {
    expect(resolveWindowsLabEnvironment(validEnvironment, "Simulation")).toMatchObject({
      ok: true,
      target: {
        environment: "Preview",
        projectId: "prj_2R3zXIkNq2U7uqxuuGLMNMt9IFxL",
        gitRef: "feature/automation-integration",
        commitSha: validEnvironment.VERCEL_GIT_COMMIT_SHA,
        databaseTarget: "ancient-hat-53275363/br-cold-violet-bb2w0uah/neondb",
      },
    });
  });

  it.each([
    [{ ...validEnvironment, VERCEL_ENV: "production" }, "Simulation"],
    [{ ...validEnvironment, VERCEL_PROJECT_ID: "another-project" }, "Simulation"],
    [{ ...validEnvironment, VERCEL_GIT_COMMIT_REF: "main" }, "Simulation"],
    [{ ...validEnvironment, AUTOMATION_WINDOWS_LAB_DATABASE_TARGET: "another-branch" }, "Simulation"],
    [{ ...validEnvironment, VERCEL_GIT_COMMIT_SHA: "not-a-commit" }, "Simulation"],
    [{ ...validEnvironment, AUTOMATION_EXECUTION_MODE: "WindowsLab" }, "Simulation"],
    [{ ...validEnvironment, AUTOMATION_EXECUTION_MODE: "Simulation" }, "WindowsLab"],
  ])("fails closed for a target or mode mismatch", (environment, mode) => {
    expect(
      resolveWindowsLabEnvironment(
        environment as Record<string, string | undefined>,
        mode as "Simulation" | "WindowsLab",
      ),
    ).toMatchObject({ ok: false });
  });

  it("requires the nonsecret isolated database target binding", () => {
    const incomplete: Record<string, string | undefined> = { ...validEnvironment };
    delete incomplete.AUTOMATION_WINDOWS_LAB_DATABASE_TARGET;
    expect(resolveWindowsLabEnvironment(incomplete, "Simulation")).toMatchObject({ ok: false });
  });
});
