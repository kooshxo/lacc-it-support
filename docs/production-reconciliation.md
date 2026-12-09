# Production reconciliation gate

Reconciliation was completed before toolkit Preview acceptance. The actual latest Production deployment inspected was Vercel deployment `dpl_AborVoauTd9EXxw4yw4S7KFLhWNw` (`lacc-it-support-4xxkt0g45-kooshxos-projects.vercel.app`, READY). Its deployed source tree matched all 232 tracked source files at commit `2efdf4cfba65ae400381faa428f0a2e8abafd14d` by SHA-1 comparison. The common ancestor with toolkit staging was `4b98470e7d30ee2c40eef400597d9194e16a5a5f`.

The audit compared both branches’ complete changes from that ancestor, including additions and deletions across ticketing, inventory, UI, authentication, runtime configuration, automation, and toolkit distribution. Production contributed 37 changed files (+823/-178); staging contained the separate automation and toolkit work. Production remains unchanged. Reconciliation commits are Preview-only.

## Production behavior retained

- The ticket details page and submitted-answer component from Production remain intact, including requester contact/location and submitted values, optional-value handling, and phone links.
- Google Sheets status, resolution, diagnostics, and historical-answer handling from Production remain intact. Diagnostics continue to omit sensitive response content.
- Rolling 14-day filtering remains in the Google Sheets, SQL, Graph, and fixture repositories for list and detail retrieval.
- The staging-only “Solved in the last 14 days” IT metric was removed during conflict resolution; no `countTicketsSolvedWithin` metric remains on `/it`.
- Production agreement date formatting and status behavior remain in place.

## Resolved conflicts and additional Production fix

The merge of Production into staging had conflicts in the ticket details page and submitted-details component, Google Sheets client and repository, and related tests. Resolution retained the Production implementation in those files while preserving independent automation additions outside the conflicts.

Production’s inventory backend selection fix, commit `a6a9916f26a342afd2d5454b263258b8270947f6`, was also integrated because it was not an ancestor of the deployed Production commit. Inventory routes now use the independent inventory backend selector, including the discovery and hydration paths, without repurposing the shared backend setting used by tickets and authentication. The agreement detail page keeps both Production’s date formatting and the inventory selector.

## Verification

The portal unit suite passed: 41 files and 197 tests. The reconciled SQL ticket integration test passed all five cases against a disposable local PostgreSQL cluster. Its fixture now uses current timestamps so Production’s rolling window includes it, and it expects a no-op edit to preserve the current row version. Production filtering and repository behavior were left unchanged. The full GitHub `Verify` workflow passed on the final reconciled commit `9970e47767f98c5c22c0b31f52914a786e06cb2c`, including formatting, lint, typecheck, unit tests, production build, PostgreSQL integration tests, and dependency audit. The audit initially found vulnerable `cross-spawn` and `minimatch` overrides; the lockfile now resolves patched `7.1.1` and `11.0.10` versions, and `pnpm audit --audit-level=low` passes.

The reconciled code Preview `dpl_8NhtDQmAMsqi98xHxeksKN5VVtPz` for commit `9970e47767f98c5c22c0b31f52914a786e06cb2c` was READY at `https://lacc-it-support-2r5xwz7ck-kooshxos-projects.vercel.app`. Later toolkit and documentation commits remained on the isolated Preview branch. The latest documentation commit `3b31c0d08c9d22687aead574a6ab4dc6ce82a8a6` is READY as deployment `dpl_4Gey73DiawsjiFf9ZcU5xu59yCu9`. The portal CI Verify job passed on that commit. The toolkit download route returns `401` without an app session, and the branch-scoped Preview environment-variable query returned no variables. Safari showed the staff sign-in page without an authenticated session. The private token is therefore unavailable to the Preview server, so authenticated download and portal installation remain unverified. The local five-server Playwright harness stopped on `ENOSPC`; it did not provide a responsive-layout pass. The focused synthetic structured-content tests passed, as did the hosted full CI suite. Production was not merged or deployed.
