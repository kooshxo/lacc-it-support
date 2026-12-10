BEGIN;

ALTER TABLE automation_jobs ADD CONSTRAINT windowslab_ad_requires_approval
    CHECK (execution_mode <> 'WindowsLab' OR job_type <> 'AD_ACCOUNT_CREATE' OR approval_required);

COMMIT;
