# Automation authorization policy

## Roles

- **Technician:** manages tickets and inventory; may create ID Flow cardholders and print badges without approval.
- **Admin:** has Technician permissions; may create Active Directory accounts and Exchange mailboxes without approval. Feenics access, CF4K PIN/access management, and destructive operations require independent Super Admin approval.
- **Super Admin:** may directly execute supported non-destructive operations. Destructive operations require independent approval.

Independent approval is a separate decision by an active Super Admin who is not the requester. Only Super Admins can review and decide approval-required jobs.

## Employee onboarding

Employee onboarding is a composite workflow, not a permission. Each selected component is checked against the requester's role and the standalone operation's approval rule. A request must select at least one operation. Badge printing requires cardholder creation in the same request. The broker claims a composite job only when the worker has every capability required for its selected components. It executes only those selected steps.

The portal and database enforce authorization at submission. The database checks the requester's current active role again when a worker claims the job. A role change that removes the required permission prevents execution. Approval requirements and job parameters are immutable.

## Unsupported operations

The current payload schema and worker do not implement Feenics, CF4K, or destructive-operation adapters. Those categories remain unavailable and fail closed. Do not enable real provisioning as part of Simulation verification.
