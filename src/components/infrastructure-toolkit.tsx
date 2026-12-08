"use client";

import { useEffect, useState } from "react";

type ToolkitRelease = {
  version: string;
  sha256: string;
  size: number;
  platforms: string[];
  publishedAt: string | null;
  downloadPath: string;
};

export function InfrastructureToolkit() {
  const [release, setRelease] = useState<ToolkitRelease | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [documentation, setDocumentation] = useState<string | null>(null);
  const [documentationError, setDocumentationError] = useState<string | null>(null);
  const releaseVersion = release?.version;

  useEffect(() => {
    let active = true;
    fetch("/api/infrastructure/toolkit", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(
            response.status === 503
              ? "No verified Preview release is configured."
              : "Toolkit release information is unavailable.",
          );
        return (await response.json()) as ToolkitRelease;
      })
      .then((data) => {
        if (active) setRelease(data);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Toolkit release information is unavailable.");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!releaseVersion) return;
    let active = true;
    fetch(`/api/infrastructure/toolkit/documentation?version=${encodeURIComponent(releaseVersion)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Toolkit command documentation is unavailable.");
        return response.text();
      })
      .then((text) => {
        if (active) setDocumentation(text);
      })
      .catch(() => {
        if (active) setDocumentationError("Toolkit command documentation is unavailable.");
      });
    return () => {
      active = false;
    };
  }, [releaseVersion]);

  return (
    <section
      id="shared-toolkit"
      aria-labelledby="shared-toolkit-title"
      className="space-y-4 rounded-xl border bg-card p-4 sm:p-6"
    >
      <div className="space-y-2">
        <p className="text-sm font-medium text-primary">Super Admin tools</p>
        <h2 id="shared-toolkit-title" className="text-2xl font-semibold tracking-tight">
          Shared IT administration toolkit
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Download the verified workstation package. The toolkit reuses your authorized Windows, directory, Exchange,
          GitHub, and Vercel permissions; it does not grant access or change workstation profiles.
        </p>
      </div>

      {release ? (
        <div className="space-y-4 rounded-lg border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">Version {release.version}</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatBytes(release.size)} · Published {formatDate(release.publishedAt)}
              </p>
            </div>
            <a
              className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={release.downloadPath}
            >
              Download verified package
            </a>
          </div>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="font-medium">Supported platforms</dt>
              <dd className="mt-1 text-muted-foreground">{release.platforms.join("; ")}</dd>
            </div>
            <div className="min-w-0">
              <dt className="font-medium">Required permissions</dt>
              <dd className="mt-1 text-muted-foreground">
                Existing delegated operating-system, AD, Exchange, GitHub, and Vercel rights. The toolkit role does not
                confer infrastructure access.
              </dd>
            </div>
          </dl>
          <div className="min-w-0 rounded-md bg-muted p-3">
            <p className="text-xs font-medium">SHA256. Verify this value before installing.</p>
            <code className="mt-1 block break-all text-xs">{release.sha256}</code>
          </div>
          <div className="grid gap-4 xl:grid-cols-3">
            <CommandBlock
              title="Install"
              command={`$version = '${release.version}'\n$package = Read-Host 'Full path to the downloaded ZIP'\nif ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne '${release.sha256}') { throw 'Toolkit package checksum mismatch.' }\n$tools = Join-Path ([IO.Path]::GetTempPath()) "LACC.ITToolkit_$version"\nExpand-Archive -LiteralPath $package -DestinationPath $tools\n& (Join-Path $tools 'Install-Toolkit.ps1') -PackagePath $package -ExpectedSha256 '${release.sha256}'\n$moduleRoot = if ($env:OS -eq 'Windows_NT') { $shell = if ($PSVersionTable.PSEdition -eq 'Desktop') { 'WindowsPowerShell' } else { 'PowerShell' }; Join-Path (Join-Path ([Environment]::GetFolderPath('MyDocuments')) $shell) 'Modules' } else { Join-Path $HOME '.local/share/powershell/Modules' }\nImport-Module (Join-Path $moduleRoot "Lacc.ITToolkit/$version/Lacc.ITToolkit.psd1")`}
            />
            <CommandBlock
              title="Update to this version"
              command={`$version = '${release.version}'\n$package = Read-Host 'Full path to the downloaded ZIP'\nif ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne '${release.sha256}') { throw 'Toolkit package checksum mismatch.' }\n$tools = Join-Path ([IO.Path]::GetTempPath()) "LACC.ITToolkit_$version"\nExpand-Archive -LiteralPath $package -DestinationPath $tools\n& (Join-Path $tools 'Update-Toolkit.ps1') -PackagePath $package -ExpectedSha256 '${release.sha256}'\n$moduleRoot = if ($env:OS -eq 'Windows_NT') { $shell = if ($PSVersionTable.PSEdition -eq 'Desktop') { 'WindowsPowerShell' } else { 'PowerShell' }; Join-Path (Join-Path ([Environment]::GetFolderPath('MyDocuments')) $shell) 'Modules' } else { Join-Path $HOME '.local/share/powershell/Modules' }\nImport-Module (Join-Path $moduleRoot "Lacc.ITToolkit/$version/Lacc.ITToolkit.psd1")`}
            />
            <CommandBlock
              title="Uninstall one version"
              command={`$tools = Join-Path ([IO.Path]::GetTempPath()) 'LACC.ITToolkit_${release.version}'\n& (Join-Path $tools 'Uninstall-Toolkit.ps1') -Version '${release.version}'`}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Installation is current-user scoped and side-by-side. It leaves PowerShell profiles, existing module
            versions, credentials, and machine permissions unchanged.
          </p>
          <details id="shared-toolkit-command-reference" className="rounded-lg border">
            <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-semibold">
              Command reference: all 54 commands
            </summary>
            {documentation ? (
              <pre className="max-h-[60vh] overflow-auto border-t bg-muted/40 p-4 text-xs leading-5">
                <code>{documentation}</code>
              </pre>
            ) : (
              <p className="border-t p-4 text-sm text-muted-foreground" role="status">
                {documentationError ?? "Loading the private command reference…"}
              </p>
            )}
          </details>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground" role="status">
          {error ?? "Checking the private Preview release…"}
        </p>
      )}
    </section>
  );
}

function CommandBlock({ title, command }: { title: string; command: string }) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold">{title}</h3>
      <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 text-xs leading-5">
        <code>{command}</code>
      </pre>
    </div>
  );
}

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(date: string | null) {
  if (!date) return "date unavailable";
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? "date unavailable" : parsed.toLocaleDateString();
}
