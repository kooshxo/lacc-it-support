# LACC IT Support Portal

The LACC IT Support Portal is an internal, responsive operations interface for the Latin American Community Center IT team. It is a better view over the existing Google Sheet—not a parallel ticket database.

## Source of truth

The master Google Sheet remains authoritative. Each imported ticket retains its source sheet/tab and row reference. The portal reads form-response rows, normalizes them for search and display, and writes completion changes back to that same row. Original bilingual request text, requester details, site, department, category, supervisor data, historical notes, and historical staff values are preserved.

Historical rows are considered resolved when the sheet has a completion-like value, a valid completion date/timestamp, or a real value in **Staff working the request / staff tomando la solicitud**. `TBD`, blank, `N/A`, and whitespace-only values are not staff evidence. This keeps worked historical tickets out of the Received queue while allowing an untouched request to remain visible.

The completion editor writes the existing sheet fields: technician/staff name, resolution notes, solved status, solved date, and completion timestamp. Resetting a ticket to Received clears those completion fields and its resolution note. The portal does not add attachments or a separate requester-message workflow.

## Staff access

IT staff sign in through the shared credentials configured in Vercel. The username is configuration; the password is stored only as a salted scrypt hash in the `IT_SHARED_PASSWORD_HASH` Secret. Generate the hash with `node scripts/generate-shared-it-login-hash.mjs`; do not store the raw password in the repository or a local environment file. Login attempts are throttled in SQL by a keyed hash of the client address.

## Local verification

```text
pnpm install
$env:DATA_BACKEND="fixture"
$env:AUTH_BYPASS="true"
pnpm dev
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Fixture mode is deliberately blocked in production. Configure `.env.local` from `.env.example` and use `DATA_BACKEND=graph` only after the canonical `.xlsx` and delegated Microsoft authorization are ready.

## Routes

- `/it` — Received-first Support Inbox with search, filters, ticket detail, and completion/reset actions.
- `/it?state=ALL` — All Tickets view with 10-ticket pagination.
- `/users` — requester directory keyed by normalized lowercase email, with search and ticket history links.
- `/admin` — administrator diagnostics.
- `/requests/new` — employee submission flow when enabled.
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
pnpm typecheck
pnpm test
pnpm build
```

Fixture mode is for local development only. Production must use the configured SQL backend, shared IT credentials, and required migrations. See [DEPLOYMENT.md](./DEPLOYMENT.md) and [SECURITY.md](./SECURITY.md).

## Configuration

Required values are documented in `.env.example`. Production sign-in uses `AUTH_SECRET`, `IT_SHARED_USERNAME`, and the Secret `IT_SHARED_PASSWORD_HASH`. Keep passwords and hashes in Vercel Secrets, never in source control.

## Project documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — data flow and route/component boundaries.
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Vercel deployment and environment setup.
- [SECURITY.md](./SECURITY.md) — OAuth, secret handling, and operational safeguards.
- [RESEARCH.md](./RESEARCH.md) — source-sheet observations and normalization decisions.

## Data schema and end-to-end behavior

### Google Sheet row mapping

The Google Form response tab is read as a positional row. The repository keeps the original row number as the immutable source reference (`google-row-N`, displayed as `GS-N`). Current source columns are:

| Column | Source meaning | Portal use |
| --- | --- | --- |
| A | Submitted timestamp | `createdAt`; rows older than the active retention cutoff are omitted from the operational import. |
| B | Requester name | Display and requester directory label. |
| E | Requester email | Trimmed/lowercased requester identity and search key. |
| F | Department | Department filter and ticket metadata. |
| G | Site/location | Site filter, ticket header, and site history. |
| H | Original request/detail | Primary bilingual description. |
| I | IT need/category | Category, subject seed, and category filter. |
| K | Was it solved? | Explicit completion signal (`Yes`, `Solved`, `TRUE`, `Done`, and equivalent values). |
| L | Category/type detail | Secondary category data when present. |
| M | How was the problem solved? | Resolution notes written by the completion flow. |
| O | Date case was solved | Solved date written as `YYYY-MM-DD`. |
| P | Completed with time stamp | Completion marker written as `TRUE` or `FALSE`; it is never populated with an ISO timestamp. |
| R | Staff working the request | Historical handler/completer. `TBD`, blank, `N/A`, and similar placeholders mean no completed work evidence. |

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

Production access uses the shared IT credential and SQL-backed attempt throttling. Secrets stay in Vercel environment variables. The GitHub `main` branch is intended to be protected with pull-request review and status checks; collaborators should work on branches and open PRs for review. Vercel is connected to this repository so approved pushes can deploy through the project’s normal integration.

On the free plan, GitHub cannot enforce branch protection on this private personal repository. The repository therefore includes `.github/workflows/auto-pr.yml`: every push to a non-`main` branch opens one review PR automatically (and later pushes update that same PR). Production remains the `main` branch; review and merge are still manual. A GitHub Team/Enterprise organization can replace this workflow with enforced branch protection and required approvals.

## SQL + Microsoft employee intake (opt-in branch)

See [SQL-CUTOVER.md](./SQL-CUTOVER.md) for staging, identity setup and migration prerequisites. `DATA_BACKEND=sql` uses PostgreSQL for both intake and the staff dashboard. This is not yet activated in production.


## Automation integration and local role preview

The automation integration is based on the exact recovered Production commit `4b98470e7d30ee2c40eef400597d9194e16a5a5f`. See [recovery evidence](docs/automation/RECOVERY.md), [architecture](docs/automation/architecture.md), [security](docs/automation/security.md), and [deployment notes](docs/automation/deployment.md). Existing ticketing, inventory, agreements and IT operations remain available.

For initial testing without OAuth, run from a clean worktree with no `.env` files:

```sh
pnpm install --frozen-lockfile
# Build the sibling worker once if its Release output is absent.
dotnet build ../LACC.Exchange.Automation/LACC.Exchange.Worker/LACC.Exchange.Worker.csproj --configuration Release
pnpm preview:roles
```

Requires .NET 10, PostgreSQL 17 binaries, and Node.js 24 or newer. On Apple Silicon the launcher defaults to Homebrew's PostgreSQL 17 binary directory; otherwise set `PG_BINDIR` to the directory containing `initdb`, `pg_ctl`, and `createdb`. Set `LACC_WORKER_ROOT` only when the worker is not in the sibling directory. The launcher refuses hosted/Production runtimes, occupied ports, or environment files. It starts an isolated, socket-only local PostgreSQL cluster, synthetic users/tickets, three loopback web instances, and the fake worker in `Development` with an empty isolated home/config directory (no access to your real user secrets). It inherits no service credentials. The database directory is retained when stopped; each launch creates a fresh cluster.

| Role | Local URL | Initial test |
| --- | --- | --- |
| Technician | http://localhost:3111/automation | Inspect the ticket inbox; provisioning submission is denied. |
| Admin | http://localhost:3112/automation | Submit an onboarding request and copy its job ID. |
| Super Admin | http://localhost:3113/automation | Review that Admin's pending request and approve it. |

Return to the Admin tab and check the job ID until `COMPLETED` and `SIMULATION_ONLY` appear. Every AD, Exchange, cardholder and badge step is simulated. Use `localhost` links as shown; the development server canonicalizes request URLs to that hostname. The instances bind only to loopback. Stop with Ctrl+C. Never use this fixture identity mechanism on Vercel.

`pnpm test:roles` runs this real browser → portal → local PostgreSQL → fake .NET worker flow, including a lost-response retry. Install Chromium once with `pnpm exec playwright install chromium`. Hosted Preview still uses the existing isolated `lacc-unified-preview` Neon database and the dedicated synthetic spreadsheet; it requires Preview-scoped connections and individual OAuth accounts configured directly in Vercel. This local preview does not contact either hosted data source.


## IT ecosystem documentation and operator toolkit

The IT portal is intended to be the internal, role-restricted entry point for operations documentation and approved administrative tooling. The handbook scope includes infrastructure inventory and discovery evidence; system topology and dependencies; directory services (AD, DNS, DHCP and Group Policy); networking and remote access; messaging; databases; storage; virtualization; backup and recovery; automation; failure impact and recovery order; security; operational runbooks; and known discovery gaps. Application coverage includes ticket intake, inventory and custody, agreements, onboarding, identity and authorization, integration contracts, testing and release procedures.

Automation documentation on the integration branch:

- [Current automation checkpoint](docs/automation/checkpoint.md) — deployment and acceptance state; check the latest dated evidence before using historical notes.
- [Automation architecture](docs/automation/architecture.md), [security](docs/automation/security.md), and [deployment](docs/automation/deployment.md).
- [Windows lab acceptance](docs/automation/windows-lab.md) and [administrator discovery](docs/automation/administrator-discovery.md) — controlled validation procedures, not authorization to execute.

The planned shared operator toolkit will consolidate remote sessions, worker release staging and verification, worker health and recovery, directory and messaging administration, development/release checks, and integration diagnostics. The companion private automation repository is the intended home for the versioned command reference, modules, and release artifacts. Personal workstation aliases and developer convenience settings are not shared toolkit dependencies; authorized operators may use any supported administrative workstation.

**Planned distribution:** a Super Admin-only toolkit page in the portal, integrated with the ecosystem handbook, will show release/version information, role eligibility, authenticated downloads, installation/update instructions, and command documentation appropriate to the operator. Server-side authorization must protect every download or installation endpoint; hiding navigation is not authorization. Use immutable releases with integrity checks, explicit confirmation for changes, and documented rollback. Never embed credentials, grant operating-system privileges, change execution policy, or bypass independent approvals during installation. Local commands must rely on actual delegated infrastructure permissions; a portal role is not a substitute for Windows or directory authorization. Downloaded tools cannot be revoked simply by hiding the page.

This is a planned toolkit capability, not an installed or released feature. Keep privileged source, internal endpoint configuration, operational secrets, and installation payloads out of the public repository. The existing automation and ticketing release tracks must remain isolated while toolkit development and the infrastructure ownership transfer are prepared.
