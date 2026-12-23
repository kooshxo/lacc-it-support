# LACC IT automation release-candidate acceptance plan

Prepared for review. This plan does not authorize WindowsLab, hosted setting changes, live account operations, access-control writes, or Production changes. Keep ID Flow out of scope. Defer CA4K until supported API access and tenant entitlement are confirmed.

## AD-only WindowsLab

Use the controlled procedure in [Windows lab execution](windows-lab.md). Before a separately approved window, record the exact protected Preview branch, LACC04, approved Automation-Lab OU, worker version, worker health, worker registration mode/capabilities, service identity, gMSA test result, rollback snapshot, test name, and independent approver. Do not display credentials.

During an approved test only:

1. Keep the Preview database isolated and set the portal and worker to `WindowsLab` together. Allow only `AD_ACCOUNT_CREATE`; keep the portal's `AUTOMATION_IDFLOW_ENABLED` unset and omit all ID Flow worker settings.
2. Keep `Exchange.Adapter=Fake`, `Directory.GroupIds=[]`, the existing worker identity, and the existing broker configuration. Do not change service-account permissions.
3. Submit one approved synthetic new account in the exact Automation-Lab OU. A different active Super Admin must approve it. Verify exact attributes, disabled state, no group additions, no password in the payload or logs, and collision rejection. Do not use a real employee or modify an existing account.
4. Restore the saved settings and registration, return both portal and worker to Simulation, and verify worker health and broker contact. Keep the synthetic account disabled; removal requires its own approval.

No WindowsLab job has been run in this Cloud session. Current LACC04 release, health, gMSA status, and mode remain unverified until an authorized authenticated host check is available.

## Exchange validation

Do not validate against the historically reported Exchange 2016 host. Microsoft support for Exchange Server 2016 ended October 14, 2025. An administrator must first confirm a supported Exchange target, an isolated lab recipient/mailbox database, the approved `LACCExchangeSvc` identity and rotation owner, and effective scoped RBAC. Do not broaden the worker gMSA.

After separate written authorization, validate Kerberos authentication and only the documented commands (`Get-User`, `Get-Mailbox`, and the approved `Enable-Mailbox` path) against disposable objects in the approved OU and isolated database. Verify out-of-scope OU/database requests are rejected, the database provisioning exclusion remains unchanged, and interrupted or uncertain writes enter manual reconciliation. Keep the worker in Simulation until the coordinated Preview and worker mode is approved. No Exchange connection or write was attempted in this task.

## Feenics acceptance

The current Feenics tenant's API entitlement, API version, service-account scopes, and sandbox are unconfirmed. ACRE's public documentation describes REST and SDK access, but that does not prove tenant entitlement. The existing vendor inquiry is a draft and has not been sent.

Before any integration test, have the Feenics owner and vendor confirm the supported tenant endpoint/version, API entitlement, least-privilege OAuth scopes, synthetic non-production tenant, required person/card/access-level fields, and location-to-facility mapping. Limit initial acceptance to authorized read-only discovery and synthetic responses. Do not create/update people, assign cards or access levels, or enable access-control writes. Keep CA4K deferred.

## Inventory collection pilot

Use only a disposable database and a synthetic complete-export fixture. Do not export, collect, stage, or import LACC inventory records for this pilot.

The portal's `scripts/import-inventory.mjs` validates export metadata and row counts, unique source IDs and asset codes, custody references, and conflicting open assignments before it prints a dry-run summary. Without `--apply`, it prints only the source SHA-256, table counts, and `dry-run` mode. Its apply path uses a transaction and advisory lock, treats an identical source hash as a no-op, avoids re-importing unchanged rows, and rejects changed rows for reconciliation.

For the synthetic pilot:

1. Create a disposable database from the current schema and a fixture containing synthetic assets, people, active assignments, and assignment history.
2. Run the default dry-run and retain only the hash/count summary. Verify duplicate IDs/codes, missing references, conflicting active assignments, and record-count mismatches fail validation.
3. Apply only to the disposable database, then run `scripts/verify-inventory.mjs` and compare source and operational counts.
4. Dispose of or restore the database snapshot after verification. Transaction rollback covers failed imports; a completed import has no automatic inverse, so a disposable database or full pre-test snapshot is required for rollback.

The source-system owner, authoritative export scope, field mapping, retention, and real-data handling approval are still needed before a real collection pilot can be scheduled.

## Release gates still requiring people

- LACC IT administrator: approve an authenticated path to LACC04 and the exact AD-only WindowsLab test window; then run the host-side version, health, broker, gMSA, and Simulation checks.
- Portal/Vercel owner: confirm the exact protected Preview target and isolated database before any Preview service setup or mode change.
- Exchange administrator: confirm a supported target, disposable lab objects, service identity ownership, and the scoped RBAC result.
- Feenics owner/vendor: confirm entitlement, endpoint/version, scopes, sandbox, and facility/data mapping.
- Inventory owner: confirm source authority, export scope, field mapping, and data-retention rules before any real records are handled.
- Code-signing owner: approve the existing certificate and signer thumbprint before a package can be signed or installed.
