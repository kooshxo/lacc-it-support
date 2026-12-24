BEGIN;

ALTER TABLE automation_jobs
    ADD COLUMN approval_required boolean NOT NULL DEFAULT true;

CREATE FUNCTION automation_job_requester_authorized(
    job_type text,
    payload jsonb,
    requester uuid,
    allow_legacy_payload boolean DEFAULT false
) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE
    requester_role text;
    create_ad boolean;
    create_mailbox boolean;
    create_cardholder boolean;
    print_badge boolean;
BEGIN
    SELECT role INTO requester_role
    FROM application_users
    WHERE id = requester AND active = true;

    IF requester_role IS NULL THEN
        RETURN false;
    END IF;

    CASE job_type
        WHEN 'AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE' THEN
            RETURN requester_role IN ('ADMIN', 'SUPER_ADMIN');
        WHEN 'IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT' THEN
            RETURN requester_role IN ('TECHNICIAN', 'ADMIN', 'SUPER_ADMIN');
        WHEN 'EMPLOYEE_ONBOARDING' THEN
            IF jsonb_typeof(payload) IS DISTINCT FROM 'object'
                OR jsonb_typeof(payload->'createMailbox') IS DISTINCT FROM 'boolean'
                OR jsonb_typeof(payload->'createCardholder') IS DISTINCT FROM 'boolean'
                OR jsonb_typeof(payload->'printBadge') IS DISTINCT FROM 'boolean' THEN
                RETURN false;
            END IF;
            IF payload ? 'createAdAccount' THEN
                IF jsonb_typeof(payload->'createAdAccount') IS DISTINCT FROM 'boolean' THEN
                    RETURN false;
                END IF;
                create_ad := (payload->>'createAdAccount')::boolean;
            ELSE
                IF NOT allow_legacy_payload THEN RETURN false; END IF;
                create_ad := true;
            END IF;
            create_mailbox := (payload->>'createMailbox')::boolean;
            create_cardholder := (payload->>'createCardholder')::boolean;
            print_badge := (payload->>'printBadge')::boolean;
            IF NOT (create_ad OR create_mailbox OR create_cardholder OR print_badge)
                OR (print_badge AND NOT create_cardholder) THEN
                RETURN false;
            END IF;
            IF (create_ad OR create_mailbox) AND requester_role NOT IN ('ADMIN', 'SUPER_ADMIN') THEN
                RETURN false;
            END IF;
            RETURN requester_role IN ('TECHNICIAN', 'ADMIN', 'SUPER_ADMIN');
        ELSE
            RETURN false;
    END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION require_approved_decision_before_job_execution() RETURNS trigger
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
        IF NOT automation_job_requester_authorized(
            NEW.job_type,
            NEW.payload,
            NEW.requester_id,
            NEW.approval_required
        ) THEN
            RAISE EXCEPTION 'The active requester is not authorized for every selected operation';
        END IF;
        IF NEW.approval_required THEN
            IF NEW.status <> 'PENDING_APPROVAL' THEN
                RAISE EXCEPTION 'Approval-required automation jobs must start pending approval';
            END IF;
        ELSE
            IF NEW.status <> 'QUEUED' THEN
                RAISE EXCEPTION 'Direct execution jobs must start queued';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.approval_required IS DISTINCT FROM OLD.approval_required THEN
        RAISE EXCEPTION 'The approval requirement is immutable';
    END IF;

    IF NOT NEW.approval_required THEN
        IF NEW.status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED') THEN
            RAISE EXCEPTION 'Direct-execution jobs cannot enter an approval state';
        END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            valid_transition := CASE OLD.status
                WHEN 'QUEUED' THEN NEW.status IN ('RUNNING', 'CANCELLED')
                WHEN 'RUNNING' THEN NEW.status IN ('QUEUED', 'COMPLETED', 'FAILED', 'CANCELLED', 'MANUAL_RECONCILIATION')
                ELSE false
            END;
            IF NOT valid_transition THEN
                RAISE EXCEPTION 'Invalid automation job status transition from % to %', OLD.status, NEW.status;
            END IF;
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

CREATE OR REPLACE FUNCTION reject_automation_job_parameter_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.job_type IS DISTINCT FROM OLD.job_type
        OR NEW.requester_id IS DISTINCT FROM OLD.requester_id
        OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
        OR NEW.payload IS DISTINCT FROM OLD.payload
        OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
        OR NEW.approval_required IS DISTINCT FROM OLD.approval_required THEN
        RAISE EXCEPTION 'Automation job parameters are immutable';
    END IF;
    RETURN NEW;
END;
$$;

COMMIT;
