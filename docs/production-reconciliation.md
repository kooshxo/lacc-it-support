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

After reconciliation, the portal unit suite passed: 41 files and 197 tests. ESLint passed with zero warnings, and Next.js type generation plus TypeScript checking passed. Focused coverage included Google Sheets mapping and repository behavior, ticket cutoff and details, status handling, agreement date formatting, and inventory backend selection.

The local production build could not complete: the shared worktree volume ran out of space during both Turbopack and Webpack builds. The worktree’s `node_modules` also points outside the isolated checkout, which prevents Turbopack from determining its package root. A successful Preview deployment build is still required before acceptance. This reconciliation did not merge into or deploy to Production.
