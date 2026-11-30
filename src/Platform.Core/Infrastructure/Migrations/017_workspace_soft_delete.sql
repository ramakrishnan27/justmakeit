-- 017_workspace_soft_delete.sql
-- Soft delete of a workspace: a company's product or an agency's client. The row stays, marked deleted, together with everything
-- that belongs to it (posts, tags, templates, media); the application leaves all of it out, and restoring brings it back.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a
-- new numbered script instead.
--
-- Design:
--   * Two columns on workspaces, an existing table (approved): deleted_at (NULL means live) and deleted_by. Nothing is removed,
--     so nothing cascades. deleted_by follows the other people columns: nullable, ON DELETE SET NULL, because removing a
--     member's last membership deletes their users row.
--   * A new permission, workspaces.delete, covering delete and restore, held by default by the organization admin of a company
--     and of an agency. A creator works with the one workspace made at sign-up. The seed is ON CONFLICT DO NOTHING, so a
--     restart does not undo what the Site admin set. Adding the grants raises the permission version once, so everybody signs
--     in again once.
--   * workspace_soft_delete() does the whole deletion in one transaction. It is SECURITY INVOKER on purpose: app_user may
--     already change these rows for its own organization, and row-level security keeps applying. Who may call it is decided by
--     the endpoint's permission, as for the other workspace writes.
--   * A scheduled post of a deleted workspace must never publish, so it goes back to a draft (as "Unschedule" does) and has to be
--     scheduled again after a restore. A post that is being published at that moment cannot be taken back: the deletion is
--     refused. An organization keeps at least one live workspace.
--   * No script before this one is changed: the publishing worker's content_claim_due_publications() (015) needs no change,
--     because a deleted workspace holds no scheduled or publishing post.

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS deleted_by uuid NULL REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_workspaces_deleted_by ON workspaces (deleted_by) WHERE deleted_by IS NOT NULL;

INSERT INTO permissions (key, title, description, is_protected) VALUES
    ('workspaces.delete', 'Delete workspaces',
        'Delete a workspace (a product or a client) of the organization, and restore a deleted one.', false)
ON CONFLICT (key) DO NOTHING;

-- Eight (model, role) slots. Only the organization admin holds it by default (no creator has that role).
INSERT INTO role_permissions (business_model, role, permission_key, is_granted)
SELECT s.business_model, s.role, 'workspaces.delete', s.role = 'organizationadmin'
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
-- What a deletion would do, for the confirmation question. Only the current organization's rows are visible.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION workspace_deletion_preview(p_workspace_id uuid)
    RETURNS TABLE (scheduled_posts integer, publishing_posts integer)
    LANGUAGE sql STABLE
    SET search_path = public, pg_temp
AS $$
    SELECT (count(*) FILTER (WHERE p.status = 'scheduled'))::integer,
           (count(*) FILTER (WHERE p.status = 'publishing' OR EXISTS (
                SELECT 1 FROM content_post_platforms t
                WHERE t.post_id = p.id AND t.agency_id = p.agency_id AND t.publish_status = 'publishing')))::integer
    FROM content_posts p
    WHERE p.agency_id = app_agency_id() AND p.workspace_id = p_workspace_id
$$;

-- ---------------------------------------------------------------------------------------------
-- The deletion. Returns how many scheduled posts went back to draft. Rule codes (P0001): workspace_not_found (unknown, another
-- organization's, or already deleted), last_workspace, workspace_publishing.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION workspace_soft_delete(p_workspace_id uuid)
    RETURNS integer
    LANGUAGE plpgsql
    SET search_path = public, pg_temp
AS $$
DECLARE
    v_agency uuid := app_agency_id();
    v_unscheduled integer;
BEGIN
    IF v_agency IS NULL THEN
        RAISE EXCEPTION 'No organization is set.' USING ERRCODE = '42501';
    END IF;

    -- One deletion at a time in an organization, so two cannot each count the other's workspace as the one that is left.
    PERFORM pg_advisory_xact_lock(hashtextextended('workspace:' || v_agency::text, 0));

    -- Posts and their targets are locked before the workspace row, the order in which scheduling takes them
    -- (SchedulingRepository), so the two cannot deadlock. The publishing worker skips locked targets.
    PERFORM 1 FROM content_posts p
     WHERE p.agency_id = v_agency AND p.workspace_id = p_workspace_id AND p.status IN ('scheduled', 'publishing')
       FOR UPDATE;
    PERFORM 1 FROM content_post_platforms t
      JOIN content_posts p ON p.id = t.post_id AND p.agency_id = t.agency_id
     WHERE p.agency_id = v_agency AND p.workspace_id = p_workspace_id AND p.status IN ('scheduled', 'publishing')
       FOR UPDATE OF t;

    -- Waits for a scheduling that is in progress (it holds this row FOR SHARE) and makes every later one wait for us. Not FOR
    -- UPDATE, which would also stop every insert that merely refers to the workspace.
    PERFORM 1 FROM workspaces w
     WHERE w.id = p_workspace_id AND w.agency_id = v_agency AND w.deleted_at IS NULL
       FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM workspaces w
                    WHERE w.agency_id = v_agency AND w.deleted_at IS NULL AND w.id <> p_workspace_id) THEN
        RAISE EXCEPTION 'last_workspace' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (SELECT 1 FROM workspace_deletion_preview(p_workspace_id) d WHERE d.publishing_posts > 0) THEN
        RAISE EXCEPTION 'workspace_publishing' USING ERRCODE = 'P0001';
    END IF;

    UPDATE content_post_platforms t
       SET publish_status = 'pending', scheduled_at = NULL, retry_count = 0, last_error = NULL
      FROM content_posts p
     WHERE p.id = t.post_id AND p.agency_id = t.agency_id
       AND p.agency_id = v_agency AND p.workspace_id = p_workspace_id AND p.status = 'scheduled';

    -- The date stays on the draft, as the date it was meant for.
    UPDATE content_posts p
       SET status = 'draft', updated_by = app_user_id()
     WHERE p.agency_id = v_agency AND p.workspace_id = p_workspace_id AND p.status = 'scheduled';
    GET DIAGNOSTICS v_unscheduled = ROW_COUNT;

    UPDATE workspaces w
       SET deleted_at = now(), deleted_by = app_user_id()
     WHERE w.id = p_workspace_id AND w.agency_id = v_agency;

    RETURN v_unscheduled;
END
$$;

REVOKE ALL ON FUNCTION workspace_deletion_preview(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION workspace_soft_delete(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION workspace_deletion_preview(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION workspace_soft_delete(uuid) TO app_user;
