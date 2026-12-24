<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## LACC automation project instructions

Act as the implementation engineer for the authorized local work in this portal and its sibling `../LACC.Exchange.Automation` repository. Preserve useful existing behavior. The user authorized isolated Preview deployment, branch creation, and the already-applied Preview automation migration. Do not access secrets, modify Production authentication or permissions, or connect to Exchange, Active Directory, Entra, ID Flow, badge printers, or physical access systems.

- Use the audited project skills in `.agents/skills/` throughout implementation. Their upstream revisions are pinned in `.agents/skills/UPSTREAM.md`. Apply `ponytail-kiss` and `karpathy-guidelines` to keep changes small; use `superpowers-tdd`, `superpowers-debugging`, `superpowers-code-review`, and `superpowers-verification` for behavior changes, diagnosis, review, and evidence. Use the .NET skills for the worker repository.
- For behavior changes, add a focused failing test, confirm the expected failure, implement the smallest correct change, then run the relevant full suite. Do not suppress warnings or weaken tests.
- Read the installed Next.js guides from `node_modules/next/dist/docs/` before editing Next.js code. The current installed version is pinned in `package.json`; the generated Next.js rules above must be preserved.
- Keep authentication and authorization server-side. The automation role set is exactly `TECHNICIAN`, `ADMIN`, and `SUPER_ADMIN`. Preserve legacy `EMPLOYEE` and `IT_AGENT` ticketing roles; they do not establish an automation identity. identity authorization must use stable provider subjects, never email alone.
- Keep all real infrastructure connectors disabled by default. Do not trust user-supplied discovery details as current-source verification; label them user-supplied or unverified until authorized isolated testing confirms them.

## Verified source state (2026-12-01)

- The recovered Production base supports Google Sheets, SQL, Graph and local fixture ticket repositories. Ticket backend is selected independently from SQL-backed inventory/authentication/onboarding. Automation uses its separate PostgreSQL tables.
- Preserve Production shared Credentials sign-in for legacy ticketing. Individually authorized OAuth is enabled only with explicit `AUTH_PROVIDER=google` or `microsoft-entra-id`; tenant-pinned Entra remains opt-in. Both providers require an active PostgreSQL `application_users` row bound to Google OIDC subject or Entra tenant/object ID. The email address is display/contact data.
- `db/migrations/0001_automation.sql` defines user, worker, job, approval, attempt, onboarding-step, and audit tables. It is tested on disposable local PostgreSQL 17 and was applied on 2026-12-01 to the verified isolated Neon Preview project `lacc-unified-preview`, branch `main`; the separate `lacc-unified-production` project was not modified. Existing preview ticket and inventory row counts were unchanged. The Preview `application_users` table is empty, so no roles have been provisioned there.
- The schema enforces immutable job type/requester/idempotency/parameters, approval hash binding, active Super Admin decisions, self-approval denial, legal state transitions, approval evidence retention, and append-only audit events.
- The portal locally implements authenticated submission/status, Super Admin pending-job review/decision and provider-bound user management, paginated audit reads, and bearer-authenticated worker claim/renew/step-completion APIs. Submission transactionally persists onboarding operation plans in `automation_job_steps`; standalone and onboarding steps track claims, completion, retry, cancellation, and uncertain outcomes. The worker requires all sub-operation capabilities for a combined onboarding claim, reports each step under the same renewable lease, and retries only incomplete known-failed steps. Status returns `SIMULATION_ONLY`, `MIXED_SIMULATED`, or `WORKER_DEFINED`. AD and ID Flow results are explicitly simulation-only. A local cross-repository harness exercises portal approval through the real .NET worker and local PostgreSQL using synthetic data. Mutation routes require same-origin JSON and bounded bodies. Worker tokens are SHA-256 hashed; capability allowlists, five-minute leases, attempts, bounded retries, and manual reconciliation are implemented. The .NET worker retains SQLite mode and refuses Production/Staging. Its optional Exchange remote PowerShell adapter is Development-only, Windows-only, and not lab-verified.
- `application_users.legacy_employee_uid` preserves the prior ticket UID when explicitly migrated; no production user import has been performed.
- Legacy ticket-role mapping does not promote `EMPLOYEE`; `IT_AGENT` maps to `TECHNICIAN`, and `ADMIN` remains `ADMIN`.
- Local quality checks use ESLint, TypeScript, Vitest, a Next.js production build, PostgreSQL integration tests, and dependency auditing. `.github/workflows/verify.yml` runs them with a disposable PostgreSQL 17 service.

## Remaining local roadmap

1. Review provider identity mappings, migrate approved users, and bootstrap the first Super Admin; local create/update UI and APIs exist, but no production identity migration has run.
2. Multi-step onboarding orchestration is implemented and locally simulated end-to-end. AD and ID Flow remain simulation-only; verify deployment expectations and real connector blockers.
3. Implement and validate real AD and ID Flow connectors only after resolving password delivery, group approval, Access ID allocation/photo format, helper bitness, and print reconciliation. Keep real infrastructure connectors disabled until then.
4. Complete installation, migration, rollback, security, and deployment documentation; the Windows package is buildable but production use remains blocked by unverified connectors and unknown deployment configuration.
5. Keep production identity, network, service-account, Exchange/AD/ID Flow, and printer activation as administrator-approved blockers.

## Production recovery and integration

- Exact recovered Production commit: `4b98470e7d30ee2c40eef400597d9194e16a5a5f`. The deployed source manifest matched all 223 uploaded source SHA-1 hashes. Preserve its ticketing, inventory, agreements, onboarding, Sheets OIDC, and environment safety checks.
- Original automation checkpoint `990ca4a` remains available through local `main` and `refs/checkpoints/automation-before-production-recovery`. The earlier unfinished port is retained at `refs/checkpoints/automation-port-before-production-recovery`.
- Initial role testing uses the loopback-only launcher with synthetic ticket fixtures, a fresh local PostgreSQL cluster and the fake .NET adapter. Never enable local fixture authentication in a Vercel environment or a Production runtime.

## Current source checkpoint — 2026-12-03

The initial simulation-state paragraphs above are historical. Current source pins an immutable execution mode to each job and matches portal, worker registration, request, and job modes. Simulation remains default. WindowsLab excludes ID Flow and is refused in portal Production; the Windows worker is still Development-only pending real-host validation. Migration `0003_execution_mode.sql` is additive and defaults existing rows to Simulation. Current Windows packaging and real AD/Exchange source boundaries are documented in `docs/automation/windows-lab.md` and the sibling worker's `docs/windows-deployment.md`. No Windows host or ID Flow supported-write interface has been verified. Preserve the unrelated pre-existing Google Sheets changes. Hosted QA requires separate human approval and individually approved lower-role users.

## Cloud engineering standards

Read applicable SKILL.md files before implementation and again for review. Prefer audited repository copies over hosted copies. Use ponytail-kiss and karpathy-guidelines on every change. Inspect existing behavior and callers, define measurable acceptance, and reuse the smallest complete native solution. Remove unrelated complexity from the diff. Preserve validation, permissions, audit history and failure handling.

Use superpowers-debugging to establish cause, superpowers-tdd to reproduce behavior changes with a failing test before fixing, then superpowers-code-review and superpowers-verification. Re-run relevant checks and report commands, results, gaps and exact source. If guidance is missing, report the gap and follow these rules directly. Never weaken tests or enable unreviewed hooks.

Use isolated hosted execution and synthetic fixtures. Keep secrets and private data out of logs and source. Verify target, permissions, overlapping work and automatic deployment rules before any remote write. Historical permissions are not continuing authorization. Require explicit approval for publishing, migrations, deployment or live operations.

Before UI changes, inspect PRODUCT.md and DESIGN.md where present, tokens, components and the rendered baseline. Use impeccable, ui-ux-pro-max, web-design-guidelines and playwright-cli in implementation and review. Preserve brand, use clear type, spacing and native controls, and avoid decorative clutter. Verify before and after with Playwright, Axe and manual checks for keyboard, visible focus, mobile reflow, enlarged text, reduced motion and applicable languages.

Prioritize technician speed and clear ownership. Preserve ticket history and manual inventory records. Keep reconciliation dry-run only and protect public repository contents.
