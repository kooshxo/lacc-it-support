INSERT INTO application_users (
    entra_tenant_id,
    entra_object_id,
    google_subject,
    email,
    display_name,
    legacy_employee_uid,
    role
)
VALUES (
    NULLIF(:'entra_tenant_id', '')::uuid,
    NULLIF(:'entra_object_id', '')::uuid,
    NULLIF(:'google_subject', ''),
    lower(:'email'),
    :'display_name',
    NULLIF(:'legacy_employee_uid', ''),
    'SUPER_ADMIN'
)
RETURNING id;
