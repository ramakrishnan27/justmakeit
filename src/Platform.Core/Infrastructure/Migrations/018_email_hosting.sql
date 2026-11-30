-- 018_email_hosting.sql
-- Email hosting: the SMTP settings a product (company), a client (agency) or a creator's workspace sends email with. A workspace
-- may have several, and exactly one of them is the default, the one campaigns will use.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead. No existing table changes. (The rest of the email schema, senders, contacts, lists and suppressions,
-- takes the next number.)
--
-- Design:
--   * A new permission, emailhosting.manage, covers reading and changing these settings, which hold mail server logins. Held by
--     default by the organization admin of a company and of an agency, and by the content writer of an individual creator, who
--     works alone. The seed is ON CONFLICT DO NOTHING and never updates a grant, so a restart does not undo what the Site admin
--     set. Adding the grants raises the permission version once, so everybody signs in again once.
--   * email_hosting_configs is a tenant table: agency_id NOT NULL -> agencies ON DELETE CASCADE, row-level security enabled and
--     forced, one policy tenant_isolation. workspaces has no (id, agency_id) key (an existing table, left alone), so
--     workspace_id is a plain foreign key and the service reads the workspace through its own filtered query, as Media and
--     Content Studio do.
--   * The password is stored only encrypted (AES-GCM, by the API, with a key that is not in the database), so a copy of the
--     database alone does not give away a mail server. It is never sent back to a browser.
--   * Only encrypted connections: security is starttls or ssltls. There is no "none".
--   * One default per workspace is a partial unique index. The API keeps "there is one whenever there is any" by locking the
--     workspace row while it changes these rows.
--   * People columns are NULLABLE with ON DELETE SET NULL: removing a member's last membership deletes their users row, and the
--     organization's settings must stay.
--   * A deleted workspace (017) keeps its rows; every query leaves them out until it is restored.
--   * email_channel_enabled(): app_user has no privilege on channels, so whether the Site admin enabled Email for the current
--     organization is asked through this narrow SECURITY DEFINER function. The Email channel is the built-in one with the
--     icon key 'email' (011), whatever it is called. The owner policies it needs already exist (007, 011).

INSERT INTO permissions (key, title, description, is_protected) VALUES
    ('emailhosting.manage', 'Manage email hosting',
        'See, add, change and delete the email hosting (SMTP) settings of each product or client.', false)
ON CONFLICT (key) DO NOTHING;

-- Eight (model, role) slots. The organization admin, and the content writer of an individual creator.
INSERT INTO role_permissions (business_model, role, permission_key, is_granted)
SELECT s.business_model,
       s.role,
       'emailhosting.manage',
       s.role = 'organizationadmin' OR (s.business_model = 'creator' AND s.role = 'contentwriter')
FROM (VALUES
        ('company', 'organizationadmin'),
        ('company', 'marketingmanager'),
        ('company', 'contentwriter'),
        ('agency', 'organizationadmin'),
        ('agency', 'clientmanager'),
        ('agency', 'marketingmanager'),
        ('agency', 'contentwriter'),
        ('creator', 'contentwriter')
     ) AS s (business_model, role)
ON CONFLICT (business_model, role, permission_key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- email_hosting_configs
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_hosting_configs (
    id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id          uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id       uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    name               text        NOT NULL,
    smtp_host          text        NOT NULL,
    smtp_port          integer     NOT NULL,
    security           text        NOT NULL,
    username           text        NOT NULL,
    password_encrypted bytea       NOT NULL,
    from_name          text        NOT NULL,
    from_email         text        NOT NULL,
    reply_to           text        NULL,
    is_default         boolean     NOT NULL DEFAULT false,
    created_by         uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_by         uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_hosting_name CHECK (char_length(name) BETWEEN 1 AND 80 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_hosting_host CHECK (char_length(smtp_host) BETWEEN 1 AND 253 AND smtp_host !~ '[[:space:][:cntrl:]/@]'),
    CONSTRAINT ck_email_hosting_port CHECK (smtp_port BETWEEN 1 AND 65535),
    CONSTRAINT ck_email_hosting_security CHECK (security IN ('starttls', 'ssltls')),
    CONSTRAINT ck_email_hosting_username CHECK (char_length(username) BETWEEN 1 AND 320 AND username !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_hosting_password CHECK (octet_length(password_encrypted) BETWEEN 30 AND 2048),
    CONSTRAINT ck_email_hosting_from_name CHECK (
        char_length(from_name) BETWEEN 1 AND 100 AND from_name = btrim(from_name) AND from_name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_hosting_from_email CHECK (char_length(from_email) BETWEEN 3 AND 254 AND from_email !~ '[[:space:][:cntrl:]]'),
    CONSTRAINT ck_email_hosting_reply_to CHECK (
        reply_to IS NULL OR (char_length(reply_to) BETWEEN 3 AND 254 AND reply_to !~ '[[:space:][:cntrl:]]'))
);

CREATE INDEX IF NOT EXISTS ix_email_hosting_agency ON email_hosting_configs (agency_id);
CREATE INDEX IF NOT EXISTS ix_email_hosting_workspace ON email_hosting_configs (workspace_id);
CREATE INDEX IF NOT EXISTS ix_email_hosting_created_by ON email_hosting_configs (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_hosting_updated_by ON email_hosting_configs (updated_by) WHERE updated_by IS NOT NULL;
-- A name identifies one configuration of a workspace, in any letter case.
CREATE UNIQUE INDEX IF NOT EXISTS ux_email_hosting_name ON email_hosting_configs (workspace_id, lower(name));
-- At most one default per workspace.
CREATE UNIQUE INDEX IF NOT EXISTS ux_email_hosting_default ON email_hosting_configs (workspace_id) WHERE is_default;

ALTER TABLE email_hosting_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_hosting_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON email_hosting_configs;
CREATE POLICY tenant_isolation ON email_hosting_configs
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON email_hosting_configs TO app_user;

-- ---------------------------------------------------------------------------------------------
-- Whether the Email channel is enabled for the caller's organization. False for anyone who is not an active member of it.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION email_channel_enabled()
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
    SELECT app_user_id() IS NOT NULL
       AND app_agency_id() IS NOT NULL
       AND EXISTS (
            SELECT 1
            FROM agency_members m
            WHERE m.agency_id = app_agency_id() AND m.user_id = app_user_id() AND m.is_active)
       AND EXISTS (
            SELECT 1
            FROM organization_channels oc
            JOIN channels c ON c.id = oc.channel_id
            WHERE oc.agency_id = app_agency_id() AND c.icon_key = 'email')
$$;

REVOKE ALL ON FUNCTION email_channel_enabled() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email_channel_enabled() TO app_user;
