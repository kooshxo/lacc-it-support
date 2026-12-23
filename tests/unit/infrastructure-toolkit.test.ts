import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  downloadToolkitRelease,
  getToolkitReleaseDocumentation,
  getToolkitReleaseInfo,
} from "@/lib/infrastructure-toolkit";

const archive = Buffer.from("synthetic private package");
const checksum = createHash("sha256").update(archive).digest("hex");
const documentation = "# LACC shared IT administration toolkit\n54 commands";
const metadata = {
  version: "1.0.0",
  tag: "lacc-it-toolkit-v1.0.0",
  archive: "LACC.ITToolkit_1.0.0.zip",
  sha256: checksum,
  platforms: ["Windows PowerShell 5.1", "PowerShell 7.4+ on Windows/macOS/Linux"],
  documentation: "docs/operator-toolkit.md",
};
const releases = [
  {
    tag_name: "lacc-it-toolkit-v1.0.0",
    draft: false,
    assets: [
      { id: 10, name: "LACC.ITToolkit_1.0.0.zip", size: archive.length },
      { id: 11, name: "LACC.ITToolkit_1.0.0.release.json", size: Buffer.byteLength(JSON.stringify(metadata)) },
    ],
  },
];

describe("private toolkit release source", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv("TOOLKIT_GITHUB_TOKEN", "synthetic-test-token");
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/releases?")) return Response.json(releases);
      if (url.includes("/assets/11")) return new Response(JSON.stringify(metadata), { status: 200 });
      if (url.includes("/assets/10")) return new Response(archive, { status: 200 });
      if (url.includes("/contents/docs/operator-toolkit.md?ref=")) return new Response(documentation, { status: 200 });
      return Response.json({ message: "Not Found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reads immutable release metadata without returning a GitHub asset URL", async () => {
    const result = await getToolkitReleaseInfo();
    expect(result).toMatchObject({ version: "1.0.0", sha256: checksum, size: archive.length });
    expect(JSON.stringify(result)).not.toContain("browser_download_url");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("api.github.com/repos/kooshxo/LACC.Exchange.Automation/releases"),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer synthetic-test-token" }) }),
    );
  });

  it("downloads only the requested immutable version and verifies its SHA256", async () => {
    const result = await downloadToolkitRelease("1.0.0");
    expect(result).toMatchObject({ version: "1.0.0", sha256: checksum, filename: "LACC.ITToolkit_1.0.0.zip" });
    expect(Buffer.from(result.bytes)).toEqual(archive);
  });

  it("reads the command reference from the private release source", async () => {
    await expect(getToolkitReleaseDocumentation("1.0.0")).resolves.toBe(documentation);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/contents/docs/operator-toolkit.md?ref=lacc-it-toolkit-v1.0.0"),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer synthetic-test-token" }) }),
    );
  });

  it("rejects a package whose downloaded bytes differ from the trusted release digest", async () => {
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/releases?")) return Response.json(releases);
      if (url.includes("/assets/11")) return new Response(JSON.stringify(metadata), { status: 200 });
      if (url.includes("/assets/10")) return new Response(Buffer.from("synthetic private packagE"), { status: 200 });
      return Response.json({ message: "Not Found" }, { status: 404 });
    });
    await expect(downloadToolkitRelease("1.0.0")).rejects.toThrow(/SHA256/);
  });

  it("fails closed when the server-side private repository credential is not configured", async () => {
    vi.stubEnv("TOOLKIT_GITHUB_TOKEN", "");
    await expect(getToolkitReleaseInfo()).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown release version without requesting arbitrary URLs", async () => {
    await expect(downloadToolkitRelease("2.0.0")).rejects.toThrow(/not found/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
