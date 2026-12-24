BEGIN;

ALTER TABLE automation_workers DROP CONSTRAINT automation_workers_live_capabilities;
ALTER TABLE automation_workers ADD CONSTRAINT automation_workers_live_capabilities
    CHECK (execution_mode <> 'WindowsLab' OR capabilities <@ ARRAY['AD_ACCOUNT_CREATE']::text[]);

ALTER TABLE automation_jobs DROP CONSTRAINT windowslab_idflow_requires_approval;
ALTER TABLE automation_jobs ADD CONSTRAINT windowslab_ad_only_jobs
    CHECK (execution_mode <> 'WindowsLab' OR job_type = 'AD_ACCOUNT_CREATE');

COMMIT;
