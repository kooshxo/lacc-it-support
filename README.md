# LACC IT Support Portal

The LACC IT Support Portal is an internal, responsive operations interface for the Latin American Community Center IT team. It is a better view over the existing Google Sheet—not a parallel ticket database.

## Source of truth

The master Google Sheet remains authoritative. Each imported ticket retains its source sheet/tab and row reference. The portal reads form-response rows, normalizes them for search and display, and writes completion changes back to that same row. Original bilingual request text, requester details, site, department, category, supervisor data, historical notes, and historical staff values are preserved.

Historical rows are considered resolved when the sheet has a completion-like value, a valid completion date/timestamp, or a real value in **Staff working the request / staff tomando la solicitud**. `TBD`, blank, `N/A`, and whitespace-only values are not staff evidence. This keeps worked historical tickets out of the Received queue while allowing an untouched request to remain visible.

The completion editor writes the existing sheet fields: technician/staff name, resolution notes, solved status, solved date, and completion timestamp. Resetting a ticket to Received clears those completion fields and its resolution note. The portal does not add attachments or a separate requester-message workflow.

## Staff access

The app has exactly three roles: `TECHNICIAN`, `ADMIN`, and `SUPER_ADMIN`. Google sign-in remains the default migration path; Microsoft Entra sign-in is opt-in with `AUTH_PROVIDER=microsoft-entra-id`. Either provider requires an active role row in PostgreSQL bound to a stable provider identity (Google subject, or Entra tenant/object ID). A company email domain or email allowlist alone never grants access. See [SECURITY.md](./SECURITY.md).

Legacy workbook roles `IT_AGENT` and `ADMIN` map to `TECHNICIAN` and `ADMIN`; ordinary `EMPLOYEE` rows are not promoted. Review and assign staff roles explicitly before changing identity providers.

## Automation foundation status

The repository contains a locally verified PostgreSQL schema for user roles, automation jobs, approvals, attempts, onboarding operation plans, worker capabilities, and audit events. Submission writes the initial operation plan transactionally. Authenticated submission/status, Super Admin approve/reject and identity management, audit history, and an outbound worker broker are implemented locally. Standalone Exchange, AD, and ID Flow jobs can be approved and claimed by capability. Employee onboarding runs AD, optional Exchange, cardholder, and badge steps in order, records each result, retries from the first incomplete step, and preserves completed steps. AD and ID Flow results are simulation-only; the Exchange fake remains default, with an unverified Windows Development-only remote adapter. Status includes an execution mode so simulation is visible. No production connector is active. Vercel Preview uses `LACCPREVIEW_DATABASE_URL` only when `VERCEL_ENV=preview` and `DATABASE_URL` is unset; Production continues to require its own `DATABASE_URL`.

## Local verification

```text
pnpm install
$env:DATA_BACKEND="fixture"
$env:AUTH_BYPASS="true"
pnpm dev
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

The PostgreSQL integration suite requires a disposable PostgreSQL database with `db/migrations/0001_automation.sql` applied. Set `DATABASE_URL` to that test database and run `pnpm test:integration`. Never point local tests at a production database.

For an actual portal-to-.NET local simulation, build the sibling worker in Release, apply the migration to a disposable local database named with an `lacc_sim`, `lacc_test`, or `lacc_onboarding` prefix, then run `pnpm test:worker-e2e` with a `DATABASE_URL` that uses the local PostgreSQL Unix socket. The harness rejects TCP URLs and non-disposable database names, compares the connected cluster identifier with local `pg_controldata`, binds both apps to loopback, seeds only synthetic users/jobs, and verifies the four persisted onboarding steps. Ports 3409 and 5080 must be free. It explicitly sets the Exchange adapter to `Fake` and performs no directory, ID Flow, or printer operation.

Fixture mode is deliberately blocked in production. Configure `.env.local` from `.env.example` and use `DATA_BACKEND=graph` only after the canonical `.xlsx` and delegated Microsoft authorization are ready.

## Routes

- `/it` — Received-first Support Inbox with search, filters, ticket detail, and completion/reset actions.
- `/it?state=ALL` — All Tickets view with 10-ticket pagination.
- `/users` — requester directory keyed by normalized lowercase email, with search and ticket history links.
- `/admin` — administrator diagnostics.
- `/requests/new` — employee submission flow when enabled.
- `POST /api/automation/jobs` — authenticated Admin/Super Admin job submission; every request starts pending approval.
- `GET /api/automation/jobs/{jobId}` — status-only response for the requester or a Super Admin.
- `GET /api/automation/jobs` — pending jobs and immutable parameters for Super Admin review.
- `POST /api/automation/jobs/{jobId}/decision` — same-origin Super Admin approval/rejection; approval queues the job.
- `GET /api/automation/users` and `PATCH /api/automation/users` — Super Admin listing and role/active-state updates for existing users.
- `POST /api/automation/users` — Super Admin creates a provider-bound user using a stable Google subject or tenant-pinned Entra object ID.
- `GET /api/automation/audit?before={eventId}` — newest-first Super Admin audit history, 100 events per page.
- `POST /api/automation/worker/claim` — worker bearer token plus capability request; returns a five-minute lease or 204.
- `POST /api/automation/worker/jobs/{jobId}/renew` — extends an unexpired lease only for its active, authenticated owner.
- `POST /api/automation/worker/jobs/{jobId}/complete` — worker bearer token plus lease token and outcome.
- LACC Inventory — external link to `https://lacc-asset-tracker.vercel.app`.

The desktop queue uses a shared flexible grid for headers and rows. Mobile navigation collapses into a hamburger menu, and ticket details remain usable on narrow screens.

## Local development

```powershell
pnpm install
Copy-Item .env.example .env.local
pnpm dev
```

Run the checks before publishing:

```powershell
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

The self-contained Windows x64 worker package can be produced with the command in [DEPLOYMENT.md](./DEPLOYMENT.md), but it must not be installed for production until a real Exchange adapter, current supported Exchange target, service identity, and secure token storage are approved.

Fixture mode is for local development only. Ticket data remains in the configured Google Sheets or Microsoft Graph Excel source. No hosted database migration, production Entra setup, worker polling API, or real infrastructure connector is active. See [DEPLOYMENT.md](./DEPLOYMENT.md) and [SECURITY.md](./SECURITY.md).

## Configuration

Required values are documented in `.env.example`. Identity authorization also requires active database role rows bound to stable provider subjects. Keep `.env.local` out of version control and configure production values only after the database, provider, and role migration are reviewed.

## Project documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — data flow and route/component boundaries.
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Vercel deployment and environment setup.
- [SECURITY.md](./SECURITY.md) — OAuth, secret handling, and operational safeguards.
- [RESEARCH.md](./RESEARCH.md) — source-sheet observations and normalization decisions.

## Data schema and end-to-end behavior

### Google Sheet row mapping

The Google Form response tab is read as a positional row. The repository keeps the original row number as the immutable source reference (`google-row-N`, displayed as `GS-N`). Current source columns are:

| Column | Source meaning              | Portal use                                                                                                   |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A      | Submitted timestamp         | `createdAt`; rows older than the active retention cutoff are omitted from the operational import.            |
| B      | Requester name              | Display and requester directory label.                                                                       |
| E      | Requester email             | Trimmed/lowercased requester identity and search key.                                                        |
| F      | Department                  | Department filter and ticket metadata.                                                                       |
| G      | Site/location               | Site filter, ticket header, and site history.                                                                |
| H      | Original request/detail     | Primary bilingual description.                                                                               |
| I      | IT need/category            | Category, subject seed, and category filter.                                                                 |
| K      | Was it solved?              | Explicit completion signal (`Yes`, `Solved`, `TRUE`, `Done`, and equivalent values).                         |
| L      | Category/type detail        | Secondary category data when present.                                                                        |
| M      | How was the problem solved? | Resolution notes written by the completion flow.                                                             |
| O      | Date case was solved        | Solved date written as `YYYY-MM-DD`.                                                                         |
| P      | Completed with time stamp   | Completion marker written as `TRUE` or `FALSE`; it is never populated with an ISO timestamp.                 |
| R      | Staff working the request   | Historical handler/completer. `TBD`, blank, `N/A`, and similar placeholders mean no completed work evidence. |

The mapping is centralized in `src/lib/google-sheets/repository.ts`; writes use the source row reference through `updateGoogleSheetIntakeRow`, so the app updates the master row rather than creating a disconnected ticket.

### Normalization and status rules

Every imported row receives an immutable internal ID and a `GS-<source row>` display number. Email keys are lowercase and trimmed. Missing values render as `—`. `isTicketResolved` in `src/lib/domain/resolution.ts` is the single resolution rule: a completion-like K value, a valid O/P date or timestamp, or a real R staff value makes a ticket resolved. This intentionally treats historical staff as evidence of completed work, not as a current assignment.

The operational state model is deliberately small:

- **Received (`NEW`)** — no reliable completion evidence; shown in the default inbox.
- **In progress (`IN_PROGRESS`)** — an app-only coordination state; it does not overwrite the Sheet completion fields.
- **Resolved (`RESOLVED`)** — completion data is present and excluded from the default Received queue.

Saving Resolved writes K=`Yes`, O=`YYYY-MM-DD`, P=`TRUE`, R=`<logged-in staff name>`, and M=`<resolution note>` when supplied. Resetting to Received writes K=`FALSE`, O=``, P=`FALSE`, R=`TBD`, and clears M. Original request, requester, department, site, category, supervisor, and historical values are preserved.

### Application flow

1. `src/lib/google-sheets/client.ts` reads the configured spreadsheet through Google OAuth.
2. `GoogleSheetTicketRepository` maps and normalizes rows, applies the date cutoff, and calculates status.
3. `/it` renders the Received-first queue; `/it?state=ALL` renders paginated history; `/users` groups requesters by normalized email.
4. Ticket detail actions call `/api/tickets/[ticketNumber]`, which validates staff authorization and expected row version.
5. The repository writes the matching source row and returns the updated representation. No attachment storage or requester-message side channel is used.

### Security and collaboration model

Google OAuth is the default provider; Microsoft Entra is an opt-in provider. Both require an active database user mapped by stable subject. Secrets stay in environment-variable storage and are never committed. The current workflow builds and tests changes; no production deployment was performed for this task.

On the free plan, GitHub cannot enforce branch protection on this private personal repository. The repository therefore includes `.github/workflows/auto-pr.yml`: every push to a non-`main` branch opens one review PR automatically (and later pushes update that same PR). Production remains the `main` branch; review and merge are still manual. A GitHub Team/Enterprise organization can replace this workflow with enforced branch protection and required approvals.
