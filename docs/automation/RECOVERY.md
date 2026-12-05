# Production source recovery — 2026-12-01

## Evidence

- Production commit: `4b98470e7d30ee2c40eef400597d9194e16a5a5f` (`Harden production Sheets OIDC flow`). Found intact in the separate local clone `lacc-it-support-production-snapshot`.
- Deployment: `dpl_FfE53T4aEureHYoEi2tUPUzuT5hH`. A read-only Vercel source listing returned all 315 entries without truncation: 223 source files plus 92 generated output entries.
- All 223 source entries have a raw-file SHA-1 equal to the corresponding bytes in the exact Git commit. No uploaded source file differs or exists outside the commit. The only tracked file omitted from upload is `.gitignore`. See [the manifest](production-source-manifest.json).
- Prior Codex deployment records show creation of a detached clean release worktree at this commit, a clean `git status --short` in that worktree, copying only ignored Vercel project metadata, then deploying that worktree. The original clone's untracked OAuth recovery document/bootstrap script were not uploaded, as independently confirmed by the manifest. The preceding Git deployment reported `gitDirty=1`; this does not establish dirty source in the subsequent clean CLI release.
- Earlier 403 responses were caused by a wrong Vercel team ID. Source inspection works with the team recorded in the original deployment record. No Production configuration or data was changed during recovery.

## Preservation audit

- Original automation portal checkpoint: `990ca4acfd823c1c388220adcf9b2f1be57069b1`, including implementation commit `d8343f6324214beb6eb5a9daab727094b5a86210`. It remains reachable from local `main` and `refs/checkpoints/automation-before-production-recovery`.
- Worker checkpoint: `5cefeb987791ff3930b8f4dfe04205bc4d71c5f1`, already pushed on `feature/automation-integration`; unchanged during this recovery.
- The prior erroneous cherry-pick ran against the portal checkpoint and was reset back to the same `990ca4a`. The recorded tree was clean beforehand and afterward; there is no evidence of unrelated uncommitted work being discarded. The removed temporary integration worktree had just been created at `c5e3750` and contained only the attempted port.
- The surviving temporary port's entire index was preserved as `478bc69153704e8005c048c62750fe6dd5b8606a`, reachable at `refs/checkpoints/automation-port-before-production-recovery`, before preparing the corrected integration. Its binary patch and status are also retained under local Git metadata in `.git/recovery-20261201/`.
- The Production snapshot clone and its untracked files remain untouched.

## Integration approach

The integration uses the recovered Production tree and ports the existing automation modules, migration, tests, skills and documentation onto it. The resulting merge retains both original histories. Production ticketing, Sheets OIDC, inventory, agreements, attachments, onboarding and printer-directory source is preserved. Automation lives at `/automation`; shared Credentials sessions retain legacy ticketing access and do not receive an automation identity. OAuth providers are explicitly enabled and resolved by stable subject. Synthetic role authentication is local-only.

Hosted Preview activation still requires verified Preview-scoped connections and individual OAuth credentials/identities configured directly in Vercel. Never copy Production credentials or enable the local fixture bypass in a hosted environment.


## Local verification after integration

- `pnpm verify`: formatting, zero-warning ESLint, Next route type generation, TypeScript, **124 unit tests**, and optimized Next.js build all passed.
- Automation PostgreSQL suite: **37 passed** on `lacc_test_recovered_20261201`, a new database in the existing local socket-only test cluster. The initially skipped legacy SQL tests were run separately with their required dedicated database names: **10 passed** for ticket persistence and agreement lifecycle. The opt-in live Google Sheets test was not run.
- `pnpm test:roles`: **1 full browser scenario passed** across all three fixed local roles and the real .NET worker. It checks technician submission denial, retained ticketing/navigation, Admin onboarding submission, a committed-but-lost HTTP response replaying with status 200 instead of creating a duplicate, forbidden Admin approval, separate Super Admin approval, completed simulation-only execution, and the existing administration page.
- `pnpm audit --audit-level=low`: **zero vulnerabilities**. Restored Production dependency versions had known advisories; patched framework/tooling versions and scoped transitive overrides were applied. The shadcn CSS dependency remains as an updated build dependency; the existing stylesheet import was preserved. Three upstream ESLint plugin peer ranges still declare support through ESLint 9 although actual lint under ESLint 10 passes; `pnpm install` reports that peer metadata warning. No peer warning is hidden or treated as application verification.
- No Production source file was deleted. Google Sheets/OIDC, SQL repositories, and existing inventory/request/IT route sources are byte-for-byte unchanged from the recovered commit. New code passed a high-confidence secret-pattern scan; no credential/environment files were copied.
- Browser regression was observed failing before the missing UI was mounted, and the lost-response assertion failed with 201 before retaining the idempotency key. Both pass in the final browser run.

| Requirement | Evidence |
| --- | --- |
| Stable identity on the preserved SQL-backed portal | `resolves a Google session by stable subject even with SQL ticketing` |
| Provider disablement closes old OAuth access | `rejects a session from a disabled identity provider` |
| Hosted fixture authentication stays disabled | `refuses local fixture authentication in hosted preview`; `refuses local fixture authentication in hosted production` |
| Three local roles and safe request replay through the real worker | `local roles preserve ticketing and enforce submission, approval and simulation ownership` |
| Restricted runtime connection and Preview isolation | `prefers the restricted application database principal`; `rejects a Production endpoint in Preview before opening a pool` |

The fixture worker retains Development for the existing loopback HTTP exception, with an empty isolated `HOME`, `APPDATA`, and `DOTNET_CLI_HOME`. Testing was evaluated but correctly rejected plain HTTP by the worker's existing broker security policy; that policy was preserved. No real user-secret file was inspected.

## Hosted Preview remains pending

The recovered base is ready for local UI testing. No portal branch has been pushed or deployed during this recovery. Hosted activation must bind only the existing `lacc-unified-preview` Neon database and the dedicated synthetic spreadsheet already enforced by the recovered runtime safety checks. Preview OAuth credentials and stable test identities must be configured directly in the host; the local fixture bypass must never be used there. Production and the existing Preview branch remain untouched.
