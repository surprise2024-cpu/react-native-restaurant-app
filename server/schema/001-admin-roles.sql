-- Review-only migration for the Neon auth-test branch. Do not run before approval.
-- Existing Better Auth users become customers; application clients cannot set this field.
BEGIN;

ALTER TABLE public."user"
  ADD COLUMN "role" text NOT NULL DEFAULT 'customer'
  CHECK ("role" IN ('customer', 'admin'));

CREATE TABLE public.admin_setup_state (
  id integer PRIMARY KEY CHECK (id = 1),
  completed boolean NOT NULL DEFAULT false
);

INSERT INTO public.admin_setup_state (id, completed) VALUES (1, false);

COMMIT;
