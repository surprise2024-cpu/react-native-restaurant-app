-- Review-only migration for Neon auth-test. Apply only after explicit approval.
BEGIN;

ALTER TABLE public."user"
  ADD COLUMN "firstName" text
    CHECK (char_length("firstName") BETWEEN 2 AND 100),
  ADD COLUMN "surname" text
    CHECK (char_length("surname") BETWEEN 2 AND 100),
  ADD COLUMN "contactNumber" text
    CHECK (char_length("contactNumber") BETWEEN 7 AND 32),
  ADD COLUMN "deliveryAddress" text
    CHECK (char_length("deliveryAddress") BETWEEN 5 AND 500);

COMMIT;
