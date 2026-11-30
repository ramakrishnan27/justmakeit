-- 021_email_sending.sql
-- Sending scheduled email campaigns: what was sent to whom, how each send went, who unsubscribed, and the one function the sender
-- uses to find due campaigns across organizations. No existing table is changed.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead.
--
-- Design:
--   * Campaigns whose time passed before sending existed go back to draft, ONCE (while campaign_deliveries does not exist yet):
--     people were told nothing would be sent, so nothing may go out by surprise.
--   * campaign_sends: one row per campaign that has been picked up: why it stopped, when to try again, when it finished.
--   * campaign_deliveries: one row per recipient. A row marked 'sending' is never sent again by itself (the process may have died
--     after the mail server took the message), so nobody receives a campaign twice. A delivery outlives its campaign (campaign_id
--     becomes NULL), because the unsubscribe link in the email names the delivery.
--   * email_suppressions: addresses that unsubscribed, per product or client. It is apart from contacts.status, which a person may
--     edit: nothing the application does removes a row from here.
--   * email_claim_campaigns() is SECURITY DEFINER and returns ids only (and whether Email is enabled, which the sender cannot ask
--     for itself: it acts for no person). The sending itself runs on a connection scoped to the organization.

-- ---------------------------------------------------------------------------------------------
-- The owner of the definer function must see campaigns through row-level security; and the one-time reset below.
-- ---------------------------------------------------------------------------------------------
DO $$
BEGIN
    EXECUTE 'DROP POLICY IF EXISTS owner_send ON campaigns';
    EXECUTE format('CREATE POLICY owner_send ON campaigns FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);

    IF to_regclass('public.campaign_deliveries') IS NULL THEN
        UPDATE campaigns SET status = 'draft', updated_at = now() WHERE status = 'scheduled' AND scheduled_at <= now();
    END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------
-- campaign_sends
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaign_sends (
    id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id           uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    campaign_id         uuid        NOT NULL,
    problem             text        NULL,
    detail              text        NULL,
    connection_failures integer     NOT NULL DEFAULT 0,
    retry_at            timestamptz NULL,
    prepared_at         timestamptz NULL,
    finished_at         timestamptz NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ux_campaign_sends_campaign UNIQUE (campaign_id),
    CONSTRAINT fk_campaign_sends_campaign FOREIGN KEY (campaign_id, agency_id)
        REFERENCES campaigns (id, agency_id) ON DELETE CASCADE,
    CONSTRAINT ck_campaign_sends_problem CHECK (problem IS NULL OR problem ~ '^[a-z_]{1,60}$'),
    CONSTRAINT ck_campaign_sends_detail CHECK (detail IS NULL OR char_length(detail) <= 400),
    CONSTRAINT ck_campaign_sends_failures CHECK (connection_failures >= 0)
);

CREATE INDEX IF NOT EXISTS ix_campaign_sends_agency ON campaign_sends (agency_id);

-- ---------------------------------------------------------------------------------------------
-- campaign_deliveries
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaign_deliveries (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id       uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id    uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    campaign_id     uuid        NULL,
    email           text        NOT NULL,
    full_name       text        NOT NULL,
    status          text        NOT NULL DEFAULT 'pending',
    attempts        integer     NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NULL,
    claimed_at      timestamptz NULL,
    sent_at         timestamptz NULL,
    error           text        NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ux_campaign_deliveries_recipient UNIQUE (campaign_id, email),
    CONSTRAINT fk_campaign_deliveries_campaign FOREIGN KEY (campaign_id, agency_id)
        REFERENCES campaigns (id, agency_id) ON DELETE SET NULL (campaign_id),
    CONSTRAINT ck_campaign_deliveries_status CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
    CONSTRAINT ck_campaign_deliveries_email CHECK (char_length(email) BETWEEN 3 AND 254),
    CONSTRAINT ck_campaign_deliveries_name CHECK (char_length(full_name) <= 200),
    CONSTRAINT ck_campaign_deliveries_error CHECK (error IS NULL OR char_length(error) <= 400),
    CONSTRAINT ck_campaign_deliveries_attempts CHECK (attempts >= 0)
);

CREATE INDEX IF NOT EXISTS ix_campaign_deliveries_status ON campaign_deliveries (campaign_id, status);
CREATE INDEX IF NOT EXISTS ix_campaign_deliveries_agency ON campaign_deliveries (agency_id);
CREATE INDEX IF NOT EXISTS ix_campaign_deliveries_workspace ON campaign_deliveries (workspace_id);

-- ---------------------------------------------------------------------------------------------
-- email_suppressions
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_suppressions (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id    uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE,
    workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    email        text        NOT NULL,
    reason       text        NOT NULL DEFAULT 'unsubscribed',
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ux_email_suppressions UNIQUE (workspace_id, email),
    CONSTRAINT ck_email_suppressions_email CHECK (char_length(email) BETWEEN 3 AND 254 AND email = lower(email)),
    CONSTRAINT ck_email_suppressions_reason CHECK (reason IN ('unsubscribed'))
);

CREATE INDEX IF NOT EXISTS ix_email_suppressions_agency ON email_suppressions (agency_id);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['campaign_sends', 'campaign_deliveries', 'email_suppressions'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON %I USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id())', t);
    END LOOP;

    EXECUTE 'DROP POLICY IF EXISTS owner_send ON campaign_sends';
    EXECUTE format('CREATE POLICY owner_send ON campaign_sends FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON campaign_sends TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON campaign_deliveries TO app_user;
-- Default privileges give more than is meant: an unsubscribe is never taken back by the application.
REVOKE UPDATE, DELETE ON email_suppressions FROM app_user;
GRANT SELECT, INSERT ON email_suppressions TO app_user;

-- ---------------------------------------------------------------------------------------------
-- Finding what to send
-- ---------------------------------------------------------------------------------------------
-- 1. A scheduled campaign that is more than p_max_late_minutes overdue (the API was not running) is failed, not sent late.
-- 2. A scheduled campaign that is due becomes 'sending'.
-- 3. Returns the campaigns that are 'sending' and not waiting for a retry. Organizations that are deactivated are left alone.
CREATE OR REPLACE FUNCTION email_claim_campaigns(p_limit integer, p_max_late_minutes integer)
    RETURNS TABLE (agency_id uuid, campaign_id uuid, email_enabled boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'The limit must be between 1 and 100.' USING ERRCODE = '22023';
    END IF;
    IF p_max_late_minutes IS NULL OR p_max_late_minutes NOT BETWEEN 5 AND 10080 THEN
        RAISE EXCEPTION 'The lateness must be between 5 and 10080 minutes.' USING ERRCODE = '22023';
    END IF;

    WITH late AS (
        UPDATE campaigns c
           SET status = 'failed', updated_at = now()
         WHERE c.status = 'scheduled' AND c.channel = 'email'
           AND c.scheduled_at < now() - make_interval(mins => p_max_late_minutes)
        RETURNING c.id, c.agency_id
    )
    INSERT INTO campaign_sends (agency_id, campaign_id, problem, finished_at)
    SELECT late.agency_id, late.id, 'missed_time', now() FROM late
    ON CONFLICT ON CONSTRAINT ux_campaign_sends_campaign
    DO UPDATE SET problem = 'missed_time', detail = NULL, retry_at = NULL, finished_at = now();

    UPDATE campaigns u
       SET status = 'sending', updated_at = now()
     WHERE u.id IN (
        SELECT c.id
          FROM campaigns c
          JOIN agencies a ON a.id = c.agency_id AND a.is_active
          JOIN workspaces w ON w.id = c.workspace_id AND w.deleted_at IS NULL
         WHERE c.status = 'scheduled' AND c.channel = 'email' AND c.scheduled_at <= now()
         ORDER BY c.scheduled_at, c.id
         LIMIT p_limit
           FOR UPDATE OF c SKIP LOCKED);

    RETURN QUERY
    SELECT c.agency_id,
           c.id,
           EXISTS (SELECT 1 FROM organization_channels oc
                     JOIN channels ch ON ch.id = oc.channel_id
                    WHERE oc.agency_id = c.agency_id AND ch.icon_key = 'email')
      FROM campaigns c
      JOIN agencies a ON a.id = c.agency_id AND a.is_active
      LEFT JOIN campaign_sends s ON s.campaign_id = c.id
     WHERE c.status = 'sending' AND (s.retry_at IS NULL OR s.retry_at <= now())
     ORDER BY c.scheduled_at, c.id
     LIMIT p_limit;
END
$$;

REVOKE ALL ON FUNCTION email_claim_campaigns(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email_claim_campaigns(integer, integer) TO app_user;
