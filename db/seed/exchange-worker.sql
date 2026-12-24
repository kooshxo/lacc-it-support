INSERT INTO automation_workers (worker_id, token_sha256, capabilities, active)
VALUES (:'worker_id', :'token_sha256', ARRAY[:'capability'], true)
ON CONFLICT (worker_id) DO UPDATE
SET token_sha256 = EXCLUDED.token_sha256,
    capabilities = EXCLUDED.capabilities,
    active = true;
