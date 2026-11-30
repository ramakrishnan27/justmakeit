-- 019_email_templates.sql
-- Email templates: the subject, preview text and formatted body of an email, saved per product (company), client (agency) or
-- creator's workspace. Campaigns will be built from them later; nothing is sent here.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead. No existing table changes. (The rest of the email schema, senders, contacts, lists and suppressions,
-- takes the next number.)
--
-- Design:
--   * Two permissions. emailtemplates.view (see and preview them) is held by every role by default; emailtemplates.manage (add,
--     change, copy, delete) by everyone who writes content: organization admin, marketing manager and content writer, not the
--     client manager. The seed is ON CONFLICT DO NOTHING and never updates a grant, so a restart does not undo what the Site admin
--     set. Adding the grants raises the permission version once, so everybody signs in again once.
--   * email_templates is a tenant table: agency_id NOT NULL -> agencies ON DELETE CASCADE, row-level security enabled and forced,
--     one policy tenant_isolation. workspaces has no (id, agency_id) key (an existing table, left alone), so workspace_id is a
--     plain foreign key and the service reads the workspace through its own filtered query, as email hosting does.
--   * The body is the editor's document (JSON), never HTML. body_text is its plain text, always derived by the server from the
--     document. The HTML of the preview, and later of a sent email, is made from the document when it is needed and not stored.
--   * The subject and preview text hold no control characters: they will go into mail headers.
--   * People columns are NULLABLE with ON DELETE SET NULL: removing a member's last membership deletes their users row, and the
--     organization's templates must stay.
--   * A deleted workspace (017) keeps its rows; every query leaves them out until it is restored.
--   * Whether the Email channel is enabled is asked with email_channel_enabled() (018).

INSERT INTO permissions (key, title, description, is_protected) VALUES
    ('emailtemplates.view', 'View email templates', 'See and preview the email templates of each product or client.', false),
    ('emailtemplates.manage', 'Manage email templates', 'Add, change, copy and delete the email templates of each product or client.', false)
ON CONFLICT (key) DO NOTHING;

-- Eight (model, role) slots, two permissions each. Every role may view; every role but the client manager may manage.
INSERT INTO role_permissions (business_model, role, permission_key, is_granted)
SELECT s.business_model,
       s.role,
       p.permission_key,
       p.permission_key = 'emailtemplates.view' OR s.role <> 'clientmanager'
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
CROSS JOIN (VALUES ('emailtemplates.view'), ('emailtemplates.manage')) AS p (permission_key)
ON CONFLICT (business_model, role, permission_key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- email_templates
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_templates (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id     uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id  uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    name          text        NOT NULL,
    subject       text        NOT NULL,
    preview_text  text        NOT NULL DEFAULT '',
    body_doc      jsonb       NOT NULL,
    body_text     text        NOT NULL DEFAULT '',
    created_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_templates_name CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_templates_subject CHECK (
        char_length(subject) BETWEEN 1 AND 200 AND subject = btrim(subject) AND subject !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_templates_preview_text CHECK (char_length(preview_text) <= 150 AND preview_text !~ '[[:cntrl:]]'),
    CONSTRAINT ck_email_templates_body_doc CHECK (jsonb_typeof(body_doc) = 'object' AND octet_length(body_doc::text) <= 1048576),
    CONSTRAINT ck_email_templates_body_text CHECK (char_length(body_text) <= 200000)
);

CREATE INDEX IF NOT EXISTS ix_email_templates_agency ON email_templates (agency_id);
CREATE INDEX IF NOT EXISTS ix_email_templates_workspace ON email_templates (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ix_email_templates_created_by ON email_templates (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_templates_updated_by ON email_templates (updated_by) WHERE updated_by IS NOT NULL;
-- A name identifies one template of a workspace, in any letter case.
CREATE UNIQUE INDEX IF NOT EXISTS ux_email_templates_name ON email_templates (workspace_id, lower(name));

ALTER TABLE email_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON email_templates;
CREATE POLICY tenant_isolation ON email_templates
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON email_templates TO app_user;
