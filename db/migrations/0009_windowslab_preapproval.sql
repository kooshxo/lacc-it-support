BEGIN;

CREATE TABLE automation_windowslab_preapprovals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type text NOT NULL DEFAULT 'AD_ACCOUNT_CREATE' CHECK (job_type = 'AD_ACCOUNT_CREATE'),
    requester_id uuid NOT NULL REFERENCES application_users(id),
    required_approver_id uuid NOT NULL REFERENCES application_users(id),
    approver_id uuid REFERENCES application_users(id),
    status text NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CONSUMED')),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
    target jsonb NOT NULL CHECK (jsonb_typeof(target) = 'object'),
    target_sha256 char(64) NOT NULL CHECK (target_sha256 ~ '^[0-9a-f]{64}$'),
    window_starts_at timestamptz NOT NULL,
    window_ends_at timestamptz NOT NULL,
    decision_reason text,
    requested_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    activated_by uuid REFERENCES application_users(id),
    consumed_at timestamptz,
    consumed_job_id uuid UNIQUE REFERENCES automation_jobs(id),
    UNIQUE (requester_id, payload_sha256, target_sha256, window_starts_at, window_ends_at),
    CHECK (requester_id <> required_approver_id),
    CHECK (requester_id <> approver_id),
    CHECK (window_ends_at = window_starts_at + interval '30 minutes'),
    CHECK (
        (status = 'PENDING' AND approver_id IS NULL AND decided_at IS NULL AND activated_by IS NULL AND consumed_at IS NULL AND consumed_job_id IS NULL)
        OR (status IN ('APPROVED', 'REJECTED') AND approver_id IS NOT NULL AND decided_at IS NOT NULL AND activated_by IS NULL AND consumed_at IS NULL AND consumed_job_id IS NULL)
        OR (status = 'CONSUMED' AND approver_id IS NOT NULL AND decided_at IS NOT NULL AND activated_by IS NOT NULL AND consumed_at IS NOT NULL AND consumed_job_id IS NOT NULL)
    )
);

CREATE INDEX automation_windowslab_preapprovals_review_idx
    ON automation_windowslab_preapprovals (requested_at DESC)
    WHERE status IN ('PENDING', 'APPROVED');

ALTER TABLE automation_jobs
    ADD COLUMN windowslab_preapproval_id uuid UNIQUE REFERENCES automation_windowslab_preapprovals(id),
    ADD COLUMN execution_expires_at timestamptz;

ALTER TABLE automation_jobs
    ADD CONSTRAINT windowslab_job_requires_preapproval
    CHECK (execution_mode <> 'WindowsLab' OR windowslab_preapproval_id IS NOT NULL) NOT VALID;

CREATE FUNCTION validate_windowslab_preapproval() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    approver_role text;
    approver_active boolean;
    requester_active boolean;
    preapproved_job automation_jobs%ROWTYPE;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'PENDING' OR NEW.window_starts_at <= clock_timestamp()
            OR NEW.window_starts_at > clock_timestamp() + interval '30 days' THEN
            RAISE EXCEPTION 'WindowsLab preapproval must start pending and use a future 30-minute window';
        END IF;

        SELECT active INTO requester_active FROM application_users WHERE id = NEW.requester_id;
        IF requester_active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'WindowsLab preapproval requester must be active';
        END IF;
        SELECT role, active INTO approver_role, approver_active
        FROM application_users WHERE id = NEW.required_approver_id;
        IF approver_role IS DISTINCT FROM 'SUPER_ADMIN' OR approver_active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'WindowsLab preapproval requires its named active Super Admin';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.requester_id IS DISTINCT FROM OLD.requester_id
        OR NEW.required_approver_id IS DISTINCT FROM OLD.required_approver_id
        OR NEW.job_type IS DISTINCT FROM OLD.job_type
        OR NEW.payload IS DISTINCT FROM OLD.payload
        OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
        OR NEW.target IS DISTINCT FROM OLD.target
        OR NEW.target_sha256 IS DISTINCT FROM OLD.target_sha256
        OR NEW.window_starts_at IS DISTINCT FROM OLD.window_starts_at
        OR NEW.window_ends_at IS DISTINCT FROM OLD.window_ends_at
        OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
        RAISE EXCEPTION 'WindowsLab preapproval scope is immutable';
    END IF;

    IF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
        IF NEW.approver_id IS DISTINCT FROM NEW.required_approver_id
            OR NEW.decided_at IS NULL
            OR clock_timestamp() >= NEW.window_ends_at THEN
            RAISE EXCEPTION 'Only the named Super Admin may decide an unexpired WindowsLab preapproval';
        END IF;
        SELECT role, active INTO approver_role, approver_active
        FROM application_users WHERE id = NEW.approver_id;
        IF approver_role IS DISTINCT FROM 'SUPER_ADMIN' OR approver_active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'WindowsLab preapproval requires an active Super Admin decision';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.status = 'APPROVED' AND NEW.status = 'CONSUMED' THEN
        IF NEW.approver_id IS DISTINCT FROM OLD.approver_id
            OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
            OR NEW.activated_by IS NULL
            OR NEW.consumed_at IS NULL
            OR NEW.consumed_job_id IS NULL THEN
            RAISE EXCEPTION 'WindowsLab preapproval consumption requires one activation record';
        END IF;
        SELECT * INTO preapproved_job FROM automation_jobs WHERE id = NEW.consumed_job_id;
        IF preapproved_job.id IS NULL
            OR preapproved_job.windowslab_preapproval_id IS DISTINCT FROM NEW.id
            OR preapproved_job.execution_mode IS DISTINCT FROM 'WindowsLab'
            OR preapproved_job.job_type IS DISTINCT FROM NEW.job_type
            OR preapproved_job.requester_id IS DISTINCT FROM NEW.requester_id
            OR preapproved_job.payload IS DISTINCT FROM NEW.payload
            OR preapproved_job.payload_sha256 IS DISTINCT FROM NEW.payload_sha256
            OR preapproved_job.approval_required IS DISTINCT FROM true
            OR preapproved_job.execution_expires_at IS DISTINCT FROM NEW.window_ends_at THEN
            RAISE EXCEPTION 'WindowsLab job does not match its one-use preapproval';
        END IF;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'WindowsLab preapproval cannot be changed from its current state';
END;
$$;

CREATE TRIGGER automation_windowslab_preapprovals_validate
    BEFORE INSERT OR UPDATE ON automation_windowslab_preapprovals
    FOR EACH ROW EXECUTE FUNCTION validate_windowslab_preapproval();

CREATE FUNCTION reject_windowslab_preapproval_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'WindowsLab preapproval records cannot be deleted';
END;
$$;

CREATE TRIGGER automation_windowslab_preapprovals_append_only
    BEFORE DELETE ON automation_windowslab_preapprovals
    FOR EACH ROW EXECUTE FUNCTION reject_windowslab_preapproval_delete();

CREATE FUNCTION validate_windowslab_preapproval_job() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    preapproval automation_windowslab_preapprovals%ROWTYPE;
BEGIN
    IF NEW.execution_mode <> 'WindowsLab' THEN
        IF NEW.windowslab_preapproval_id IS NOT NULL OR NEW.execution_expires_at IS NOT NULL THEN
            RAISE EXCEPTION 'Only WindowsLab jobs may carry a WindowsLab preapproval or expiration';
        END IF;
        RETURN NEW;
    END IF;

    SELECT * INTO preapproval
    FROM automation_windowslab_preapprovals
    WHERE id = NEW.windowslab_preapproval_id
    FOR UPDATE;
    IF preapproval.id IS NULL
        OR preapproval.status IS DISTINCT FROM 'APPROVED'
        OR preapproval.job_type IS DISTINCT FROM NEW.job_type
        OR preapproval.requester_id IS DISTINCT FROM NEW.requester_id
        OR preapproval.payload IS DISTINCT FROM NEW.payload
        OR preapproval.payload_sha256 IS DISTINCT FROM NEW.payload_sha256
        OR preapproval.window_starts_at > clock_timestamp()
        OR preapproval.window_ends_at <= clock_timestamp()
        OR NEW.execution_expires_at IS DISTINCT FROM preapproval.window_ends_at
        OR NEW.approval_required IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'WindowsLab job requires an exact approved preapproval inside its maintenance window';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_jobs_require_windowslab_preapproval
    BEFORE INSERT ON automation_jobs
    FOR EACH ROW EXECUTE FUNCTION validate_windowslab_preapproval_job();

CREATE FUNCTION reject_windowslab_job_scope_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.windowslab_preapproval_id IS DISTINCT FROM OLD.windowslab_preapproval_id
        OR NEW.execution_expires_at IS DISTINCT FROM OLD.execution_expires_at THEN
        RAISE EXCEPTION 'WindowsLab job approval scope and expiration are immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_jobs_immutable_windowslab_scope
    BEFORE UPDATE ON automation_jobs
    FOR EACH ROW EXECUTE FUNCTION reject_windowslab_job_scope_change();

CREATE FUNCTION audit_windowslab_preapproval() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO automation_audit_events (actor_id, event_type, details)
        VALUES (NEW.requester_id, 'WINDOWSLAB_PREAPPROVAL_REQUESTED', jsonb_build_object(
            'preapprovalId', NEW.id,
            'jobType', NEW.job_type,
            'payloadSha256', NEW.payload_sha256,
            'targetSha256', NEW.target_sha256,
            'windowStartsAt', NEW.window_starts_at,
            'windowEndsAt', NEW.window_ends_at,
            'requiredApproverId', NEW.required_approver_id
        ));
    ELSIF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
        INSERT INTO automation_audit_events (actor_id, event_type, details)
        VALUES (NEW.approver_id, CASE NEW.status WHEN 'APPROVED' THEN 'WINDOWSLAB_PREAPPROVAL_APPROVED' ELSE 'WINDOWSLAB_PREAPPROVAL_REJECTED' END, jsonb_build_object(
            'preapprovalId', NEW.id,
            'jobType', NEW.job_type,
            'payloadSha256', NEW.payload_sha256,
            'targetSha256', NEW.target_sha256,
            'windowStartsAt', NEW.window_starts_at,
            'windowEndsAt', NEW.window_ends_at,
            'reason', NEW.decision_reason
        ));
    ELSIF OLD.status = 'APPROVED' AND NEW.status = 'CONSUMED' THEN
        INSERT INTO automation_audit_events (job_id, actor_id, event_type, details)
        VALUES (NEW.consumed_job_id, NEW.activated_by, 'WINDOWSLAB_PREAPPROVAL_CONSUMED', jsonb_build_object(
            'preapprovalId', NEW.id,
            'payloadSha256', NEW.payload_sha256,
            'targetSha256', NEW.target_sha256,
            'windowEndsAt', NEW.window_ends_at
        ));
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER automation_windowslab_preapprovals_audited
    AFTER INSERT OR UPDATE OF status ON automation_windowslab_preapprovals
    FOR EACH ROW EXECUTE FUNCTION audit_windowslab_preapproval();

COMMIT;
