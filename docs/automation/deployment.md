# Automation deployment notes

> This document was carried forward from the original automation checkpoint. The recovered Production application also includes SQL-backed ticketing, inventory, agreements and IT operations. Preserve the existing root deployment instructions for those features. Individual OAuth is explicitly enabled with `AUTH_PROVIDER`; shared Credentials login remains available for legacy ticketing. Automation UI is at `/automation`. Initial UI testing uses `pnpm preview:roles`; no OAuth setup is required locally. See [the recovery report](RECOVERY.md) and the root README.

The current cross-repository status is in the [automation project checkpoint](checkpoint.md). It supersedes older statements below about Preview bootstrap, worker deployment, and completed Simulation QA.

# Deployment and operations

## Current activation status

Production activation of the new automation workflow remains blocked. The isolated Preview branch is deployed with its automation database and role-bound Entra access, and the worker is reported deployed to LACC04 in Simulation. The hosted composite Simulation workflow is independently reported verified. No Production automation database, worker credential, network path, or service-account permission was configured as part of that Preview work. Live AD/Exchange execution, ID Flow writes/printing, and Feenics/CA4K integrations remain unverified or unimplemented. Do not activate live provisioning or apply an automation migration to Production.

The existing ticket repositories remain Google Sheets and Microsoft Graph Excel. Their production credentials and workbook configuration are environment-specific and must be confirmed by the LACC owner; this repository does not contain or inspect those values.

## Local portal development

Use synthetic data and a local `.env.local` copied from `.env.example`:

```powershell
pnpm install
Copy-Item .env.example .env.local
$env:DATA_BACKEND = "fixture"
$env:AUTH_BYPASS = "true"
pnpm dev
```

`AUTH_BYPASS` is ignored in production code. Never set it in a hosted environment.

## Local PostgreSQL verification

Use a disposable PostgreSQL 17 database only. Apply the schema, set `DATABASE_URL` to that local database, and run the integration suite:

```powershell
psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f db/migrations/0001_automation.sql
pnpm test:integration
```

For hosted application traffic, the intended configuration is a pooled Neon `DATABASE_URL`; migration tooling must use a direct, non-pooled URL. The isolated Preview database is configured separately. Never print or commit database URLs.

## Authentication configuration names

- `AUTH_PROVIDER` — optional. When unset, only the legacy shared Credentials sign-in is available; set `microsoft-entra-id` to enable individual Entra sign-in.
- `AUTH_ENTRA_TENANT_ID` — single Entra tenant GUID used as the OIDC issuer.
- `AUTH_MICROSOFT_ENTRA_ID_ID` and `AUTH_MICROSOFT_ENTRA_ID_SECRET` — Entra application credentials.
- `DATABASE_URL` — server-only PostgreSQL connection string; users must have an active `application_users` row bound to their provider's stable subject.
- `AUTH_SECRET` — Auth.js session encryption secret.
- `AUTOMATION_UPN_SUFFIX` — non-secret DNS suffix used only to suggest the onboarding UPN. Set it only after the directory administrator confirms the current suffix. If unset, the UPN field stays blank and requires an explicitly approved value; do not guess from the work-email domain.

### MCP service route (Preview only, disabled by default)

Enable this only after an authorized administrator reviews `docs/tunnel/ADMIN-SETUP.md` and confirms the selected environment is the protected LACC automation Preview deployment and its isolated database. Configure these variables in Preview only:

- `AUTOMATION_MCP_ENABLED=true`
- `AUTOMATION_MCP_REQUESTER_ID` — UUID of the existing active ADMIN or SUPER_ADMIN who is accountable for MCP-submitted requests.
- `AUTOMATION_MCP_TOKEN_SHA256` — lowercase SHA-256 digest of a random 32-byte URL-safe bearer token. Do not place the raw token in Vercel.
- `AUTOMATION_MCP_TOKEN_EXPIRES_AT` — UTC ISO timestamp within 90 days. Rotate the token and digest before expiry.

The LACC04 adapter separately stores the raw service token and a dedicated Preview deployment-protection bypass token using Windows DPAPI. It must call only a protected `lacc-it-support-git-…-gaiasystems.vercel.app` branch Preview; the adapter rejects Production and other hosts. Never configure these MCP values in Production or use a Production bypass token. The service actor is refreshed from `application_users` on each request, its active role is checked each time, every submission is forced pending independent Super Admin approval, and no MCP approval endpoint exists. Rotation is performed by updating the Preview digest/expiry and re-protecting the LACC04 token through the approved administrator procedure.

Individual Google and Entra sign-ins require a matching active `application_users` row. Google uses its stable OIDC subject; Entra uses the tenant/object-ID pair. The shared Credentials account remains available for legacy ticketing and has no automation role mapping. No production values are provided. A tenant administrator must verify the application registration, callback URL, allowed account type, secret lifecycle, and authorized object IDs before enabling Entra.

### Entra setup for the isolated Preview branch

In Microsoft Entra admin center, register a single-tenant web application for accounts in this organizational directory only. Add this exact Web redirect URI:

```text
https://lacc-it-support-git-feature-automation-e9ba20-kooshxos-projects.vercel.app/api/auth/callback/microsoft-entra-id
```

The Auth.js provider requests `openid profile email User.Read`; `User.Read` is delegated Microsoft Graph access used by the provider's profile-photo lookup. No Graph application permissions, group claims, or role claims are used for application authorization. The app checks the tenant ID and object ID against `application_users` on each protected request.

For this Preview branch only, configure `AUTH_PROVIDER=microsoft-entra-id`, `AUTH_ENTRA_TENANT_ID`, `AUTH_MICROSOFT_ENTRA_ID_ID`, `AUTH_MICROSOFT_ENTRA_ID_SECRET`, and a unique `AUTH_SECRET`. Store the client secret and session secret as sensitive Vercel Preview variables scoped to Git branch `feature/automation-integration`. Do not copy Production credentials.

After Entra is enabled, seed only the first verified individual identity as `SUPER_ADMIN` using `db/seed/first-super-admin.sql` against the isolated Preview database. The Super Admin can then add verified users as `TECHNICIAN` or `ADMIN` in the user-management interface. Map users by Entra tenant ID plus object ID; email is display data only. Never assign automation roles to the shared Credentials account.

For Vercel Preview only, the automation database client can use the Neon integration variable `LACCPREVIEW_DATABASE_URL` when `DATABASE_URL` is unset and `VERCEL_ENV` is exactly `preview`. Production never falls back to that variable. Verify that the Neon integration points to the isolated preview project before deploying.

## Initial Production Super Admin bootstrap (not applied)

After a database owner approves a non-production migration, an operator can seed the first Super Admin using the verified provider identity. The SQL parameter variables prevent values from being interpolated as SQL syntax:

```powershell
psql "$env:DATABASE_URL" `
  -v email="authorized.staff@example.org" `
  -v display_name="Authorized Staff" `
  -v legacy_employee_uid="" `
  -v google_subject="" `
  -v entra_tenant_id="<verified-tenant-guid>" `
  -v entra_object_id="<verified-object-guid>" `
  -v ON_ERROR_STOP=1 `
  -f db/seed/first-super-admin.sql
```

Use a verified Google subject instead by setting `google_subject` and leaving both Entra values empty. The seed script creates a single `SUPER_ADMIN` identity; it does not grant access based on email or domain alone. The script has not been run against Production. Preview identities were provisioned through the authorized Preview flow; consult the current checkpoint.

## Future machine placement

The intended topology is Vercel for the staff portal and broker, Neon for durable job/approval/audit data, and a separate internal domain-joined Windows worker making outbound HTTPS polling requests. An ID Flow workstation connector may be separate. The worker can be packaged as a self-contained Windows x64 executable, but it is not safe to install for production operation yet: the Exchange remote PowerShell adapter is Development-only and unverified, while AD and ID Flow outcomes are simulations. The application explicitly blocks Production/Staging environments.

### Reproducible Windows package build

Run this on a development machine with the .NET 10 SDK. It creates a self-contained, single-file Windows x64 publish directory; it does not install or start a Windows service:

```powershell
dotnet publish .\LACC.Exchange.Worker\LACC.Exchange.Worker.csproj `
  --configuration Release `
  --runtime win-x64 `
  --self-contained true `
  -p:PublishSingleFile=true `
  -p:IncludeNativeLibrariesForSelfExtract=true `
  --output .\artifacts\exchange-worker\win-x64
```

The current source package registers Windows Service lifetime. **Do not install this artifact as a production worker yet**: startup intentionally refuses non-Development/Testing environments. The remote Exchange adapter can only be selected explicitly in Development on Windows; AD and ID Flow operations return simulation-only outcomes. A Windows Server 2016 x64 machine is listed as supported for .NET 10 by Microsoft, but the intended separate worker host OS remains unknown; do not install custom software on the Exchange server without separate approval.

The environment facts in the project brief are user-supplied, not reverified infrastructure state. In particular, Microsoft lists Exchange Server 2016 support ending October 14, 2025, and lists build `15.1.2507.61` as the October 2025 security update. A current supported Exchange target and current servicing state must be verified with the administrator before connector work. See [Microsoft's Exchange lifecycle record](https://learn.microsoft.com/en-us/lifecycle/products/exchange-server-2016) and [build table](https://learn.microsoft.com/en-us/exchange/new-features/build-numbers-and-release-dates).

## Production checklist still required

- Complete and review the user/role migration without promoting ordinary `EMPLOYEE` records.
- Verify and migrate existing users with their stable provider identities, then assign approved roles and bootstrap the first Super Admin. The local UI/API for creating provider-bound users and updating roles is implemented, but no production user migration or identity verification has been run.
- Validate and operate per-step onboarding orchestration in a controlled environment. Onboarding plans, same-lease step outcomes, retries that preserve completed steps, and manual reconciliation are locally implemented and cross-repository simulated. Real AD and ID Flow execution remains unsupported; their worker results are simulation-only. Current job leases last five minutes and renew while the worker confirms ownership; a timeout or rejected renewal stops processing and leads to manual reconciliation.
- Validate the Development-only Exchange adapter only in an approved isolated lab. Production activation still requires a supported target, least-privilege identity, server-side RBAC/constrained endpoint, and reviewed security design.
- Create and test a Neon branch migration with synthetic data; obtain database-owner approval before any production migration.
- Verify Entra tenant and application registration with an administrator.
- Verify worker host OS/runtime compatibility, outbound HTTPS route, service identity, and least-privilege AD/Exchange permissions.
- Validate supported Exchange management methods, mailbox database selection, ID Flow record creation/ID allocation, and print-result reconciliation in an approved isolated environment.
- Prepare backed-up migration/rollback and recovery procedures before deployment.

## Machine-by-machine state

- **Vercel portal:** source changes are local only. No deployment or production environment variables were changed.
- **Neon PostgreSQL:** local integration tests use disposable PostgreSQL 17. The automation migration was also applied to the separate `lacc-unified-preview` Neon project, default branch `main`, after verifying that the Vercel Preview integration's project ID matches that project and differs from `lacc-unified-production`. Existing `lacc_tickets` (4,328 rows) and `inventory_assets` (89 rows) counts were unchanged; the new `application_users` table is empty. No production database was touched.
- **Internal worker host:** the Windows x64 package command above is verified from this source; no service has been installed. Required worker settings are `AUTOMATION_BROKER_URL`, `AUTOMATION_WORKER_TOKEN`, and `JobStorage__ConnectionString`. Register only the worker capabilities it is approved and configured to execute; store a token digest rather than the raw token. Secret storage and service identity still need administrator approval.
- **Exchange/AD systems:** no live connection, service identity, RBAC entry, or software installation exists. The optional Exchange client adapter has not been run against a server. AD results are simulation-only.
- **ID Flow workstation and printer:** no helper, Access driver, database write, print command, or badge output exists. The .NET worker can report a simulation-only result for cardholder and print job contracts.

No production deployment, hosted migration, credential access, Exchange/AD connection, or badge printing has been performed.
