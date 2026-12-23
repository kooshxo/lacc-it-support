# IT automation release-candidate acceptance

Prepared for review. This checklist does not authorize a WindowsLab mode change, hosted setting changes, live account operations, access-control writes, or Production changes. Keep ID Flow out of scope and CA4K deferred until supported API access is confirmed.

Portal source includes `db/migrations/0008_windowslab_ad_only.sql`. CI applies it only to a disposable PostgreSQL database. No hosted database migration was run in this task. A Preview migration requires separate authorization and a read-only preflight for non-AD WindowsLab jobs or worker registrations; resolve any matches without deleting evidence. Production remains untouched.

## AD-only WindowsLab

Before a separately approved test window, confirm the protected Preview target and isolated database, approved Windows management host and test OU, worker package/version, health and broker contact, execution mode, worker registration and capability list, service identity and gMSA health, rollback snapshot, synthetic test identity, and independent approver. Do not display credentials or use real employee data.

During the separately approved window:

1. Keep the portal and worker in Simulation until the coordinated test starts. If WindowsLab is approved, set both to WindowsLab together and allow only `AD_ACCOUNT_CREATE`. Keep ID Flow disabled and unconfigured.
2. Keep Exchange in Fake mode, the directory group allowlist empty, and the existing service and broker configuration unchanged.
3. Submit one synthetic new account in the approved test OU. Require approval by a different active Super Admin. Verify exact attributes, disabled state, no group additions, no password in payload or logs, and rejection of an existing-name collision and non-AD work.
4. Restore the saved settings and worker registration, return both sides to Simulation, and verify health and broker contact. Keep the synthetic account disabled; cleanup needs separate approval.

No WindowsLab request or live account operation was performed for this release candidate. Current host and worker state must be checked by an authorized operator before acceptance.

## Exchange validation

Do not validate against an unsupported or historically reported Exchange target. An Exchange administrator must confirm a supported target, isolated lab recipient and mailbox database, the scoped service identity and rotation owner, and effective RBAC. Keep the worker gMSA unchanged.

After separate authorization, validate Kerberos and only the documented commands against disposable objects in the approved scope. Verify out-of-scope recipient/database requests are rejected, provisioning exclusions remain intact, and interrupted or uncertain writes require manual reconciliation. Keep the worker in Simulation until a coordinated Preview and worker acceptance window is approved. No Exchange connection or write was attempted for this release candidate.

## Feenics acceptance

Confirm the tenant's API entitlement, supported endpoint and version, least-privilege service-account scopes, synthetic non-production tenant, required person/card/access-level fields, and location-to-facility mapping with the Feenics owner and vendor. Limit initial acceptance to authorized read-only discovery and synthetic responses. Do not create or update people, assign cards or access levels, or enable access-control writes. Keep CA4K deferred.

## Inventory collection pilot

Use only a disposable database and a synthetic complete-export fixture. Do not export, collect, stage, or import organizational inventory records for this pilot.

The importer validates export metadata, row counts, unique source IDs and asset codes, custody references, and conflicting open assignments before showing a dry-run summary. The apply path uses a transaction and advisory lock, treats an identical source hash as a no-op, avoids re-importing unchanged rows, and rejects changed rows for reconciliation.

1. Create a disposable database from the current schema and a fixture with synthetic assets, people, active assignments, and assignment history.
2. Run the default dry-run and retain only the hash/count summary. Verify duplicate IDs/codes, missing references, conflicting active assignments, and record-count mismatches fail validation.
3. Apply only to the disposable database, then run the inventory verification script and compare source and operational counts.
4. Dispose of or restore the database snapshot after verification. Transaction rollback covers failed imports; a completed import has no automatic inverse, so a disposable database or full pre-test snapshot is required.

The source-system owner must approve the authoritative export scope, field mapping, retention, and data handling before a real collection pilot is scheduled.

## Human acceptance owners

- **Infrastructure administrator:** approve the authenticated maintenance path and AD-only test window; verify worker health, release version, broker contact, gMSA status, and Simulation mode from the authorized host.
- **Preview owner:** confirm the protected Preview target and isolated database before any Preview service setup or mode change.
- **Exchange administrator:** confirm the supported target, disposable lab objects, service identity ownership, and scoped RBAC.
- **Feenics owner/vendor:** confirm API entitlement, endpoint/version, scopes, sandbox, and facility/data mapping.
- **Inventory owner:** confirm the source authority, export scope, field mapping, and retention rules before any real records are handled.
- **Code-signing owner:** approve the existing certificate and signer thumbprint before the worker package is signed or installed.
