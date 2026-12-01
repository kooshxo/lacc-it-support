CREATE TABLE application_users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entra_tenant_id uuid,
    entra_object_id uuid,
    google_subject text UNIQUE,
    email text NOT NULL,
    display_name text NOT NULL,
    legacy_employee_uid text UNIQUE,
    department_uid text NOT NULL DEFAULT '',
    location_uid text NOT NULL DEFAULT '',
    role text NOT NULL CHECK (role IN ('TECHNICIAN', 'ADMIN', 'SUPER_ADMIN')),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (entra_tenant_id, entra_object_id),
    CHECK ((entra_tenant_id IS NULL) = (entra_object_id IS NULL)),
    CHECK (google_subject IS NOT NULL OR entra_object_id IS NOT NULL)
);

CREATE TABLE automation_workers (
    worker_id text PRIMARY KEY,
    token_sha256 char(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
    capabilities text[] NOT NULL CHECK (cardinality(capabilities) > 0),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE automation_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type text NOT NULL CHECK (job_type IN (
        'AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE', 'IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT', 'EMPLOYEE_ONBOARDING'
    )),
    status text NOT NULL CHECK (status IN (
        'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'MANUAL_RECONCILIATION'
    )),
    requester_id uuid NOT NULL REFERENCES application_users(id),
    idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    available_at timestamptz NOT NULL DEFAULT now(),
    lease_worker_id text REFERENCES automation_workers(worker_id),
    lease_token uuid,
    lease_expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (requester_id, idempotency_key),
    CHECK ((status = 'RUNNING' AND lease_worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
        OR (status <> 'RUNNING' AND lease_worker_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL))
);

CREATE INDEX automation_jobs_due_idx
    ON automation_jobs (available_at, created_at)
    WHERE status IN ('APPROVED', 'QUEUED', 'RUNNING');

CREATE TABLE automation_approvals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id uuid NOT NULL UNIQUE REFERENCES automation_jobs(id),
    job_type text NOT NULL CHECK (job_type IN (
        'AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE', 'IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT', 'EMPLOYEE_ONBOARDING'
    )),
    requester_id uuid NOT NULL REFERENCES application_users(id),
    approver_id uuid REFERENCES application_users(id),
    status text NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
    decision_reason text,
    requested_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    CHECK (approver_id IS DISTINCT FROM requester_id),
    CHECK ((status = 'PENDING' AND approver_id IS NULL AND decided_at IS NULL)
        OR (status IN ('APPROVED', 'REJECTED') AND approver_id IS NOT NULL AND decided_at IS NOT NULL))
);

CREATE FUNCTION validate_automation_approval_payload() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    job_payload_sha256 char(64);
    job_requester_id uuid;
    job_type text;
    approver_role text;
    approver_active boolean;
BEGIN
    IF TG_OP = 'INSERT' AND NEW.status <> 'PENDING' THEN
        RAISE EXCEPTION 'New approval records must be created pending';
    END IF;

    SELECT payload_sha256, requester_id, automation_jobs.job_type INTO job_payload_sha256, job_requester_id, job_type
    FROM automation_jobs
    WHERE id = NEW.job_id;

    IF job_payload_sha256 IS NULL
        OR NEW.payload_sha256 IS DISTINCT FROM job_payload_sha256
        OR NEW.requester_id IS DISTINCT FROM job_requester_id THEN
        RAISE EXCEPTION 'Approval parameters must match the immutable job parameters';
    END IF;

    IF job_type IS NULL OR NEW.job_type IS DISTINCT FROM job_type THEN
        RAISE EXCEPTION 'Approval parameters must match the immutable job parameters';
    END IF;

    IF TG_OP = 'UPDATE' AND (
        OLD.status <> 'PENDING'
        OR NEW.job_type IS DISTINCT FROM OLD.job_type
        OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
        OR NEW.job_id IS DISTINCT FROM OLD.job_id
        OR NEW.requester_id IS DISTINCT FROM OLD.requester_id
    ) THEN
        RAISE EXCEPTION 'Only a pending approval decision may be updated';
    END IF;

    IF NEW.status IN ('APPROVED', 'REJECTED') THEN
        IF NEW.approver_id = NEW.requester_id THEN
            RAISE EXCEPTION 'A requester cannot approve or reject their own job';
        END IF;

        SELECT role, active INTO approver_role, approver_active
        FROM application_users
        WHERE id = NEW.approver_id;

        IF approver_role IS DISTINCT FROM 'SUPER_ADMIN' OR approver_active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'A decision requires an active SUPER_ADMIN';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_approvals_match_job_payload
    BEFORE INSERT OR UPDATE ON automation_approvals
    FOR EACH ROW EXECUTE FUNCTION validate_automation_approval_payload();

CREATE FUNCTION reject_automation_approval_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Automation approval records cannot be deleted';
END;
$$;

CREATE TRIGGER automation_approvals_append_only_after_creation
    BEFORE DELETE ON automation_approvals
    FOR EACH ROW EXECUTE FUNCTION reject_automation_approval_delete();

CREATE FUNCTION require_approved_decision_before_job_execution() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    approval_status text;
    approval_payload_sha256 char(64);
    approval_job_type text;
    approval_requester_id uuid;
    approval_approver_id uuid;
    expected_approval_status text;
    valid_transition boolean;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'PENDING_APPROVAL' THEN
            RAISE EXCEPTION 'New automation jobs must start pending approval';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        valid_transition := CASE OLD.status
            WHEN 'PENDING_APPROVAL' THEN NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED')
            WHEN 'APPROVED' THEN NEW.status IN ('QUEUED', 'RUNNING', 'CANCELLED')
            WHEN 'QUEUED' THEN NEW.status IN ('RUNNING', 'CANCELLED')
            WHEN 'RUNNING' THEN NEW.status IN ('QUEUED', 'COMPLETED', 'FAILED', 'CANCELLED', 'MANUAL_RECONCILIATION')
            ELSE false
        END;

        IF NOT valid_transition THEN
            RAISE EXCEPTION 'Invalid automation job status transition from % to %', OLD.status, NEW.status;
        END IF;
    END IF;

    IF NEW.status IN ('APPROVED', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'MANUAL_RECONCILIATION')
        OR (OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'REJECTED') THEN
        expected_approval_status := CASE WHEN NEW.status = 'REJECTED' THEN 'REJECTED' ELSE 'APPROVED' END;

        SELECT status, payload_sha256, job_type, requester_id, approver_id
            INTO approval_status, approval_payload_sha256, approval_job_type, approval_requester_id, approval_approver_id
        FROM automation_approvals
        WHERE job_id = NEW.id;

        IF approval_status IS DISTINCT FROM expected_approval_status
            OR approval_payload_sha256 IS DISTINCT FROM NEW.payload_sha256
            OR approval_job_type IS DISTINCT FROM NEW.job_type
            OR approval_requester_id IS DISTINCT FROM NEW.requester_id
            OR approval_approver_id IS NULL THEN
            RAISE EXCEPTION 'Job execution requires an approved Super Admin decision for the current parameters';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_jobs_require_approval
    BEFORE INSERT OR UPDATE ON automation_jobs
    FOR EACH ROW EXECUTE FUNCTION require_approved_decision_before_job_execution();

CREATE TABLE automation_job_attempts (
    job_id uuid NOT NULL REFERENCES automation_jobs(id),
    attempt_number integer NOT NULL CHECK (attempt_number > 0),
    worker_id text NOT NULL REFERENCES automation_workers(worker_id),
    started_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    outcome text CHECK (outcome IN ('SUCCEEDED', 'FAILED', 'CANCELLED', 'UNCERTAIN')),
    error_code text,
    error_summary text,
    PRIMARY KEY (job_id, attempt_number),
    CHECK ((completed_at IS NULL) = (outcome IS NULL))
);

CREATE TABLE automation_job_steps (
    job_id uuid NOT NULL REFERENCES automation_jobs(id),
    step_key text NOT NULL,
    status text NOT NULL CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'MANUAL_RECONCILIATION')),
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    outcome jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(outcome) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (job_id, step_key)
);

CREATE TABLE automation_audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job_id uuid REFERENCES automation_jobs(id),
    actor_id uuid REFERENCES application_users(id),
    event_type text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
    occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX automation_audit_events_job_idx
    ON automation_audit_events (job_id, occurred_at, id);

CREATE FUNCTION audit_automation_approval_decision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
        INSERT INTO automation_audit_events (job_id, actor_id, event_type, details)
        VALUES (
            NEW.job_id,
            NEW.approver_id,
            CASE NEW.status WHEN 'APPROVED' THEN 'JOB_APPROVED' ELSE 'JOB_REJECTED' END,
            jsonb_build_object('jobType', NEW.job_type, 'payloadSha256', NEW.payload_sha256, 'reason', NEW.decision_reason)
        );
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_approvals_audited_decision
    AFTER UPDATE OF status ON automation_approvals
    FOR EACH ROW EXECUTE FUNCTION audit_automation_approval_decision();

CREATE FUNCTION reject_automation_job_parameter_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.job_type IS DISTINCT FROM OLD.job_type
        OR NEW.requester_id IS DISTINCT FROM OLD.requester_id
        OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
        OR NEW.payload IS DISTINCT FROM OLD.payload
        OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256 THEN
        RAISE EXCEPTION 'Automation job parameters are immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_jobs_immutable_payload
    BEFORE UPDATE ON automation_jobs
    FOR EACH ROW EXECUTE FUNCTION reject_automation_job_parameter_change();

CREATE FUNCTION reject_automation_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Automation audit events are append-only';
END;
$$;

CREATE TRIGGER automation_audit_events_append_only
    BEFORE UPDATE OR DELETE ON automation_audit_events
    FOR EACH ROW EXECUTE FUNCTION reject_automation_audit_mutation();
