# Architecture

## Current source layout

The portal is a Next.js App Router application. Ticket reads and writes still use the existing Google Sheets or Microsoft Graph Excel repositories selected by `DATA_BACKEND`; ticket records have not moved to Neon. Authentication and authorization run on the server through Auth.js and active application-user records.

When enabled through `AUTH_PROVIDER`, Entra sign-in uses a tenant-specific issuer and resolves users by the immutable tenant/object ID pair in the `application_users` table. Google sign-in resolves users by the stable OpenID Connect subject in the same table. When `AUTH_PROVIDER` is unset, only the legacy shared Credentials sign-in is available, and it has no automation role mapping. Email is display/contact data and is never used as the authorization key.

## Automation database foundation

`db/migrations/0001_automation.sql` defines PostgreSQL tables for application users, worker capabilities, jobs, approvals, attempts, onboarding steps, and append-only audit events. It enforces unique submission keys per requester, immutable job parameters, and approval payload equality. It also prevents a requester from approving their own job.

The server-only PostgreSQL pool uses `DATABASE_URL` and Vercel's database-pool lifecycle helper. Schema application is an explicit operator action; no migration has been applied to a hosted Neon database. The migration is verified against a disposable local PostgreSQL 17 instance.

`application_users.legacy_employee_uid` preserves the prior ticket-system user identifier so previously created tickets remain discoverable during a reviewed migration. `POST /api/automation/jobs` creates an approval-pending job transactionally with a requester-scoped idempotency key, canonical payload hash, pending approval record, and submission audit event. `GET /api/automation/jobs/{jobId}` returns status only to the requester or a Super Admin. Strict typed payload validation rejects password, photo, and arbitrary-command fields. Cookie-authenticated mutation routes require a same-origin JSON request and read the body through a byte-limited stream.

Submission also creates the job's initial operation plan in `automation_job_steps` in the same transaction. Employee onboarding always includes the AD-account step and adds mailbox, cardholder, and badge steps only when requested. The broker advances each step under the job's lease and persists individual outcomes before starting the next step.

`GET /api/automation/jobs` exposes pending parameters only to Super Admins. `POST /api/automation/jobs/{jobId}/decision` atomically approves and queues or rejects a pending job; the database binds the decision to the immutable parameter hash and records the decision audit event. The Super Admin console on `/admin` can create provider-bound identities, update existing roles/active state, and page through audit history. Identity creation requires the currently configured provider's stable ID; email is contact data only. Role changes preserve an active Super Admin and are audited.

The separate `/api/automation/mcp/jobs` service route is disabled by default and is intended for the LACC04 MCP adapter on the protected Preview deployment. It authenticates a fixed, active ADMIN/SUPER_ADMIN by a SHA-256 token digest plus a token expiry of at most 90 days, then accepts only typed AD-account or ID Flow cardholder requests referencing an existing onboarding record. The route builds identity fields server-side and forces independent approval for every request. Its status route only returns jobs owned by that fixed requester and omits raw worker outcomes and payload data. It cannot make approval decisions or reach AD, Exchange, a badge controller, inventory, or pantry databases directly.

The worker API authenticates a bearer token by its stored SHA-256 digest and intersects requested capabilities with both the worker allowlist and the standalone capabilities: `AD_ACCOUNT_CREATE`, `EXCHANGE_MAILBOX_ENABLE`, `IDFLOW_CARDHOLDER_CREATE`, and `IDFLOW_BADGE_PRINT`. The composite `EMPLOYEE_ONBOARDING` capability is claimable only when the worker also has every requested sub-operation capability. It claims jobs with a five-minute lease and records attempts and audit events. An active lease can be renewed only while it is unexpired and held by the active authenticated worker; expiry comparisons use the PostgreSQL clock. Claim and renewal responses include the server lease duration, and the .NET worker schedules renewals from that duration without comparing host wall clocks. It cancels work if renewal is rejected or times out, then reports an uncertain outcome for reconciliation. Each onboarding step is reported under the same job lease; successful steps persist immediately, retries skip them, and incomplete uncertain steps enter `MANUAL_RECONCILIATION`. A known failure retries up to three times. AD and ID Flow operations are conspicuous simulations with no external side effect; the default Exchange adapter is fake, and the optional Windows remote PowerShell adapter is Development-only and not lab-verified. Job status derives `executionMode` from the requested steps and, when present, the recorded Exchange outcome: it reports `SIMULATION_ONLY`, `MIXED_SIMULATED`, or `WORKER_DEFINED` until the Exchange outcome is known.

## Application roles

The application role set is exactly `TECHNICIAN`, `ADMIN`, and `SUPER_ADMIN`. Technicians can manage tickets. Admins and Super Admins can submit provisioning jobs. Only Super Admins can inspect pending parameters, decide jobs, view audit history, or change existing application-user role/active state. The service and database both reject self-approval.

Legacy workbook assignments map `IT_AGENT` to `TECHNICIAN` and preserve `ADMIN`. Ordinary legacy `EMPLOYEE` rows are not promoted to support staff and do not pass the new staff-role lookup. Review and assign roles explicitly before enabling a new identity source.

## Unverified boundaries

- The current Entra tenant, client registration, production application-user role assignments, Vercel variables, and Neon project are **unknown**.
- Existing application users must be migrated with stable provider subjects and any legacy ticket UID before rollout; the first-Super-Admin seed is present, but no bulk user migration has been run.
- Exchange, Active Directory, and ID Flow configuration details are **user-supplied** and have not been verified from this source tree or a live system. Microsoft records Exchange Server 2016 end of support as October 14, 2025; a current supported Exchange target must be confirmed before a real adapter is enabled.
- User-supplied AD discovery describes naming conventions and candidate groups, but administrator confirmation and secure temporary-password delivery are unresolved. User-supplied ID Flow discovery does not establish who assigns the Access primary key or the photo binary format; no direct MDB writer or print command is implemented, and `/userfields` is not treated as persistent record creation.
- No production ticket workbook, Neon database, Exchange system, directory, badge workstation, or printer has been accessed or modified.
- Ticketing remains on its existing spreadsheet repositories until a separately reviewed migration is implemented.
