ALTER TABLE it_onboarding_requests
    ADD COLUMN automation_job_id uuid UNIQUE REFERENCES automation_jobs(id);
