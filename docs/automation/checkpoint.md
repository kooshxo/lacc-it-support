# Automation project checkpoint

Updated 2026-12-07. This is the current cross-repository checkpoint. Older recovery and worker package notes are historical and are superseded where they conflict with this page.

## Verified and reported milestones

- Preview automation branch: `feature/automation-integration`. The UI redesign and approval presentation were deployed before this checkpoint. The earlier authenticated account-selection prompt and populated synthetic approval-card tests passed.
- The user independently verified a hosted composite onboarding job through Neon: a distinct approver, one attempt, four successful Simulation operations, and nine audit events. Treat that hosted Simulation workflow as complete; do not rerun it without a reason.
- The user reports that worker release `ae0d7fc` is deployed on LACC04, healthy, connected to the Preview broker, and in Simulation mode. No live AD, Exchange, ID Flow, Feenics, or CA4K operation has been authorized or performed.
- Worker host access reported for the next administrator-run discovery: direct workstation-to-LACC04 WinRM is unavailable; the approved path uses LACCDC03. The current SCP command/aliases must be confirmed by the administrator before a transfer command is automated.
- Current UI baseline at the start of the final usability phase: Preview commit `fb53ff3b`. The local fixture is synthetic and uses `example.invalid`; its `AUTOMATION_UPN_SUFFIX` must never be copied to Preview or Production.

## Current safety state

- Production was not changed.
- Portal and worker remain in Simulation by default. Production and Staging worker execution remain blocked by source policy.
- The AD WindowsLab path creates disabled accounts and rejects existing-name collisions. No password is generated or placed in a job payload. The submitted approval payload binds the exact account identifiers; the worker must not silently pick a different identifier after approval.
- ID Flow cardholder writes and badge printing are not implemented for WindowsLab. No Feenics or CA4K connector is implemented.
- User-supplied historical environment versions are not current inventory evidence. See [read-only administrator discovery](administrator-discovery.md).

## Remaining gates

1. Confirm AD UPN suffixes, account-name/collision conventions, the allowed department list, lab OU, effective gMSA rights, and approved password activation/delivery policy.
2. Confirm Exchange build/support status, lab endpoint, mailbox database, and effective `LACCExchangeSvc` scope. Do not start a migration without separate authorization.
3. Confirm ID Flow edition, licensed CLI/integration options, schema behavior using an isolated copy, and a safe print-reconciliation method.
4. Confirm whether Feenics and/or NAPCO CA4K are actually deployed, licensed, and required. Choose one authoritative source for cardholder/access state and avoid duplicate record creation.
5. If a worker update is separately authorized, use the CI-built immutable package below and the existing approved transfer/remoting path. Verify the artifact/manifest hashes before running the existing updater. This checkpoint does not authorize deployment or a worker mode change.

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
