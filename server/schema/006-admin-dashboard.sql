-- Draft for review. Apply after Migration 005 on the intended Neon branch.
BEGIN;

DO $migration$
BEGIN
  IF current_user <> 'neondb_owner' OR current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Migration 006 requires the approved owner and database.';
  END IF;
END;
$migration$;

CREATE TABLE public.restaurant_information (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  address text NOT NULL CHECK (char_length(btrim(address)) BETWEEN 5 AND 500),
  contact_number text NOT NULL CHECK (char_length(btrim(contact_number)) BETWEEN 7 AND 32)
);

ALTER TABLE public.restaurant_information ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_information FORCE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.restaurant_information FROM PUBLIC, restaurant_app_runtime;

-- Fastify sets restaurant.admin_id on the transaction client after verifying
-- the session and the user's stored admin role. Customer routes leave it unset.
CREATE POLICY restaurant_information_admin_select ON public.restaurant_information
  FOR SELECT TO restaurant_app_runtime
  USING (EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = current_setting('restaurant.admin_id', true) AND u.role = 'admin'
  ));

CREATE POLICY restaurant_information_admin_insert ON public.restaurant_information
  FOR INSERT TO restaurant_app_runtime
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = current_setting('restaurant.admin_id', true) AND u.role = 'admin'
  ));

CREATE POLICY restaurant_information_admin_update ON public.restaurant_information
  FOR UPDATE TO restaurant_app_runtime
  USING (EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = current_setting('restaurant.admin_id', true) AND u.role = 'admin'
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = current_setting('restaurant.admin_id', true) AND u.role = 'admin'
  ));

GRANT SELECT (id, name, address, contact_number),
      INSERT (name, address, contact_number),
      UPDATE (name, address, contact_number)
  ON TABLE public.restaurant_information TO restaurant_app_runtime;

-- The catalog shares a database login across routes. Fastify must authorize
-- every menu write. Keep the slug stable after creation.
GRANT INSERT (category_id, slug, name, description, image_url, price_cents, is_available),
      UPDATE (category_id, name, description, image_url, price_cents, is_available)
  ON TABLE public.menu_items TO restaurant_app_runtime;

-- Existing table-level SELECT grants cover these reads. Add only row policies.
CREATE POLICY orders_admin_select ON public.orders
  FOR SELECT TO restaurant_app_runtime
  USING (EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = current_setting('restaurant.admin_id', true) AND u.role = 'admin'
  ));

CREATE POLICY order_items_admin_select ON public.order_items
  FOR SELECT TO restaurant_app_runtime
  USING (EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = current_setting('restaurant.admin_id', true) AND u.role = 'admin'
  ));

COMMIT;
