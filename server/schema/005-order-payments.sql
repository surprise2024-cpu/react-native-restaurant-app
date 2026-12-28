-- Review-only migration for the Neon auth-test database. Execute only after approval.
BEGIN;

DO $migration$
BEGIN
  IF current_user <> 'neondb_owner' OR current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Migration 005 requires the approved owner and database.';
  END IF;
  IF has_any_column_privilege('restaurant_app_runtime', 'public.orders', 'UPDATE') THEN
    RAISE EXCEPTION 'Migration 005 requires orders to have no existing runtime UPDATE privileges.';
  END IF;
END;
$migration$;

CREATE TABLE public.order_payments (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  reference text NOT NULL UNIQUE CHECK (
    reference ~ '^RA-PAY-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ),
  amount_cents integer NOT NULL CHECK (amount_cents >= 100),
  currency text NOT NULL CHECK (currency = 'ZAR'),
  status text NOT NULL DEFAULT 'initializing'
    CHECK (status IN ('initializing', 'pending', 'failed', 'abandoned', 'verified')),
  authorization_url text CHECK (authorization_url IS NULL OR char_length(authorization_url) > 0),
  paystack_transaction_id text UNIQUE CHECK (paystack_transaction_id ~ '^[1-9][0-9]*$'),
  paid_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT order_payments_verified_fields_check CHECK (
    (status = 'verified' AND paystack_transaction_id IS NOT NULL AND paid_at IS NOT NULL
      AND verified_at IS NOT NULL AND authorization_url IS NULL)
    OR (status <> 'verified' AND paystack_transaction_id IS NULL AND paid_at IS NULL)
  ),
  CONSTRAINT order_payments_initialization_check CHECK (
    status <> 'initializing' OR (authorization_url IS NULL AND verified_at IS NULL)
  ),
  CONSTRAINT order_payments_failed_verification_check CHECK (
    status NOT IN ('failed', 'abandoned') OR verified_at IS NOT NULL
  )
);

ALTER TABLE public.orders
  DROP CONSTRAINT orders_payment_status_check,
  ADD CONSTRAINT orders_payment_status_check CHECK (payment_status IN ('unpaid', 'paid'));

-- New orders must start unpaid even though the status constraint now permits paid orders.
ALTER POLICY orders_customer_insert ON public.orders
  WITH CHECK (customer_id = current_setting('restaurant.customer_id', true) AND payment_status = 'unpaid');

ALTER TABLE public.order_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_payments FORCE ROW LEVEL SECURITY;

CREATE POLICY order_payments_customer_select ON public.order_payments
  FOR SELECT TO restaurant_app_runtime
  USING (EXISTS (
    SELECT 1 FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
    WHERE o.id = order_payments.order_id
      AND o.customer_id = current_setting('restaurant.customer_id', true)
      AND u.role = 'customer'
  ));

CREATE POLICY order_payments_customer_insert ON public.order_payments
  FOR INSERT TO restaurant_app_runtime
  WITH CHECK (status = 'initializing' AND EXISTS (
    SELECT 1 FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
    WHERE o.id = order_payments.order_id
      AND o.customer_id = current_setting('restaurant.customer_id', true)
      AND u.role = 'customer'
      AND o.payment_status = 'unpaid'
      AND o.total_cents = order_payments.amount_cents AND o.currency = order_payments.currency
  ));

CREATE POLICY order_payments_customer_update ON public.order_payments
  FOR UPDATE TO restaurant_app_runtime
  USING (status <> 'verified' AND EXISTS (
    SELECT 1 FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
    WHERE o.id = order_payments.order_id
      AND o.customer_id = current_setting('restaurant.customer_id', true)
      AND u.role = 'customer' AND o.payment_status = 'unpaid'
  ))
  WITH CHECK (status IN ('pending', 'failed', 'abandoned', 'verified') AND EXISTS (
    SELECT 1 FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
    WHERE o.id = order_payments.order_id
      AND o.customer_id = current_setting('restaurant.customer_id', true)
      AND u.role = 'customer' AND o.payment_status = 'unpaid'
      AND o.total_cents = order_payments.amount_cents AND o.currency = order_payments.currency
  ));

-- The backend verifies Paystack and updates both tables in the same transaction.
-- Do not reference order_payments in this orders policy: its policies already reference orders.
CREATE POLICY orders_customer_payment_update ON public.orders
  FOR UPDATE TO restaurant_app_runtime
  USING (customer_id = current_setting('restaurant.customer_id', true) AND payment_status = 'unpaid'
    AND EXISTS (SELECT 1 FROM public."user" u WHERE u.id = orders.customer_id AND u.role = 'customer'))
  WITH CHECK (customer_id = current_setting('restaurant.customer_id', true) AND payment_status = 'paid'
    AND EXISTS (SELECT 1 FROM public."user" u WHERE u.id = orders.customer_id AND u.role = 'customer'));

-- Reject paid orders without a matching verified payment. Run with the caller's RLS and privileges.
CREATE FUNCTION public.require_verified_order_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $payment_guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.order_payments p
    WHERE p.order_id = NEW.id AND p.status = 'verified'
      AND p.amount_cents = NEW.total_cents AND p.currency = NEW.currency
  ) THEN
    RAISE EXCEPTION 'A paid order requires a matching verified payment.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$payment_guard$;

CREATE TRIGGER orders_require_verified_payment
  AFTER UPDATE OF payment_status ON public.orders
  FOR EACH ROW
  WHEN (OLD.payment_status IS DISTINCT FROM NEW.payment_status AND NEW.payment_status = 'paid')
  EXECUTE FUNCTION public.require_verified_order_payment();

-- The backend updates the verified payment first, then marks its order paid.
-- Defer the inverse check until commit so both changes must succeed together.
CREATE FUNCTION public.require_paid_verified_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $verified_payment_guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = NEW.order_id AND o.payment_status = 'paid'
      AND o.total_cents = NEW.amount_cents AND o.currency = NEW.currency
  ) THEN
    RAISE EXCEPTION 'A verified payment requires a matching paid order.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$verified_payment_guard$;

CREATE CONSTRAINT TRIGGER order_payments_require_paid_order
  AFTER UPDATE ON public.order_payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'verified')
  EXECUTE FUNCTION public.require_paid_verified_order();

-- Clear any default grants on the new table before assigning the required columns.
REVOKE ALL PRIVILEGES ON TABLE public.order_payments FROM PUBLIC, restaurant_app_runtime;
REVOKE ALL PRIVILEGES ON FUNCTION public.require_verified_order_payment() FROM PUBLIC, restaurant_app_runtime;
REVOKE ALL PRIVILEGES ON FUNCTION public.require_paid_verified_order() FROM PUBLIC, restaurant_app_runtime;

GRANT SELECT (order_id, reference, amount_cents, currency, status, authorization_url)
  ON TABLE public.order_payments TO restaurant_app_runtime;
GRANT INSERT (order_id, reference, amount_cents, currency, status)
  ON TABLE public.order_payments TO restaurant_app_runtime;
GRANT UPDATE (status, authorization_url, paystack_transaction_id, paid_at, verified_at, updated_at)
  ON TABLE public.order_payments TO restaurant_app_runtime;
GRANT UPDATE (payment_status, updated_at)
  ON TABLE public.orders TO restaurant_app_runtime;

COMMIT;
