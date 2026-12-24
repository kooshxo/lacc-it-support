BEGIN;

CREATE TABLE infrastructure_document_sets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version integer NOT NULL UNIQUE CHECK (version > 0),
    status text NOT NULL CHECK (status IN ('STAGED', 'PUBLISHED', 'RETIRED')),
    author text NOT NULL CHECK (length(author) BETWEEN 1 AND 200),
    source text NOT NULL CHECK (length(source) BETWEEN 1 AND 500),
    reviewed_at date NOT NULL,
    published_by text,
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status IN ('PUBLISHED', 'RETIRED')) = (published_by IS NOT NULL AND published_at IS NOT NULL))
);

CREATE UNIQUE INDEX infrastructure_document_one_published
    ON infrastructure_document_sets ((status)) WHERE status = 'PUBLISHED';

CREATE TABLE infrastructure_sections (
    document_set_id uuid NOT NULL REFERENCES infrastructure_document_sets(id),
    section_id text NOT NULL CHECK (section_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    section_order integer NOT NULL CHECK (section_order >= 0),
    category text NOT NULL CHECK (length(category) BETWEEN 1 AND 100),
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    evidence_label text NOT NULL CHECK (evidence_label IN ('Observed', 'Reported', 'Inferred', 'Unknown', 'Mixed')),
    source_ids text[] NOT NULL DEFAULT '{}',
    observed_at timestamptz,
    content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND jsonb_typeof(content->'blocks') = 'array'),
    PRIMARY KEY (document_set_id, section_id),
    UNIQUE (document_set_id, section_order)
);

CREATE FUNCTION protect_infrastructure_document_set() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Infrastructure document versions cannot be deleted';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
        OR NEW.version IS DISTINCT FROM OLD.version
        OR NEW.author IS DISTINCT FROM OLD.author
        OR NEW.source IS DISTINCT FROM OLD.source
        OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR NOT ((OLD.status = 'STAGED' AND NEW.status = 'PUBLISHED')
            OR (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED'))
        OR (NEW.status = 'PUBLISHED' AND (NEW.published_by IS NULL OR NEW.published_at IS NULL))
        OR (NEW.status = 'RETIRED' AND (NEW.published_by IS DISTINCT FROM OLD.published_by OR NEW.published_at IS DISTINCT FROM OLD.published_at)) THEN
        RAISE EXCEPTION 'Infrastructure document versions are immutable except for publication status';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER infrastructure_document_set_immutable
    BEFORE UPDATE OR DELETE ON infrastructure_document_sets
    FOR EACH ROW EXECUTE FUNCTION protect_infrastructure_document_set();

CREATE FUNCTION reject_infrastructure_section_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Infrastructure sections are immutable; create a reviewed document version';
END;
$$;

CREATE TRIGGER infrastructure_sections_immutable
    BEFORE UPDATE OR DELETE ON infrastructure_sections
    FOR EACH ROW EXECUTE FUNCTION reject_infrastructure_section_mutation();

CREATE FUNCTION require_staged_infrastructure_section() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    parent_status text;
BEGIN
    SELECT status INTO parent_status
    FROM infrastructure_document_sets
    WHERE id = NEW.document_set_id
    FOR UPDATE;

    IF parent_status IS DISTINCT FROM 'STAGED' THEN
        RAISE EXCEPTION 'Infrastructure sections must belong to a staged version';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER infrastructure_sections_require_staged_parent
    BEFORE INSERT ON infrastructure_sections
    FOR EACH ROW EXECUTE FUNCTION require_staged_infrastructure_section();

CREATE INDEX infrastructure_sections_published_order
    ON infrastructure_sections (document_set_id, section_order);

COMMIT;
