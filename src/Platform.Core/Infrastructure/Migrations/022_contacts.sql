-- 022_contacts.sql
-- Contacts get a menu item of their own, only a contact's name is required, and the UID is no longer used.
--
-- Idempotent like every script: DbMigrator runs all of them on every start. Once released, never edit this file; add a new
-- numbered script instead.
--
-- Design:
--   * Everything but the name and the status may be missing, and a missing value is NULL (never ''). The checks of 020 pass a NULL,
--     so they stay as they are. A contact without an email address is never a recipient of an email campaign (the application's
--     rule).
--   * uid is no longer read or written. The column and the values already in it are LEFT in place, so nothing is destroyed; its
--     unique constraint does not mind any number of NULLs.
--   * The menu item "Contacts" goes just after Campaign and needs contacts.view, which 020 gave to a company and an agency only. No
--     permission is added or changed, so nobody has to sign in again.

ALTER TABLE contacts ALTER COLUMN uid DROP NOT NULL;
ALTER TABLE contacts ALTER COLUMN email DROP NOT NULL;
ALTER TABLE contacts ALTER COLUMN mobile DROP NOT NULL;
ALTER TABLE contacts ALTER COLUMN location DROP NOT NULL;
ALTER TABLE contacts ALTER COLUMN product_name DROP NOT NULL;
ALTER TABLE contacts ALTER COLUMN client_name DROP NOT NULL;

INSERT INTO menu_pages
    (app, key, path, title, permission_key, default_label, default_icon, default_sort_order, default_is_locked)
VALUES
    ('member', 'contacts', '/contacts', 'Contacts', 'contacts.view', 'Contacts', 'contact', 15, false)
ON CONFLICT (app, key) DO NOTHING;

-- Once only (until the item has been made): go just after Campaign and move what follows one down. Later starts change nothing, so
-- what the Site admin arranged is never undone.
DO $$
DECLARE
    campaigns_at integer;
BEGIN
    IF EXISTS (SELECT 1 FROM menu_pages WHERE app = 'member' AND key = 'contacts' AND NOT default_item_created) THEN
        SELECT sort_order INTO campaigns_at FROM menu_items WHERE menu_key = 'member' AND page_key = 'campaigns';
        IF campaigns_at IS NOT NULL THEN
            UPDATE menu_items SET sort_order = sort_order + 1 WHERE menu_key = 'member' AND sort_order > campaigns_at;
            UPDATE menu_pages SET default_sort_order = campaigns_at + 1 WHERE app = 'member' AND key = 'contacts';
        END IF;
    END IF;
END
$$;

SELECT menu_apply_default_items();
