BEGIN;

CREATE TABLE public.orders (
  id uuid PRIMARY KEY,
  reference text NOT NULL UNIQUE,
  customer_id text NOT NULL REFERENCES public."user"(id) ON DELETE RESTRICT,
  request_key text NOT NULL,
  request_hash text NOT NULL,
  delivery jsonb NOT NULL CHECK (jsonb_typeof(delivery) = 'object'),
  currency text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  subtotal_cents integer NOT NULL CHECK (subtotal_cents >= 0),
  delivery_fee_cents integer NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  total_cents integer NOT NULL CHECK (total_cents = subtotal_cents + delivery_fee_cents),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status = 'unpaid'),
  fulfillment_status text NOT NULL DEFAULT 'placed' CHECK (fulfillment_status = 'placed'),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (customer_id, request_key)
);
CREATE INDEX orders_customer_history_idx ON public.orders (customer_id, created_at DESC, id DESC);

CREATE TABLE public.order_items (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  menu_item_id integer REFERENCES public.menu_items(id) ON DELETE SET NULL,
  name text NOT NULL,
  base_price_cents integer NOT NULL CHECK (base_price_cents >= 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  options jsonb NOT NULL CHECK (jsonb_typeof(options) = 'array'),
  unit_price_cents integer NOT NULL CHECK (unit_price_cents >= base_price_cents),
  line_total_cents integer NOT NULL CHECK (line_total_cents = unit_price_cents * quantity)
);
CREATE INDEX order_items_order_idx ON public.order_items (order_id, id);
CREATE INDEX order_items_menu_item_idx ON public.order_items (menu_item_id);

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders FORCE ROW LEVEL SECURITY;
CREATE POLICY orders_customer_select ON public.orders FOR SELECT
  USING (customer_id = current_setting('restaurant.customer_id', true));
CREATE POLICY orders_customer_insert ON public.orders FOR INSERT
  WITH CHECK (customer_id = current_setting('restaurant.customer_id', true));

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items FORCE ROW LEVEL SECURITY;
CREATE POLICY order_items_customer_select ON public.order_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id
    AND o.customer_id = current_setting('restaurant.customer_id', true)));
CREATE POLICY order_items_customer_insert ON public.order_items FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id
    AND o.customer_id = current_setting('restaurant.customer_id', true)));

COMMIT;
