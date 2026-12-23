# Automation project checkpoint

Updated 2026-12-23. This page records the current development checkpoint; the December 8 snapshot below is historical. Current live LACC04 worker state still requires an authorized authenticated check.

## Current release-candidate update — 2026-12-23

- The portal branch `feature/automation-integration` and worker branch `codex/shared-it-admin-toolkit` were audited together. The protected MCP path now accepts only typed AD account requests and only returns sanitized AD job status. ID Flow remains outside this path and its acceptance is not part of this release candidate.
- The prepared WindowsLab acceptance is AD-only. Keep both portal and worker in Simulation until a separately approved acceptance window; keep `AUTOMATION_IDFLOW_ENABLED` unset and the worker capability list limited to `AD_ACCOUNT_CREATE` during any approved AD test.
- Local verification completed for the implementation changes: portal `pnpm verify` passed with 166 unit tests and a successful build; disposable PostgreSQL integration tests passed 66 tests with 1 skipped; the worker solution passed 121 tests, .NET formatting, and PowerShell contract checks. The unsigned worker tunnel package was built from `0a6446d3c0235b985e5bc1e03c4fcc10f9ed8cd2`; signing is still required. The detailed current runbook is [Windows lab execution](windows-lab.md) with worker-side setup in [the worker tunnel administrator runbook](https://github.com/kooshxo/LACC.Exchange.Automation/blob/codex/shared-it-admin-toolkit/docs/tunnel/ADMIN-SETUP.md).
- The Cloud session could not authenticate to LACC04 or the broker. Its read-only WinRM `GET /wsman` probe returned 405, then an unauthenticated WS-Man Identify request returned 401 advertising `Negotiate` and `Kerberos`. These checks confirm only that the endpoint responds and advertises those auth schemes; no credential or command was sent. No current worker version, broker health, gMSA status, or Simulation mode was verified. Historical user-reported health remains historical evidence.
- No hosted setting, deployment, live AD account, Exchange operation, access-control write, inventory import, or Production resource was changed.

## Current branch and lab status — 2026-12-08

- The ID Flow approval gate is consolidated onto the existing `feature/automation-integration` Preview branch. Its branch-scoped broker, authentication, and app-database settings are unchanged. No Vercel environment variable or Production setting was changed.
- The branch-scoped Vercel Preview environment remains `AUTOMATION_EXECUTION_MODE=Simulation`. `AUTOMATION_IDFLOW_ENABLED` is absent, so submission and claim gates remain closed. Existing Entra and app-database settings remain configured for this branch; their secret values were not read.
- The matching Neon Preview database branch `feature-automation-integration` has migrations through `0007_windowslab_ad_requires_approval.sql`. Migrations `0006` and `0007` were applied there; constraints require approval for WindowsLab AD and ID Flow cardholder jobs and exclude badge printing. No Production database was changed.
- The user confirms worker release `d11da16` is deployed on LACC04, with health and Preview broker contact passing and Simulation still enabled. The worker was not changed, rebuilt, or redeployed for this portal update.
- The user confirms the synthetic Access Jet fixture passed on LACC04 under 32-bit PowerShell. This is host-level fixture evidence only; it does not verify brokered worker acceptance or any production database.
- The Preview portal code limits WindowsLab submissions and claims to standalone AD and standalone ID Flow cardholder jobs. Both require a different active Super Admin's approval. Exchange, badge printing, and combined onboarding are denied in that mode; Simulation behavior is unchanged. Separate authorization is still required before any mode switch.
- Local portal checks passed: Prettier, ESLint, TypeScript, 153 unit tests, 44 focused automation integration tests, and a Webpack production build.
- AD and ID Flow remain lab acceptance work only. Do not switch the worker to WindowsLab or open the ID Flow flag without separate authorization and an independent Super Admin approver. No live provisioning has occurred.

## Verified and reported milestones

- Preview automation branch: `feature/automation-integration`. The UI redesign and approval presentation were deployed before this checkpoint. The earlier authenticated account-selection prompt and populated synthetic approval-card tests passed.
- The user independently verified a hosted composite onboarding job through Neon: a distinct approver, one attempt, four successful Simulation operations, and nine audit events. Treat that hosted Simulation workflow as complete; do not rerun it without a reason.
- The user confirms worker release `d11da16` is deployed on LACC04, with health and Preview broker contact passing and Simulation still enabled. No live AD, Exchange, ID Flow, Feenics, or CA4K operation has been authorized or performed.
- Worker host access reported for the next administrator-run discovery: direct workstation-to-LACC04 WinRM is unavailable; the approved path uses LACCDC03. The current SCP command/aliases must be confirmed by the administrator before a transfer command is automated.
- Current UI baseline at the start of the final usability phase: Preview commit `fb53ff3b`. The local fixture is synthetic and uses `example.invalid`; its `AUTOMATION_UPN_SUFFIX` must never be copied to Preview or Production.

## Current safety state

- Production was not changed.
- Portal and worker remain in Simulation by default. Production and Staging worker execution remain blocked by source policy.
- The AD WindowsLab path creates disabled accounts and rejects existing-name collisions. No password is generated or placed in a job payload. The submitted approval payload binds the exact account identifiers; the worker must not silently pick a different identifier after approval.
- Standalone ID Flow cardholder creation is implemented behind the default-off submission/claim gate and independent Super Admin approval. Badge printing and combined onboarding with ID Flow remain blocked. No Feenics or CA4K connector is implemented.
- User-supplied historical environment versions are not current inventory evidence. See [read-only administrator discovery](administrator-discovery.md).

## Remaining gates

1. The approved Automation-Lab OU and existing `LACCAutomation$` gMSA scope are confirmed. Keep group assignment empty. Password delivery/activation remains unresolved, so accounts must stay disabled.
2. Exchange 2016, existing Kerberos connectivity, the scoped `LACCExchangeSvc` account, and mounted mailbox database are confirmed. Keep live Exchange execution blocked pending the supported-server decision; do not migrate or upgrade under this task.
3. Follow the AD-only, independently approved WindowsLab acceptance and rollback steps in [windows-lab.md](windows-lab.md). The worker source supports WindowsLab startup with `Exchange.Adapter=Fake`, but the installed LACC04 configuration has not been reverified. Keep execution in Simulation until separate authorization. ID Flow, photo import, and badge printing remain outside this acceptance.
4. Confirm whether Feenics and/or NAPCO CA4K are actually deployed, licensed, and required. Choose one authoritative source for cardholder/access state and avoid duplicate record creation.
5. Worker release `d11da16` is deployed on LACC04 per the user, with health and broker contact passing in Simulation. Do not rebuild or redeploy it for this portal change.

## Password requirement

The reported legacy password convention is first name plus the first surname initial. It is a compatibility constraint to document, not a password generation policy to implement. Administrators must approve a secure unique temporary-password method, first-login change behavior, and secure delivery before enabling accounts. Passwords must never appear in the portal payload, approval view, worker logs, audit events, package, or ordinary configuration.

## 2026-12-07 usability and release follow-up

- Portal commit `c386298b` is based on Preview baseline `fb53ff3b`. It suggests `sAMAccountName` and LACC work email from the full employee name, leaves UPN blank unless an approved suffix is configured, and reuses the existing request email as a read-only UPN when starting from New Hire Setup. It keeps the full surname and has no employee ID field. No password policy was selected or implemented.
- Worker commit `8927ef2` adds a commit-named immutable CI package and hash summary. It is based on the locally verified `ae0d7fc` worker checkpoint and does not update LACC04. The local Windows package build and PowerShell/YAML parsing passed; the uploaded CI artifact still requires a successful push-triggered workflow.
- Portal formatting, lint, TypeScript, and all 153 unit tests passed. The Next.js Webpack production build completed and generated `BUILD_ID`; Turbopack could not resolve the checkout’s Next.js symlink outside the worktree, and the Webpack build emitted a non-fatal disk-cache `ENOSPC` warning.
- Focused browser E2E passed for generated identifiers and for preserving an existing onboarding request’s UPN. The regression test failed against the old behavior and passed after the fix. The full five-server local Simulation E2E could not start because the fixture runner exhausted local disk while launching another Next.js process. The hosted composite Simulation job remains verified by the user and was not repeated.
- Production configuration, permissions, and inventory were not changed. No live connector or provisioning mode was enabled.

## 2026-12-07 worker release verification

- Worker commit `80a2dae0a26cfad682e86d4678741f0a2cc3da11` fixes shutdown races by keeping the worker-owned cancellation sources alive through late cancellation callbacks. It also corrects a PowerShell contract assertion to match the separate native `sc.exe` arguments. Existing regression coverage includes `ShutdownTimeoutRecordsCancellationForInterruptedWork`.
- GitHub Actions run [47984442614](https://github.com/kooshxo/LACC.Exchange.Automation/actions/runs/47984442614) passed on Windows and Ubuntu. Formatting, build, tests, package checks, vulnerability checks, and PowerShell contract checks passed. The Windows job created immutable artifact `lacc-worker-80a2dae0a26cfad682e86d4678741f0a2cc3da11` (artifact ID `16133603231`).
- Verified package values: manifest SHA-256 `EF772ECB7D9D1D8122496AE44D46E920958F8EB34E0EA74086F50ED4D1A1E059`; deployment ZIP SHA-256 `B342A16AFCE8D1DBC38846D195E5E24B4E29EB82A8F87D2755287E48FFD4C803`; GitHub artifact digest `1AF670814C2C8D481F7E9E22D70636F68401AB4ECA6B70EDA1C058706BD44EC9`.
- The release is prepared only. LACC04 was not updated; the previously reported `ae0d7fc` release remains the deployed worker checkpoint. Simulation remains enabled and no live provisioning was performed.
- The focused administrator discovery remains the genuine integration blocker: current installed product details, approved lab scope, effective service rights, and transfer aliases must be returned in the non-secret report from the authorized LACCDC03 path. See [administrator-discovery.md](administrator-discovery.md).

The read-only administrator procedure in [administrator-discovery.md](administrator-discovery.md) remains the next integration input. Current product installations, versions, licenses, service rights, and lab targets remain unverified until an authorized administrator runs it through LACCDC03 and returns the non-secret report.
