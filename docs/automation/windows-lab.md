# Windows lab execution

The portal defaults to `AUTOMATION_EXECUTION_MODE=Simulation`. Migration `0003_execution_mode.sql` pins that mode to each submitted job; existing jobs and worker registrations remain Simulation. A job's mode cannot change after submission. Status and approval views show the stored mode, not a guess based on worker summary text.

An approved isolated deployment may explicitly select `WindowsLab`. A distinct worker registration must also have `execution_mode='WindowsLab'`, and the worker must request that mode. Claiming requires matching portal, registration, request, and job modes. A mismatched worker receives HTTP 409 instead of a healthy empty poll. Production rejects WindowsLab submissions and claims. No production connector is activated by this change.

WindowsLab supports AD account creation and Exchange mailbox enablement through the Windows worker. New directory accounts stay disabled pending approved password delivery and activation. ID Flow has no verified live adapter; the portal rejects lab requests containing cardholder or print operations, and a lab worker cannot register those capabilities. Simulation still exercises every onboarding step.

Apply all SQL migrations to a disposable database before integration tests. Apply the additive mode migration to an approved isolated Preview before deploying this portal build. Do not apply it to production as part of Preview QA. The worker package, service scripts, permissions, and external validation requirements are documented in the sibling worker repository's `docs/windows-deployment.md`.

Actual LACC Windows writes, Windows service/gMSA behavior, Exchange support and servicing state, password delivery, and ID Flow creation/printing remain unverified. The pending hosted QA request still requires a different human Super Admin's approval. Technician/Admin individual identities also require explicit approval before hosted role testing; fixture identities are local only.
