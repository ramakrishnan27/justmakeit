-- 025_email_library.sql
-- The platform's library of ready-made email designs. The Site admin builds them (text, formatting, buttons and pictures);
-- a member who starts a new email template chooses one, and the design is COPIED into their own product or client (see the
-- Email project: the pictures are copied into email_images with new ids), so a design is never changed by whoever uses it.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead. New tables only; no permission is added (a member needs emailtemplates.manage, a Site admin
-- needs nothing but being one).
--
-- Design (the channels pattern of 011):
--   * Both tables are GLOBAL: no agency_id, a design belongs to the platform. app_user has NO privilege on either (a design
--     may be unpublished, a picture is bytes), row-level security is enabled and forced, and everything goes through
--     SECURITY DEFINER functions with a fixed search_path that are not callable by PUBLIC.
--   * Site admin functions start with the existing site_admin_require() (it checks site_admins inside the database).
--   * Member functions ask email_library_caller_allowed(): an ACTIVE member of an ACTIVE organization whose role holds
--     emailtemplates.manage. A member sees published designs only, and no creator.
--   * The pictures of a design are their own table, not email_images: that one is a tenant table (organization and product
--     are required). Same limits: PNG, JPEG or GIF, at most 1 MB, the type CHECKed and the size equal to the bytes.
--   * A design is checked like an email template (019): name 1..120 and unique in any letter case, subject 1..200, preview text
--     up to 150, no control characters in what goes into a header, the document an object of at most 1 MB. The document itself
--     (the email profile of the rich text, at most five pictures, every picture one of the library's) is checked by the API.
--   * Updating is compare-and-set on updated_at, so two people editing one design cannot overwrite each other.
--   * People columns are NULLABLE with ON DELETE SET NULL: removing an account must not remove the platform's designs.
--   * An unused picture (a design that changed, a design that was deleted) stays; nothing cleans them up yet.

CREATE TABLE IF NOT EXISTS email_library_templates (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text        NOT NULL,
    description   text        NOT NULL DEFAULT '',
    subject       text        NOT NULL,
    preview_text  text        NOT NULL DEFAULT '',
    body_doc      jsonb       NOT NULL,
    body_text     text        NOT NULL DEFAULT '',
    is_published  boolean     NOT NULL DEFAULT true,
    created_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_library_name CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_library_description CHECK (char_length(description) <= 300 AND description !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_library_subject CHECK (
        char_length(subject) BETWEEN 1 AND 200 AND subject = btrim(subject) AND subject !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_library_preview_text CHECK (char_length(preview_text) <= 150 AND preview_text !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_library_body_doc CHECK (jsonb_typeof(body_doc) = 'object' AND octet_length(body_doc::text) <= 1048576),
    CONSTRAINT ck_email_library_body_text CHECK (char_length(body_text) <= 200000)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_email_library_name ON email_library_templates (lower(name));
CREATE INDEX IF NOT EXISTS ix_email_library_created_by ON email_library_templates (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_library_updated_by ON email_library_templates (updated_by) WHERE updated_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_library_images (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    content_type  text        NOT NULL,
    byte_size     integer     NOT NULL,
    data          bytea       NOT NULL,
    created_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_library_images_type CHECK (content_type IN ('image/png', 'image/jpeg', 'image/gif')),
    CONSTRAINT ck_email_library_images_size CHECK (byte_size BETWEEN 1 AND 1048576 AND byte_size = octet_length(data))
);

CREATE INDEX IF NOT EXISTS ix_email_library_images_created_by ON email_library_images (created_by) WHERE created_by IS NOT NULL;

REVOKE ALL ON email_library_templates FROM app_user;
REVOKE ALL ON email_library_images FROM app_user;

ALTER TABLE email_library_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_library_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE email_library_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_library_images FORCE ROW LEVEL SECURITY;

-- FORCE ROW LEVEL SECURITY also binds the table owner, which would blind the definer functions below unless the owner is a
-- superuser: the migrating role gets a policy of its own, by name, never for app_user.
DO $$
BEGIN
    EXECUTE 'DROP POLICY IF EXISTS owner_manage ON email_library_templates';
    EXECUTE format('CREATE POLICY owner_manage ON email_library_templates FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
    EXECUTE 'DROP POLICY IF EXISTS owner_manage ON email_library_images';
    EXECUTE format('CREATE POLICY owner_manage ON email_library_images FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;

-- ---------------------------------------------------------------------------------------------
-- The Site admin: designs
-- ---------------------------------------------------------------------------------------------
-- Every design, published or not, newest change first. No document: a list does not need it.
CREATE OR REPLACE FUNCTION site_admin_email_library_list()
    RETURNS TABLE (
        id uuid,
        name text,
        description text,
        subject text,
        preview_text text,
        is_published boolean,
        created_at timestamptz,
        updated_at timestamptz)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    RETURN QUERY
    SELECT t.id, t.name, t.description, t.subject, t.preview_text, t.is_published, t.created_at, t.updated_at
    FROM email_library_templates t
    ORDER BY t.updated_at DESC, t.id;
END
$$;

-- One design with its document. No row for one that does not exist.
CREATE OR REPLACE FUNCTION site_admin_email_library_get(p_id uuid)
    RETURNS TABLE (
        id uuid,
        name text,
        description text,
        subject text,
        preview_text text,
        body_doc text,
        body_text text,
        is_published boolean,
        created_at timestamptz,
        updated_at timestamptz)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    RETURN QUERY
    SELECT t.id, t.name, t.description, t.subject, t.preview_text, t.body_doc::text, t.body_text, t.is_published,
           t.created_at, t.updated_at
    FROM email_library_templates t
    WHERE t.id = p_id;
END
$$;

-- Adds a design. A name that is taken raises 23505 (the unique index), which the API turns into 409.
CREATE OR REPLACE FUNCTION site_admin_email_library_create(
    p_name         text,
    p_description  text,
    p_subject      text,
    p_preview_text text,
    p_body_doc     text,
    p_body_text    text,
    p_published    boolean)
    RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
DECLARE
    v_id uuid;
BEGIN
    PERFORM site_admin_require();

    INSERT INTO email_library_templates (name, description, subject, preview_text, body_doc, body_text, is_published, created_by, updated_by)
    VALUES (p_name, coalesce(p_description, ''), p_subject, coalesce(p_preview_text, ''), p_body_doc::jsonb, coalesce(p_body_text, ''),
            coalesce(p_published, true), app_user_id(), app_user_id())
    RETURNING email_library_templates.id INTO v_id;

    RETURN v_id;
END
$$;

-- Changes a design that is still as the caller read it. 'saved', 'changed' (somebody saved since) or 'not_found'.
CREATE OR REPLACE FUNCTION site_admin_email_library_update(
    p_id           uuid,
    p_name         text,
    p_description  text,
    p_subject      text,
    p_preview_text text,
    p_body_doc     text,
    p_body_text    text,
    p_expected     timestamptz)
    RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    UPDATE email_library_templates t
       SET name = p_name, description = coalesce(p_description, ''), subject = p_subject, preview_text = coalesce(p_preview_text, ''),
           body_doc = p_body_doc::jsonb, body_text = coalesce(p_body_text, ''), updated_by = app_user_id(), updated_at = now()
     WHERE t.id = p_id AND t.updated_at = p_expected;
    IF FOUND THEN
        RETURN 'saved';
    END IF;

    RETURN CASE WHEN EXISTS (SELECT 1 FROM email_library_templates t WHERE t.id = p_id) THEN 'changed' ELSE 'not_found' END;
END
$$;

-- Shows or hides a design from the members. Changing nothing (already so) is still a success; false when there is no such design.
CREATE OR REPLACE FUNCTION site_admin_email_library_set_published(p_id uuid, p_published boolean)
    RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    UPDATE email_library_templates t
       SET is_published = p_published, updated_by = app_user_id(), updated_at = CASE WHEN t.is_published = p_published THEN t.updated_at ELSE now() END
     WHERE t.id = p_id;
    RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION site_admin_email_library_delete(p_id uuid)
    RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    DELETE FROM email_library_templates t WHERE t.id = p_id;
    RETURN FOUND;
END
$$;

-- ---------------------------------------------------------------------------------------------
-- The Site admin: pictures
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION site_admin_email_library_add_image(p_content_type text, p_data bytea)
    RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
DECLARE
    v_id uuid;
BEGIN
    PERFORM site_admin_require();

    INSERT INTO email_library_images (content_type, byte_size, data, created_by)
    VALUES (p_content_type, octet_length(p_data), p_data, app_user_id())
    RETURNING email_library_images.id INTO v_id;

    RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION site_admin_email_library_image(p_id uuid)
    RETURNS TABLE (content_type text, data bytea)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    RETURN QUERY SELECT i.content_type, i.data FROM email_library_images i WHERE i.id = p_id;
END
$$;

-- Which of these pictures exist (no bytes): a design may only refer to the library's own.
CREATE OR REPLACE FUNCTION site_admin_email_library_images_exist(p_ids uuid[])
    RETURNS TABLE (id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM site_admin_require();

    RETURN QUERY SELECT i.id FROM email_library_images i WHERE i.id = ANY (p_ids);
END
$$;

-- ---------------------------------------------------------------------------------------------
-- A member: published designs
-- ---------------------------------------------------------------------------------------------
-- An active member of an active organization, whose role holds emailtemplates.manage (the permission to make a template).
CREATE OR REPLACE FUNCTION email_library_caller_allowed()
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
    SELECT app_user_id() IS NOT NULL
       AND app_agency_id() IS NOT NULL
       AND EXISTS (
            SELECT 1
            FROM agency_members m
            JOIN agencies a ON a.id = m.agency_id
            WHERE m.agency_id = app_agency_id()
              AND m.user_id = app_user_id()
              AND m.is_active
              AND a.is_active)
       AND org_caller_holds('emailtemplates.manage')
$$;

CREATE OR REPLACE FUNCTION member_email_library_list()
    RETURNS TABLE (
        id uuid,
        name text,
        description text,
        subject text,
        preview_text text,
        updated_at timestamptz)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT email_library_caller_allowed() THEN
        RAISE EXCEPTION 'Using the email designs requires the emailtemplates.manage permission.' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT t.id, t.name, t.description, t.subject, t.preview_text, t.updated_at
    FROM email_library_templates t
    WHERE t.is_published
    ORDER BY t.name, t.id;
END
$$;

-- One published design with its document. No row for one that is hidden or does not exist.
CREATE OR REPLACE FUNCTION member_email_library_get(p_id uuid)
    RETURNS TABLE (
        id uuid,
        name text,
        description text,
        subject text,
        preview_text text,
        body_doc text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT email_library_caller_allowed() THEN
        RAISE EXCEPTION 'Using the email designs requires the emailtemplates.manage permission.' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT t.id, t.name, t.description, t.subject, t.preview_text, t.body_doc::text
    FROM email_library_templates t
    WHERE t.id = p_id AND t.is_published;
END
$$;

-- The pictures asked for, with their bytes. Only those of a published design can be read this way, so a hidden design's
-- pictures are not handed out by guessing an id.
CREATE OR REPLACE FUNCTION member_email_library_images(p_ids uuid[])
    RETURNS TABLE (id uuid, content_type text, data bytea)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT email_library_caller_allowed() THEN
        RAISE EXCEPTION 'Using the email designs requires the emailtemplates.manage permission.' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT i.id, i.content_type, i.data
    FROM email_library_images i
    WHERE i.id = ANY (p_ids)
      AND EXISTS (
            SELECT 1
            FROM email_library_templates t
            WHERE t.is_published AND t.body_doc::text LIKE '%' || i.id::text || '%');
END
$$;

REVOKE ALL ON FUNCTION site_admin_email_library_list() FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_get(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_create(text, text, text, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_update(uuid, text, text, text, text, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_set_published(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_delete(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_add_image(text, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_image(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_admin_email_library_images_exist(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION email_library_caller_allowed() FROM PUBLIC;
REVOKE ALL ON FUNCTION member_email_library_list() FROM PUBLIC;
REVOKE ALL ON FUNCTION member_email_library_get(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION member_email_library_images(uuid[]) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION site_admin_email_library_list() TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_get(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_create(text, text, text, text, text, text, boolean) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_update(uuid, text, text, text, text, text, text, timestamptz) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_set_published(uuid, boolean) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_delete(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_add_image(text, bytea) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_image(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION site_admin_email_library_images_exist(uuid[]) TO app_user;
GRANT EXECUTE ON FUNCTION member_email_library_list() TO app_user;
GRANT EXECUTE ON FUNCTION member_email_library_get(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION member_email_library_images(uuid[]) TO app_user;
-- email_library_caller_allowed() is internal: the member functions call it as the owner, app_user never does.

-- ---------------------------------------------------------------------------------------------
-- The Site admin's menu
-- ---------------------------------------------------------------------------------------------
-- Seeded like every menu page (ON CONFLICT DO NOTHING, then menu_apply_default_items()), so a restart never undoes what the
-- Site admin did with the item. Not locked: it is not needed to repair a broken menu. No permission: a Site admin's token has none
-- and every /v1/site route checks site_admins in the database.
INSERT INTO menu_pages
    (app, key, path, title, permission_key, default_label, default_icon, default_sort_order, default_is_locked)
VALUES
    ('admin', 'email-templates', '/admin/email-templates', 'Email templates', NULL, 'Email templates', 'mail', 16, false)
ON CONFLICT (app, key) DO NOTHING;

SELECT menu_apply_default_items();
