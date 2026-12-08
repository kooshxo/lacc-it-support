# Windows lab execution

The portal defaults to `AUTOMATION_EXECUTION_MODE=Simulation`. Migration `0003_execution_mode.sql` pins that mode to each submitted job; existing jobs and worker registrations remain Simulation. A job's mode cannot change after submission. Status and approval views show the stored mode, not a guess based on worker summary text.

An approved isolated deployment may explicitly select `WindowsLab`. A distinct worker registration must also have `execution_mode='WindowsLab'`, and the worker must request that mode. Claiming requires matching portal, registration, request, and job modes. A mismatched worker receives HTTP 409 instead of a healthy empty poll. Production rejects WindowsLab submissions and claims. No production connector is activated by this change.

WindowsLab supports AD account creation and Exchange mailbox enablement through the Windows worker. New directory accounts stay disabled pending approved password delivery and activation. Standalone ID Flow cardholder creation is implemented behind the default-off `AUTOMATION_IDFLOW_ENABLED` gate and independent Super Admin approval. WindowsLab still rejects badge printing and combined onboarding requests that include ID Flow. Simulation remains enabled on the portal branch and the deployed LACC04 worker.

Apply all SQL migrations to a disposable database before integration tests. For the existing `feature/automation-integration` Preview, migration `0006_windowslab_idflow_cardholder.sql` is applied to Neon branch `feature-automation-integration`; its new constraints were verified. Do not apply this migration to Production as part of Preview QA. The Vercel Preview flag remains unset and `AUTOMATION_EXECUTION_MODE` remains `Simulation`. The worker package, service scripts, permissions, and external validation requirements are documented in the sibling worker repository's `docs/windows-deployment.md`.

Actual LACC Windows writes, Windows service/gMSA behavior, Exchange support and servicing state, password delivery, and ID Flow writer execution on the local fixture remain unverified. Do not submit or approve a live lab request until the separate WindowsLab authorization is recorded. Every ID Flow cardholder test must be submitted by one authorized person and approved by a different active Super Admin. Technician/Admin individual identities still require explicit approval before hosted role testing; fixture identities are local only.

## Lab acceptance sequence

### Active Directory

1. Keep the worker in Simulation until a separate lab operation is authorized. Confirm the authorized worker host uses the existing `LACCAutomation$` gMSA and target `OU=Automation-Lab,DC=thelatincenter,DC=org`; keep the group allowlist empty.
2. Submit one synthetic AD-only request and have a different active Super Admin approve it. Confirm the account is created disabled with the approved attributes, no groups, and no password in the job or logs.
3. Verify an existing-name collision is refused and an interrupted/uncertain write is held for reconciliation. Do not enable the account or deliver a password.

### ID Flow

1. Run the worker release's `verification/IdFlow-Adapter.Tests.ps1` only on an isolated Windows host using 32-bit Windows PowerShell 5.1. It creates a temporary local `.mdb` with the fixture assumptions `COUNTER PRIMARY KEY`, nullable `LONGBINARY`, and `TEXT(255)`, checks two generated AutoNumber inserts and exact row read-back, then deletes the database and lock file. Those definitions are fixture assumptions, not verified production metadata.
2. The shared acceptance path requires separate authorization before changing the worker from Simulation or configuring `JetPowerShell` to point at a persistent synthetic local `.mdb`. Keep the ID Flow submission flag closed until the fixture result and independent-approval path are reviewed.
3. After authorization only, submit a standalone synthetic cardholder request, require approval from a different active Super Admin, and verify the generated record ID and exact row on the local fixture. Do not use `LACCFP02` or any production database. Do not add a photo or print a badge.
4. Confirm badge-printing requests and combined onboarding with ID Flow remain rejected. Record the job result and audit evidence, then return the worker to Simulation before ending the lab session.
