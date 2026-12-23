import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/lib/domain/models";

const { employee, releaseInfo, releaseDownload, releaseDocumentation } = vi.hoisted(() => ({
  employee: vi.fn(),
  releaseInfo: vi.fn(),
  releaseDownload: vi.fn(),
  releaseDocumentation: vi.fn(),
}));
vi.mock("@/lib/authz", () => ({ getOptionalEmployee: employee }));
vi.mock("@/lib/infrastructure-toolkit", () => ({
  getToolkitReleaseInfo: releaseInfo,
  downloadToolkitRelease: releaseDownload,
  getToolkitReleaseDocumentation: releaseDocumentation,
}));

import { GET as getToolkit } from "@/app/api/infrastructure/toolkit/route";
import { GET as downloadToolkit } from "@/app/api/infrastructure/toolkit/download/route";
import { GET as getDocumentation } from "@/app/api/infrastructure/toolkit/documentation/route";

const actor: Employee = {
  employeeUid: "toolkit-test",
  email: "toolkit@example.invalid",
  displayName: "Toolkit Test",
  departmentUid: "IT",
  locationUid: "",
  role: "SUPER_ADMIN",
  active: true,
  applicationUserId: "user-toolkit-test",
};

const info = {
  version: "1.0.0",
  sha256: "a".repeat(64),
  size: 1200,
  platforms: ["Windows PowerShell 5.1", "PowerShell 7.4+ on Windows/macOS/Linux"],
  downloadPath: "/api/infrastructure/toolkit/download?version=1.0.0",
};

describe("infrastructure toolkit routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    releaseInfo.mockResolvedValue(info);
    releaseDocumentation.mockResolvedValue("# LACC shared IT administration toolkit");
    releaseDownload.mockResolvedValue({
      bytes: Buffer.from("verified package"),
      sha256: info.sha256,
      version: info.version,
      filename: "LACC.ITToolkit_1.0.0.zip",
    });
  });

  it("returns no toolkit metadata to an anonymous user", async () => {
    employee.mockResolvedValue(null);
    expect((await getToolkit()).status).toBe(401);
    expect(releaseInfo).not.toHaveBeenCalled();
    expect(
      (
        await getDocumentation(
          new Request("https://portal.example.invalid/api/infrastructure/toolkit/documentation?version=1.0.0"),
        )
      ).status,
    ).toBe(401);
    expect(releaseDocumentation).not.toHaveBeenCalled();
  });

  it.each(["TECHNICIAN", "ADMIN", "IT_AGENT", "EMPLOYEE"] as const)(
    "denies %s access to metadata and downloads",
    async (role) => {
      employee.mockResolvedValue({ ...actor, role });
      const metadata = await getToolkit();
      const download = await downloadToolkit(
        new Request("https://portal.example.invalid/api/infrastructure/toolkit/download?version=1.0.0"),
      );
      const documentation = await getDocumentation(
        new Request("https://portal.example.invalid/api/infrastructure/toolkit/documentation?version=1.0.0"),
      );
      expect(metadata.status).toBe(403);
      expect(download.status).toBe(403);
      expect(documentation.status).toBe(403);
      expect(releaseInfo).not.toHaveBeenCalled();
      expect(releaseDownload).not.toHaveBeenCalled();
      expect(releaseDocumentation).not.toHaveBeenCalled();
    },
  );

  it("returns only server-proxied release metadata to an active Super Admin", async () => {
    employee.mockResolvedValue(actor);
    const response = await getToolkit();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toMatch(/private/);
    expect(await response.json()).toEqual(info);
  });

  it("serves a private package only after the Super Admin check and marks it as an attachment", async () => {
    employee.mockResolvedValue(actor);
    const response = await downloadToolkit(
      new Request("https://portal.example.invalid/api/infrastructure/toolkit/download?version=1.0.0"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("LACC.ITToolkit_1.0.0.zip");
    expect(response.headers.get("x-toolkit-sha256")).toBe(info.sha256);
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
    expect(await response.text()).toBe("verified package");
    expect(releaseDownload).toHaveBeenCalledWith("1.0.0");
  });

  it("serves the private command reference only to a Super Admin", async () => {
    employee.mockResolvedValue(actor);
    const response = await getDocumentation(
      new Request("https://portal.example.invalid/api/infrastructure/toolkit/documentation?version=1.0.0"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
    expect(response.headers.get("content-type")).toContain("text/markdown");
    expect(await response.text()).toContain("LACC shared IT administration toolkit");
    expect(releaseDocumentation).toHaveBeenCalledWith("1.0.0");
  });

  it("rejects malformed versions before contacting the package source", async () => {
    employee.mockResolvedValue(actor);
    const response = await downloadToolkit(
      new Request("https://portal.example.invalid/api/infrastructure/toolkit/download?version=../../private"),
    );
    expect(response.status).toBe(400);
    expect(releaseDownload).not.toHaveBeenCalled();
  });

  it("does not expose package information when the private release service is unavailable", async () => {
    employee.mockResolvedValue(actor);
    releaseInfo.mockRejectedValue(new Error("private release source unavailable"));
    expect((await getToolkit()).status).toBe(503);
  });
});
