-- 026_email_library_layouts.sql
-- The editable layout behind a library design. The Site admin now builds a design on a canvas (shapes, text, pictures), and what
-- members receive is the PICTURE of it (an emailImage block in the design's document, see 025). The layout is what lets the Site admin
-- open the canvas again and change it: it belongs to the design, is never shown to a member and never leaves the Site admin's editor.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new numbered
-- script instead. A new table only: 025 is not touched (an existing design simply has no layout and opens on a blank canvas).
--
-- The channels pattern of 011 and 025: the table is GLOBAL (no agency_id), app_user has NO privilege on it, row-level security is
-- enabled and forced, and everything goes through SECURITY DEFINER functions with a fixed search_path that are not callable by PUBLIC
-- and that start with the existing site_admin_require(). A member has no function at all: a layout is not part of what they copy.
-- Deleting a design deletes its layout (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS email_library_layouts (
    template_id  uuid        PRIMARY KEY REFERENCES email_library_templates (id) ON DELETE CASCADE,
    layout_doc   jsonb       NOT NULL,
    updated_by   uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_library_layouts_doc CHECK (jsonb_typeof(layout_doc) = 'object' AND octet_length(layout_doc::text) <= 1048576)
);

CREATE INDEX IF NOT EXISTS ix_email_library_layouts_updated_by ON email_library_layouts (updated_by) WHERE updated_by IS NOT NULL;

REVOKE ALL ON email_library_layouts FROM app_user;

ALTER TABLE email_library_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_library_layouts FORCE ROW LEVEL SECURITY;

-- FORCE ROW LEVEL SECURITY also binds the table owner, which would blind the definer functions below unless the owner is a
-- superuser: the migrating role gets a policy of its own, by name, never for app_user.
DO $$
BEGIN
    EXECUTE 'DROP POLICY IF EXISTS owner_manage ON email_library_layouts';
    EXECUTE format('CREATE POLICY owner_manage ON email_library_layouts FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;

-- The layout of a design as text, or NULL when it has none (or there is no such design).
CREATE OR REPLACE FUNCTION site_admin_email_library_layout_get(p_id uuid)
    RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    RETURN (SELECT l.layout_doc::text FROM email_library_layouts l WHERE l.template_id = p_id);
END
$$;

-- Keeps the layout of a design, replacing the one it had. False when there is no such design.
CREATE OR REPLACE FUNCTION site_admin_email_library_layout_set(p_id uuid, p_layout text)
    RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    INSERT INTO email_library_layouts (template_id, layout_doc, updated_by)
    SELECT t.id, p_layout::jsonb, app_user_id()
    FROM email_library_templates t
    WHERE t.id = p_id
    ON CONFLICT (template_id) DO UPDATE
        SET layout_doc = EXCLUDED.layout_doc, updated_by = EXCLUDED.updated_by, updated_at = now();

    RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION site_admin_email_library_layout_get(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_layout_set(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_admin_email_library_layout_get(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_layout_set(uuid, text) TO app_user;
