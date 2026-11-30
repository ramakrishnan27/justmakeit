-- 020_campaigns.sql
-- Campaigns and the contacts they are for. A company or a marketing agency uploads its customers (a CSV file) for each product or
-- client, then writes a campaign and picks who it is for and when it should go. NOTHING IS SENT YET: a campaign is a draft or is
-- scheduled, and the sender comes in a later step.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead. (Senders, suppressions and the rest of the sending schema take the next number.)
--
-- Design:
--   * Five permissions: campaigns.view, campaigns.create (write, change, copy and delete drafts), campaigns.schedule,
--     contacts.view (read the customers, who are personal data) and contacts.manage (upload and delete them). Held in a company and
--     an agency only: an individual creator holds none by default, and the API refuses a creator whatever the Site admin grants.
--     The seed is ON CONFLICT DO NOTHING and never updates a grant. Adding the grants raises the permission version once, so
--     everybody signs in again once.
--   * contacts is a tenant table. agency_id is the organization that owns the row: the company's id for a company, the agency's id
--     for a marketing agency. workspace_id is the product (company) or client (agency) it was uploaded for. Both are set by the
--     server, never read from the file. uid is the customer's own identifier, one row per uid and workspace.
--   * campaigns is a tenant table. channel allows the four kinds of campaign; only email can be written so far (the API's rule).
--     status allows the states the sender will need, so that adding it does not change this table.
--   * workspaces has no (id, agency_id) key (an existing table, left alone), so workspace_id is a plain foreign key and the service
--     reads the workspace through its own filtered query.
--   * People columns are NULLABLE with ON DELETE SET NULL: removing a member must not remove the organization's data.
--   * 014 left content_posts.campaign_id without a foreign key "until campaigns exist": this script adds it, as 014 asks.
--   * A deleted workspace (017) keeps its rows; every query leaves them out. Its scheduled campaigns go back to draft, as its
--     scheduled posts do, so that restoring it cannot make an old campaign go out.
--   * The menu item "Campaign" goes just before Calendar.

INSERT INTO permissions (key, title, description, is_protected) VALUES
    ('campaigns.view', 'View campaigns', 'Open the Campaign page and see the campaigns of each product or client.', false),
    ('campaigns.create', 'Write campaigns', 'Add, change, copy and delete draft campaigns.', false),
    ('campaigns.schedule', 'Schedule campaigns', 'Schedule a campaign, or take a scheduled one back to draft.', false),
    ('contacts.view', 'View contacts', 'See the customers uploaded for each product or client.', false),
    ('contacts.manage', 'Manage contacts', 'Upload and delete the customers of each product or client.', false)
ON CONFLICT (key) DO NOTHING;

-- Eight (model, role) slots, five permissions each. None for the individual creator.
INSERT INTO role_permissions (business_model, role, permission_key, is_granted)
SELECT s.business_model,
       s.role,
       p.permission_key,
       s.business_model <> 'creator' AND CASE p.permission_key
           WHEN 'campaigns.view' THEN true
           WHEN 'campaigns.create' THEN s.role <> 'clientmanager'
           WHEN 'campaigns.schedule' THEN s.role IN ('organizationadmin', 'marketingmanager')
           WHEN 'contacts.view' THEN s.role <> 'contentwriter'
           ELSE s.role IN ('organizationadmin', 'marketingmanager')
       END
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
CROSS JOIN (VALUES
        ('campaigns.view'), ('campaigns.create'), ('campaigns.schedule'), ('contacts.view'), ('contacts.manage')
     ) AS p (permission_key)
ON CONFLICT (business_model, role, permission_key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- The menu item, just before Calendar
-- ---------------------------------------------------------------------------------------------
INSERT INTO menu_pages
    (app, key, path, title, permission_key, default_label, default_icon, default_sort_order, default_is_locked)
VALUES
    ('member', 'campaigns', '/campaigns', 'Campaign', 'campaigns.view', 'Campaign', 'mail', 14, false)
ON CONFLICT (app, key) DO NOTHING;

-- Once only (until the item has been made): take Calendar's place and move it, and everything after it, one down. Later starts
-- change nothing, so what the Site admin arranged is never undone.
DO $$
DECLARE
    calendar_at integer;
BEGIN
    IF EXISTS (SELECT 1 FROM menu_pages WHERE app = 'member' AND key = 'campaigns' AND NOT default_item_created) THEN
        SELECT sort_order INTO calendar_at FROM menu_items WHERE menu_key = 'member' AND page_key = 'calendar';
        IF calendar_at IS NOT NULL THEN
            UPDATE menu_items SET sort_order = sort_order + 1 WHERE menu_key = 'member' AND sort_order >= calendar_at;
            UPDATE menu_pages SET default_sort_order = calendar_at WHERE app = 'member' AND key = 'campaigns';
        END IF;
    END IF;
END
$$;

SELECT menu_apply_default_items();

-- ---------------------------------------------------------------------------------------------
-- contacts
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contacts (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id     uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id  uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    uid           text        NOT NULL,
    full_name     text        NOT NULL,
    email         text        NOT NULL,
    mobile        text        NOT NULL,
    location      text        NOT NULL,
    product_name  text        NOT NULL,
    client_name   text        NOT NULL,
    status        text        NOT NULL,
    created_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_contacts_uid CHECK (char_length(uid) BETWEEN 1 AND 100 AND uid = btrim(uid) AND uid !~ '[[:cntrl:]]'),
    CONSTRAINT ck_contacts_full_name CHECK (char_length(full_name) BETWEEN 1 AND 200 AND full_name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_contacts_email CHECK (char_length(email) BETWEEN 3 AND 254 AND email = lower(email) AND email !~ '[[:space:][:cntrl:]]'),
    CONSTRAINT ck_contacts_mobile CHECK (mobile ~ '^\+?[0-9]{7,15}$'),
    CONSTRAINT ck_contacts_location CHECK (char_length(location) BETWEEN 1 AND 200 AND location !~ '[[:cntrl:]]'),
    CONSTRAINT ck_contacts_product_name CHECK (char_length(product_name) BETWEEN 1 AND 200 AND product_name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_contacts_client_name CHECK (char_length(client_name) BETWEEN 1 AND 200 AND client_name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_contacts_status CHECK (status IN ('active', 'inactive', 'unsubscribed')),
    CONSTRAINT ux_contacts_uid UNIQUE (workspace_id, uid)
);

CREATE INDEX IF NOT EXISTS ix_contacts_agency ON contacts (agency_id);
CREATE INDEX IF NOT EXISTS ix_contacts_workspace_status ON contacts (workspace_id, status);
CREATE INDEX IF NOT EXISTS ix_contacts_workspace_email ON contacts (workspace_id, email);
CREATE INDEX IF NOT EXISTS ix_contacts_workspace_updated ON contacts (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ix_contacts_created_by ON contacts (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_contacts_updated_by ON contacts (updated_by) WHERE updated_by IS NOT NULL;

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON contacts;
CREATE POLICY tenant_isolation ON contacts
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON contacts TO app_user;

-- ---------------------------------------------------------------------------------------------
-- campaigns
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaigns (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id     uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id  uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    channel       text        NOT NULL,
    name          text        NOT NULL,
    subject       text        NOT NULL,
    preview_text  text        NOT NULL DEFAULT '',
    body_doc      jsonb       NOT NULL,
    body_text     text        NOT NULL DEFAULT '',
    audience      jsonb       NOT NULL DEFAULT '{}'::jsonb,
    status        text        NOT NULL DEFAULT 'draft',
    scheduled_at  timestamptz NULL,
    created_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    updated_by    uuid        NULL REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ux_campaigns_id_agency UNIQUE (id, agency_id),
    CONSTRAINT ck_campaigns_channel CHECK (channel IN ('email', 'sms', 'whatsapp', 'telegram')),
    CONSTRAINT ck_campaigns_name CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
    CONSTRAINT ck_campaigns_subject CHECK (
        char_length(subject) <= 200 AND subject !~ '[[:cntrl:]]' AND (channel <> 'email' OR char_length(subject) >= 1)),
    CONSTRAINT ck_campaigns_preview_text CHECK (char_length(preview_text) <= 150 AND preview_text !~ '[[:cntrl:]]'),
    CONSTRAINT ck_campaigns_body_doc CHECK (jsonb_typeof(body_doc) = 'object' AND octet_length(body_doc::text) <= 1048576),
    CONSTRAINT ck_campaigns_body_text CHECK (char_length(body_text) <= 200000),
    CONSTRAINT ck_campaigns_audience CHECK (jsonb_typeof(audience) = 'object' AND octet_length(audience::text) <= 100000),
    CONSTRAINT ck_campaigns_status CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled')),
    CONSTRAINT ck_campaigns_scheduled CHECK (status <> 'scheduled' OR scheduled_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_campaigns_agency_created ON campaigns (agency_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_campaigns_workspace ON campaigns (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_campaigns_due ON campaigns (scheduled_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS ix_campaigns_created_by ON campaigns (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_campaigns_updated_by ON campaigns (updated_by) WHERE updated_by IS NOT NULL;

ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaigns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON campaigns;
CREATE POLICY tenant_isolation ON campaigns
    USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON campaigns TO app_user;

-- The foreign key 014 could not have. Composite, so a post can never point at another organization's campaign.
ALTER TABLE content_posts DROP CONSTRAINT IF EXISTS fk_content_posts_campaign;
ALTER TABLE content_posts ADD CONSTRAINT fk_content_posts_campaign
    FOREIGN KEY (campaign_id, agency_id) REFERENCES campaigns (id, agency_id) ON DELETE SET NULL (campaign_id);

-- ---------------------------------------------------------------------------------------------
-- Deleting a product or client takes its scheduled campaigns back to draft.
-- ---------------------------------------------------------------------------------------------
-- SECURITY INVOKER: it runs as whoever deletes the workspace, under that organization's row-level security.
CREATE OR REPLACE FUNCTION campaigns_unschedule_deleted_workspace()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = public, pg_temp
AS $$
BEGIN
    UPDATE campaigns SET status = 'draft', updated_at = now() WHERE workspace_id = NEW.id AND status = 'scheduled';
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS campaigns_workspace_deleted ON workspaces;
CREATE TRIGGER campaigns_workspace_deleted
    AFTER UPDATE OF deleted_at ON workspaces
    FOR EACH ROW
    WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
    EXECUTE FUNCTION campaigns_unschedule_deleted_workspace();
