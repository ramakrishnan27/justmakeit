-- 023_email_tracking.sql
-- Opens and clicks of campaign emails, for the campaign log. Two new tables; no existing table is changed.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead.
--
-- Design:
--   * campaign_links: the web addresses written into a campaign. A tracked link in an email names a row here, and the redirect goes
--     only to what the row holds, never to anything in the request. A row outlives its campaign (campaign_id becomes NULL), because
--     the emails already sent keep pointing at it.
--   * campaign_events: what happened to one delivery. 'tracked' marks an email that was sent with tracking in it, so "not opened"
--     is told apart from "could not be known"; 'open', 'click' (with its link) and 'unsubscribe' are what its recipient did.
--   * The application may add and read rows, never change or remove them: they are a record.

CREATE TABLE IF NOT EXISTS campaign_links (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id    uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    campaign_id  uuid        NULL,
    url          text        NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_campaign_links_campaign FOREIGN KEY (campaign_id, agency_id)
        REFERENCES campaigns (id, agency_id) ON DELETE SET NULL (campaign_id),
    CONSTRAINT ck_campaign_links_url CHECK (char_length(url) BETWEEN 8 AND 2048 AND url ~* '^https?://')
);

-- md5 because a long address does not fit in an index entry; it only keeps one row per address.
CREATE UNIQUE INDEX IF NOT EXISTS ux_campaign_links_url ON campaign_links (campaign_id, md5(url));
CREATE INDEX IF NOT EXISTS ix_campaign_links_agency ON campaign_links (agency_id);
CREATE INDEX IF NOT EXISTS ix_campaign_links_workspace ON campaign_links (workspace_id);

CREATE TABLE IF NOT EXISTS campaign_events (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id   uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    delivery_id uuid        NOT NULL REFERENCES campaign_deliveries (id) ON DELETE CASCADE,
    kind        text        NOT NULL,
    link_id     uuid        NULL REFERENCES campaign_links (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_campaign_events_kind CHECK (kind IN ('tracked', 'open', 'click', 'unsubscribe')),
    CONSTRAINT ck_campaign_events_link CHECK ((kind = 'click') = (link_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS ix_campaign_events_delivery ON campaign_events (delivery_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS ux_campaign_events_once ON campaign_events (delivery_id, kind)
    WHERE kind IN ('tracked', 'unsubscribe');
CREATE INDEX IF NOT EXISTS ix_campaign_events_agency ON campaign_events (agency_id);
CREATE INDEX IF NOT EXISTS ix_campaign_events_link ON campaign_events (link_id) WHERE link_id IS NOT NULL;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['campaign_links', 'campaign_events'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON %I USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id())', t);
    END LOOP;
END
$$;

-- Default privileges give more than is meant.
REVOKE UPDATE, DELETE ON campaign_links FROM app_user;
REVOKE UPDATE, DELETE ON campaign_events FROM app_user;
GRANT SELECT, INSERT ON campaign_links TO app_user;
GRANT SELECT, INSERT ON campaign_events TO app_user;
