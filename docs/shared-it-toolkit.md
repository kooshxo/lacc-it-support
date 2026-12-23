# Shared IT toolkit distribution

The Preview infrastructure handbook includes a Toolkit section for Super Admins. The portal reads the private `LACC.Exchange.Automation` release through server-side routes, verifies the release metadata and archive SHA256, and serves the package and command reference only after a server-side Super Admin check. The source and release assets remain in the private automation repository. Toolkit access does not grant Windows, AD, Exchange, GitHub, or Vercel permissions.

Current source version: `1.0.0`. Supported clients are Windows PowerShell 5.1 and PowerShell 7.4+ on Windows, macOS, or Linux. The Windows-only ID Flow Access database helper is unavailable on macOS/Linux. Each command lists its own prerequisites, delegated permission, syntax, example, and side effects in the private [operator command reference](https://github.com/kooshxo/LACC.Exchange.Automation/blob/codex/shared-it-admin-toolkit/docs/operator-toolkit.md).

## Configure private Preview downloads

1. On GitHub, open **Settings → Developer settings → Fine-grained personal access tokens → Generate new token**.
2. Set the resource owner to `kooshxo` and repository access to **Only select repositories → LACC.Exchange.Automation**.
3. Grant **Contents: Read-only**. Metadata access is required and remains read-only. Grant no Actions, Administration, Workflows, or write permissions. Use an expiration consistent with the organization's credential policy.
4. In Vercel, open the `lacc-it-support` project’s **Settings → Environment Variables** and add `TOOLKIT_GITHUB_TOKEN` as an **Encrypted** value for **Preview only**. Leave Production and Development unchecked. Optionally restrict it to the `codex/shared-it-admin-toolkit` branch during acceptance.
5. Save the token directly in Vercel. Do not paste it into chat, source control, a browser URL, build logs, or a public environment. Redeploy the Preview branch so the new variable is available to its server routes.
6. Open the Preview infrastructure handbook as a Super Admin. Confirm version, SHA256, documentation, and the authenticated download before approving any further distribution.

The route returns a generic unavailable response if the token, release, metadata, or asset is missing or fails validation. It does not return GitHub asset URLs or the token to the browser. Changing this variable in Preview must not create or update a Production variable.

## Private 1.0.0 release

The automation repository’s `Shared IT toolkit` workflow validates package behavior on Windows PowerShell 5.1 and PowerShell 7 on Windows, macOS, and Linux. The `lacc-it-toolkit-v1.0.0` tag passed all four platform jobs. Its private release was published after checking the metadata and ZIP SHA256 against the sidecar: [LACC IT Toolkit 1.0.0](https://github.com/kooshxo/LACC.Exchange.Automation/releases/tag/lacc-it-toolkit-v1.0.0). The archive SHA256 is `6701dd6ac295babaa9956dfda7c9b392c6ae14d6b719771a5bef7beafaa10dfc`. The release contains the three assets below. Future version tags create private drafts; review their assets before publishing. Do not publish toolkit assets through a public repository, public URL, or Production deployment.

Expected assets for `1.0.0`:

- `LACC.ITToolkit_1.0.0.zip`
- `LACC.ITToolkit_1.0.0.release.json`
- `LACC.ITToolkit_1.0.0.zip.sha256`

## Acceptance boundaries

Use a fresh `powershell.exe -NoProfile` or `pwsh -NoProfile` process on Windows to verify import and command discovery without relying on personal aliases. Exercise remote session reuse, worker status, package transfer integrity, and updater `-WhatIf` with synthetic session shims. Do not run privileged AD, Exchange, worker update, restore, or deployment actions during acceptance. Keep the worker's pinned Simulation mode unchanged.

Real Preview package download requires both the Preview-only token and a published private release. A successful anonymous `401` response only verifies that the route requires a session; it does not prove a Super Admin download. Record the authenticated package hash and install/update/uninstall results separately from synthetic CI results.

Before final toolkit acceptance, review the [Production reconciliation gate](./production-reconciliation.md). It records the deployed source comparison, conflict resolutions, retained ticket and inventory behavior, and remaining build verification.
