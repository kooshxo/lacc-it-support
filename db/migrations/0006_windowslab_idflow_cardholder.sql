BEGIN;

ALTER TABLE automation_workers DROP CONSTRAINT automation_workers_live_capabilities;
ALTER TABLE automation_workers ADD CONSTRAINT automation_workers_live_capabilities
    CHECK (execution_mode <> 'WindowsLab' OR NOT capabilities && ARRAY['IDFLOW_BADGE_PRINT']::text[]);

ALTER TABLE automation_jobs ADD CONSTRAINT windowslab_idflow_requires_approval
    CHECK (execution_mode <> 'WindowsLab' OR job_type <> 'IDFLOW_CARDHOLDER_CREATE' OR approval_required);

COMMIT;
