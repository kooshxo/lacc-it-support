BEGIN;
ALTER TABLE automation_jobs ADD COLUMN execution_mode text NOT NULL DEFAULT 'Simulation'
    CHECK (execution_mode IN ('Simulation', 'WindowsLab'));
ALTER TABLE automation_workers ADD COLUMN execution_mode text NOT NULL DEFAULT 'Simulation'
    CHECK (execution_mode IN ('Simulation', 'WindowsLab'));
ALTER TABLE automation_workers ADD CONSTRAINT automation_workers_live_capabilities
    CHECK (execution_mode <> 'WindowsLab' OR NOT capabilities && ARRAY['IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT']::text[]);
CREATE INDEX automation_jobs_mode_queue ON automation_jobs(execution_mode, available_at, created_at) WHERE status = 'QUEUED';
CREATE FUNCTION reject_automation_execution_mode_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.execution_mode IS DISTINCT FROM OLD.execution_mode THEN
        RAISE EXCEPTION 'Automation job execution mode is immutable';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER automation_jobs_immutable_execution_mode BEFORE UPDATE ON automation_jobs
    FOR EACH ROW EXECUTE FUNCTION reject_automation_execution_mode_change();
COMMIT;
