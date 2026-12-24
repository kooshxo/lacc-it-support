# WindowsLab preapproval for the one-account acceptance

The Portal now requires an independent, one-use preapproval before a WindowsLab account job can exist. A request records the fixed synthetic payload, exact Preview identity, mapped Neon target, `Automation-Lab` OU, disabled account state, empty group list, and a 30-minute UTC window. Approval creates no job. Normal job submission and the existing job-approval route reject WindowsLab jobs.

## Required Preview binding

The approval flow is available only when all of these server-side checks match:

- Vercel environment is Preview.
- Project and git branch match the verified constants in the server-side policy module, and the commit SHA is valid.
- `AUTOMATION_WINDOWS_LAB_DATABASE_TARGET` matches the verified isolated Preview database binding.
- Request and decision happen while `AUTOMATION_EXECUTION_MODE=Simulation`; activation happens only while it is `WindowsLab`.

The nonsecret database target label is configured only in the protected Preview `feature/automation-integration` branch and maps to `lacc-unified-preview` / `feature-automation-integration` / `neondb`. It is not a database credential. The branch-scoped `APP_DATABASE_URL` metadata identifies the same isolated Preview branch; its secret value remains private. Migration `0009_windowslab_preapproval.sql` is applied on that branch. Preview remains in Simulation, and no preapproval or WindowsLab job has been created. A missing or changed binding keeps the workflow unavailable.

The stored target also includes the current Vercel commit SHA. Any new commit invalidates the prior approval. A mode-only Preview redeployment from the same commit retains the target identity.

## Operator sequence

1. Keep the Preview and lab worker in Simulation. Confirm the exact branch, commit, database mapping, Vercel SSO protection, account collision check, test OU, worker version/health, gMSA evidence, availability of Dominic and the worker administrator, and a rollback snapshot. Do not activate a worker registration yet.
2. An authorized Admin requests Dominic’s review for the UTC start time. The server fixes the account payload and target. The request is immutable and expires after the exact 30-minute window.
3. Dominic’s existing active Super Admin account must match the stored required approver identity. Dominic can approve or reject only while the Preview is still in Simulation and only before the window ends. The approval event and scope hashes are append-only. Approval does not create or queue a job.
4. At the approved window, stop the worker and keep its WindowsLab registration inactive. Confirm the exact target and rollback snapshot again. The authorized Preview operator changes only the approved branch to WindowsLab. The active deployment must retain the same project, branch, commit, and database binding.
5. An authorized operator activates the preapproval from the protected Preview. The server verifies the stored hashes and live target, enforces the window, creates one AD-only queued job, records Dominic as approver, and atomically consumes the preapproval. The job is claimable only until the window ends. Repeated activation returns the same job and cannot create another.
6. Only after activation, update the existing worker registration and worker settings for this test: WindowsLab, only `AD_ACCOUNT_CREATE`, empty `Directory.GroupIds`, account creation disabled, `Automation-Lab` target, Exchange Fake, and ID Flow/Feenics disabled. Start the worker and verify the result. Do not assign groups, set a password, enable the account, or retry an uncertain result.
7. Stop the worker and restore Preview and worker settings/registration to Simulation within the approved window. Verify health and broker contact before the window ends. The account remains disabled. Any deletion or activation needs separate approval.

An expired, rejected, or consumed preapproval cannot be edited or reused. A new window requires a new request and Dominic’s decision. This workflow does not change Production and does not grant account activation, group assignment, Exchange, ID Flow, or Feenics authority.
