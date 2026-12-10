-- 027_email_design_layouts.sql
-- The canvas of an email a member drew (the Canva-style editor of an email template or of a campaign). The email itself is still
-- the document of its own table: one large picture (an emailImage block), so the preview, the sender and the tracking are unchanged.
-- This table only keeps what the canvas editor needs to open the drawing again, and members never read it as an email.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead. New tables only: no existing table changes and no permission is added (whoever may write a template or a
-- campaign may keep its canvas; the services check that).
--
-- Design:
--   * Two tenant tables, one per kind of email: agency_id NOT NULL -> agencies ON DELETE CASCADE, row-level security enabled and
--     forced, one policy tenant_isolation. A layout is removed with its template or campaign (ON DELETE CASCADE).
--   * email_template_layouts points at email_templates(id) only (019 has no (id, agency_id) key and that table is left alone), so the
--     application writes it with an INSERT ... SELECT from the template under the caller's own row-level security: a layout cannot
--     be attached to another organization's template. campaign_layouts uses the (id, agency_id) key campaigns already has.
--   * layout_doc is a JSON object kept as the canvas editor wrote it; the server never reads into it. The service limits it to
--     700,000 bytes as sent; the CHECK allows 1 MiB of the text PostgreSQL writes back (jsonb::text is spaced out, about a tenth more).
--   * updated_by is NULLABLE with ON DELETE SET NULL: removing a member's last membership deletes their users row, and the
--     organization's emails must keep their drawings.

CREATE TABLE IF NOT EXISTS email_template_layouts (
    template_id  uuid        PRIMARY KEY REFERENCES email_templates (id) ON DELETE CASCADE,
    agency_id    uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    layout_doc   jsonb       NOT NULL,
    updated_by   uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_email_template_layouts_doc CHECK (jsonb_typeof(layout_doc) = 'object' AND octet_length(layout_doc::text) <= 1048576)
);

CREATE INDEX IF NOT EXISTS ix_email_template_layouts_agency ON email_template_layouts (agency_id);
CREATE INDEX IF NOT EXISTS ix_email_template_layouts_updated_by ON email_template_layouts (updated_by) WHERE updated_by IS NOT NULL;

ALTER TABLE email_template_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_template_layouts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON email_template_layouts;
CREATE POLICY tenant_isolation ON email_template_layouts
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());

CREATE TABLE IF NOT EXISTS campaign_layouts (
    campaign_id  uuid        PRIMARY KEY,
    agency_id    uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    layout_doc   jsonb       NOT NULL,
    updated_by   uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_campaign_layouts_campaign FOREIGN KEY (campaign_id, agency_id) REFERENCES campaigns (id, agency_id) ON DELETE CASCADE,
    CONSTRAINT ck_campaign_layouts_doc CHECK (jsonb_typeof(layout_doc) = 'object' AND octet_length(layout_doc::text) <= 1048576)
);

CREATE INDEX IF NOT EXISTS ix_campaign_layouts_agency ON campaign_layouts (agency_id);
CREATE INDEX IF NOT EXISTS ix_campaign_layouts_updated_by ON campaign_layouts (updated_by) WHERE updated_by IS NOT NULL;

ALTER TABLE campaign_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaign_layouts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON campaign_layouts;
CREATE POLICY tenant_isolation ON campaign_layouts
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());
