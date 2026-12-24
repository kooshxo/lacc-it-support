# Security

## Implemented controls

- Sign-in requires an active `application_users` record bound to a stable provider identity; company email-domain membership alone is insufficient.
- Entra is pinned to `AUTH_ENTRA_TENANT_ID`; role lookup uses the tenant/object-ID pair. Google role lookup uses the stable OpenID Connect subject. When `AUTH_PROVIDER` is unset, the only sign-in is the legacy Credentials provider, which has no automation role mapping.
- User email is display/contact data, not the authorization key. Role lookup repeats on each protected request.
- Application role values are restricted to `TECHNICIAN`, `ADMIN`, and `SUPER_ADMIN`. Provisioning submission and approval policy helpers deny technicians from submission and prevent self-approval.
- `AUTH_BYPASS=true` is ignored in production. Fixture data is intended only for local development/tests.
- The PostgreSQL schema binds each approval to immutable job type, requester, and payload fields; requires an active Super Admin; prevents self-approval and deletion of approval evidence; enforces job-state transitions; and makes audit events append-only.
- Job submission records the requester, idempotency key, payload hash, pending approval, and audit event in one transaction. Status reads reveal no payload and enforce requester/Super Admin access.
- The MCP service API fails closed unless `VERCEL_ENV=preview`, the Preview-only enable flag, token digest, expiry, and fixed requester UUID are configured. Its HTTPS bearer token is compared in constant time; every request resolves the currently active portal user and allows only an existing `ADMIN` or `SUPER_ADMIN`.
- MCP submission accepts only one AD account operation tied to an existing onboarding record. It derives employee identity from the portal database, uses a stable requester/source/operation idempotency key, and forces independent approval even when the bound requester is a Super Admin. The API cannot approve jobs or provide requester identity. ID Flow remains outside this restricted MCP surface.
- MCP result reads are constrained to the configured requester and append a `MCP_STATUS_READ` audit event. The response allowlists AD job/step states, attempt counts, execution mode, and known result/error codes; it never returns payloads, names, email addresses, free-text worker summaries, or logs.
- Pending job parameters, approval decisions, user-role changes, and audit history are restricted to Super Admins. Decisions lock the job and approval rows in one transaction; database triggers bind the decision to the immutable payload hash and append the decision audit event.
- Cookie-authenticated automation mutations require an exact same-origin `Origin`, JSON content type, and streamed body-size limit (32 KiB for job submission; 2 KiB for decisions and role changes). Role updates cannot demote the caller or leave zero active Super Admins.
- Worker credentials are bearer tokens whose SHA-256 digests are stored in PostgreSQL. A worker can claim only the intersection of its database allowlist and its requested capabilities; each completion must present the active worker's lease token. The Windows worker uses separately approved capabilities for the requested AD, Exchange, and onboarding Simulation operations.
- Known worker failures are retried at most three times. Expired leases and worker-reported uncertainty become `MANUAL_RECONCILIATION` instead of an automatic repeat that could duplicate an external side effect.
- The .NET host refuses to start outside Development/Testing because only `FakeExchangeGateway` is registered. This prevents simulated success from being reported as real mailbox provisioning.
- Server actions and route handlers must perform their own server-side authentication, authorization, and input validation; hiding UI controls is not an authorization boundary.
- `.env.local`, OAuth credentials, database URLs, worker tokens, workbook tokens, and other secrets must remain out of source control and logs.

## Current limitations

- Individual OAuth is disabled when `AUTH_PROVIDER` is unset; shared Credentials sign-in remains available for legacy ticketing only. Entra sign-in and role-bound identities have been exercised in isolated Preview. Production provider configuration and role assignments remain unverified.
- Environment-specific worker host, broker, and identity details are maintained in the private [worker checkpoint](https://github.com/kooshxo/LACC.Exchange.Automation/blob/codex/shared-it-admin-toolkit/docs/portal/automation/checkpoint.md). That dated record reports the worker in Simulation; this public page does not verify current host state. Production worker credentials and live connector writes remain outside this source review.
- Ticket data still lives in the existing spreadsheet repositories. Their cross-instance concurrency and operational recovery limits remain.
- No bulk application-user import has been run. The Super Admin interface can add users only for the currently selected provider using a stable provider identifier.
- No production connector, identity, service account, database migration, deployment, or infrastructure change has been activated.
- The MCP service route and its Preview configuration have not been enabled or deployed. The fixed active requester, random token digest, 90-day expiry, and deployment-protection bypass remain administrator-controlled setup values.

## Verification

Unit tests cover stable-provider-identity requirements, same-origin request enforcement, streamed body limits, application-role rules, and ticket policies. PostgreSQL integration tests cover active-user lookup by stable identity, approval-payload binding, decision authorization and audit, role changes, status transitions, and append-only audit events using a disposable local database. These tests do not establish production readiness.
