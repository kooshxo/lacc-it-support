import "server-only";
import { createHash } from "node:crypto";

const apiRoot = "https://api.github.com/repos/kooshxo/LACC.Exchange.Automation";
const tagPrefix = "lacc-it-toolkit-v";
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const maxAssetBytes = 50 * 1024 * 1024;

type ReleaseAsset = { id: number; name: string; size: number };
type GitHubRelease = { tag_name: string; draft: boolean; published_at: string | null; assets: ReleaseAsset[] };
type ReleaseMetadata = {
  version: string;
  tag: string;
  archive: string;
  sha256: string;
  platforms: string[];
  documentation: string;
};

async function requestGitHub(path: string, accept = "application/vnd.github+json") {
  const token = process.env.TOOLKIT_GITHUB_TOKEN;
  if (!token) throw new Error("Private toolkit release access is not configured.");
  const response = await fetch(`${apiRoot}${path}`, {
    headers: {
      Accept: accept,
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("The private toolkit release service is unavailable.");
  return response;
}

async function findRelease(version?: string) {
  if (version && !versionPattern.test(version)) throw new Error("The requested toolkit version is invalid.");
  const response = await requestGitHub("/releases?per_page=100");
  const releases = (await response.json()) as GitHubRelease[];
  if (!Array.isArray(releases)) throw new Error("The private toolkit release index is invalid.");
  const candidates = releases.filter((release) => {
    const releaseVersion = release.tag_name.startsWith(tagPrefix) ? release.tag_name.slice(tagPrefix.length) : "";
    return !release.draft && versionPattern.test(releaseVersion) && (!version || releaseVersion === version);
  });
  candidates.sort((left, right) => Date.parse(right.published_at ?? "") - Date.parse(left.published_at ?? ""));
  const release = candidates[0];
  if (!release) throw new Error("The requested toolkit release was not found.");
  const releaseVersion = release.tag_name.slice(tagPrefix.length);
  const metadataAsset = release.assets.find((asset) => asset.name === `LACC.ITToolkit_${releaseVersion}.release.json`);
  const archiveAsset = release.assets.find((asset) => asset.name === `LACC.ITToolkit_${releaseVersion}.zip`);
  if (
    !metadataAsset ||
    metadataAsset.size < 1 ||
    metadataAsset.size > 32_000 ||
    !archiveAsset ||
    archiveAsset.size < 1 ||
    archiveAsset.size > maxAssetBytes
  ) {
    throw new Error("The private toolkit release is incomplete or exceeds the allowed package size.");
  }
  const metadataResponse = await requestGitHub(`/releases/assets/${metadataAsset.id}`, "application/octet-stream");
  const metadataText = await metadataResponse.text();
  if (metadataText.length > 32_000) throw new Error("Toolkit release metadata is too large.");
  const metadata = JSON.parse(metadataText) as ReleaseMetadata;
  if (
    metadata.version !== releaseVersion ||
    metadata.tag !== release.tag_name ||
    metadata.archive !== archiveAsset.name ||
    metadata.documentation !== "docs/operator-toolkit.md" ||
    !/^[a-f0-9]{64}$/i.test(metadata.sha256) ||
    !Array.isArray(metadata.platforms) ||
    metadata.platforms.length === 0
  ) {
    throw new Error("Toolkit release metadata failed validation.");
  }
  return { release, version: releaseVersion, archiveAsset, metadata };
}

export async function getToolkitReleaseInfo() {
  const { release, version, archiveAsset, metadata } = await findRelease();
  return {
    version,
    sha256: metadata.sha256.toLowerCase(),
    size: archiveAsset.size,
    platforms: metadata.platforms,
    publishedAt: release.published_at,
    documentationUrl: `https://github.com/kooshxo/LACC.Exchange.Automation/blob/${encodeURIComponent(release.tag_name)}/${metadata.documentation}`,
    downloadPath: `/api/infrastructure/toolkit/download?version=${encodeURIComponent(version)}`,
  };
}

export async function getToolkitReleaseDocumentation(version: string) {
  const { release, version: verifiedVersion } = await findRelease(version);
  const response = await requestGitHub(
    `/contents/docs/operator-toolkit.md?ref=${encodeURIComponent(release.tag_name)}`,
    "application/vnd.github.raw+json",
  );
  const documentation = await response.text();
  if (documentation.length > 100_000 || !documentation.includes("LACC shared IT administration toolkit")) {
    throw new Error(`Toolkit documentation for ${verifiedVersion} failed validation.`);
  }
  return documentation;
}

export async function downloadToolkitRelease(version: string) {
  const { version: verifiedVersion, archiveAsset, metadata } = await findRelease(version);
  const response = await requestGitHub(`/releases/assets/${archiveAsset.id}`, "application/octet-stream");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== archiveAsset.size || bytes.length > maxAssetBytes) {
    throw new Error("The toolkit package size did not match its private release metadata.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256.toLowerCase() !== metadata.sha256.toLowerCase())
    throw new Error("The toolkit package SHA256 verification failed.");
  return {
    bytes,
    version: verifiedVersion,
    sha256,
    filename: archiveAsset.name,
  };
}
