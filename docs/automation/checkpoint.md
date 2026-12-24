# Restricted cross-repository checkpoint

Updated 2026-12-23. This is the current development release-candidate checkpoint. It records source and test evidence only; it does not claim live worker acceptance.

## Combined development candidate

- The portal development branch now includes its latest shared-toolkit Preview candidate. The worker development branch includes its latest release-candidate history. Both retain the earlier automation/tunnel fixes.
- The protected MCP surface is limited to local worker health, one typed AD request from an existing onboarding record that requires a separate active Super Admin decision, and requester-bound sanitized status. There is no shell, arbitrary PowerShell, approval-decision, ID Flow, Exchange, Feenics, CA4K, or inventory tool.
- WindowsLab is AD-only in both source branches. Portal migration `0008_windowslab_ad_only.sql` limits WindowsLab jobs and worker capabilities to `AD_ACCOUNT_CREATE`. It was tested only in disposable CI-style PostgreSQL; no hosted database migration was run.
- Worker broker polling uses bounded backoff and jitter. Feenics code is a separate explicit Development-only mode; its default settings are blank/false, and this task did not enable it or perform an access-control write. CA4K remains deferred until supported API access is confirmed.
- Portal local verification passed: format, lint, typecheck, all 215 unit tests, and production build. Disposable PostgreSQL integration passed 65 tests; one optional live Google Sheets test was skipped because it requires credentials.
- GitHub Actions for the merged commits is still pending the authorized push. No Production deployment, setting, database, or data was changed.

## Remoting and host acceptance

An administrator-run maintenance path through the approved Windows management route is documented in the private worker runbook. This Cloud session has no authenticated remoting session or credential to use through that route. The read-only unauthenticated WS-Man probe only established endpoint response and advertised authentication schemes; it did not prove authentication or permit commands. Current installed worker version, health, broker contact, gMSA status, and execution mode remain unverified.

The restricted MCP tunnel is conditional. An authorized operator can use the existing remoting route for host maintenance without installing another tunnel. The tunnel is needed only if Codex Cloud must invoke the limited MCP tools directly. Its package remains unsigned and uninstalled until code-signing and administrator approvals are complete.

## Safeguards

- Keep portal and worker in Simulation until a separately approved AD-only acceptance window.
- Do not enable ID Flow, Exchange, Feenics, CA4K, badge printing, or access-control writes.
- Do not apply migration `0008_windowslab_ad_only.sql` to a hosted Preview or Production database without separate authorization and a read-only preflight for incompatible existing rows.
- Keep Production settings, deployments, databases, and data untouched.
