-- 024_email_images.sql
-- Pictures inside an email (a template or a campaign). The editor uploads a picture, the document refers to it by id, and when the
-- email is sent the picture travels inside the message itself (an inline MIME part), so a recipient's mail app needs no address of
-- ours and no sign-in to show it.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead. No existing table changes and no permission is added: whoever may write an email template or a
-- campaign (emailtemplates.manage, campaigns.create) may add a picture to it, which the service checks.
--
-- Design:
--   * email_images is a tenant table: agency_id NOT NULL -> agencies ON DELETE CASCADE, row-level security enabled and forced, one
--     policy tenant_isolation. workspaces has no (id, agency_id) key (an existing table, left alone), so workspace_id is a plain
--     foreign key and the service reads the workspace through its own filtered query, as email templates do.
--   * The bytes are kept here (bytea), at most 1 MB a picture: the picture is part of the email, which a mail provider limits to a
--     few megabytes anyway. The type is the one found in the file's own first bytes (PNG, JPEG or GIF), never the browser's claim.
--   * Rows are only added and read by the application role; nothing changes or deletes one. A picture that no email uses any more is
--     simply left (a clean-up of those is not built).
--   * created_by is NULLABLE with ON DELETE SET NULL: removing a member's last membership deletes their users row, and the
--     organization's emails must keep their pictures.

CREATE TABLE IF NOT EXISTS email_images (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id     uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id  uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    content_type  text        NOT NULL,
    byte_size     integer     NOT NULL,
    data          bytea       NOT NULL,
    created_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_images_type CHECK (content_type IN ('image/png', 'image/jpeg', 'image/gif')),
    CONSTRAINT ck_email_images_size CHECK (byte_size BETWEEN 1 AND 1048576 AND byte_size = octet_length(data))
);

CREATE INDEX IF NOT EXISTS ix_email_images_agency ON email_images (agency_id);
CREATE INDEX IF NOT EXISTS ix_email_images_workspace ON email_images (workspace_id);
CREATE INDEX IF NOT EXISTS ix_email_images_created_by ON email_images (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE email_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_images FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON email_images;
CREATE POLICY tenant_isolation ON email_images
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());

-- 001 gives the application role every right on a new table by default; a picture is only added and read, so the rest is taken back.
REVOKE UPDATE, DELETE ON email_images FROM app_user;
GRANT SELECT, INSERT ON email_images TO app_user;
