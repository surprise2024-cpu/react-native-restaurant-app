# Restaurant App API

Use Node.js 24. Run `npm ci` at the project root and again in `server/`. Copy `server/.env.example` to `server/.env` and replace the placeholders. Run the backend commands below from `server/`. The backend type check uses TypeScript installed at the project root.

- `npm run dev` starts the server with watch mode. In development it defaults to `0.0.0.0:3000` so devices on the same private network can reach it.
- `npm start` uses the same address configuration. Production requires explicit `HOST` and `PORT` values and rejects wildcard bind addresses.
- `npm run typecheck` checks the backend without emitting files.

Both launch scripts load `server/.env`. Set the following server-only variables locally or inject them into the backend process environment.

| Variable | Value |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string for `restaurant_app_runtime` on `neondb`, with `sslmode=require` and `channel_binding=require`. Get the connection details for the intended Neon test branch. |
| `NEON_AUTH_TEST_HOST` | The exact compute hostname, without a port, independently verified in the **auth-test** branch's connection details. Use the matching direct or pooled hostname. |
| `BETTER_AUTH_SECRET` | A cryptographically random secret of at least 32 characters, with at least 16 distinct characters and no whitespace. |
| `BETTER_AUTH_URL` | The absolute HTTP or HTTPS base URL of the backend. Use HTTPS outside local development. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | A comma-separated list of explicit HTTP or HTTPS origins, with no wildcard, path, query or fragment. |
| `INITIAL_ADMIN_SETUP_TOKEN` | Optional, temporary server-only random secret of at least 32 characters. Set only for the controlled first-admin setup; remove it and restart the server after setup. |
| `HOST` | Optional in development, defaults to `0.0.0.0`. Required in production and must be an explicit interface address or hostname. |
| `PORT` | Optional in development, defaults to `3000`. Required in production and must be between 1 and 65535. |
| `NODE_ENV` | Set to `development` for the local-only wildcard bind defaults. Outside development, `HOST` and `PORT` must be explicit and wildcard hosts are rejected. |

For local development, set `BETTER_AUTH_URL` to the same reachable HTTP origin and port used by the Expo client. During development, its port must match `PORT` (or the default `3000`). Configure the public Expo variable `EXPO_PUBLIC_API_URL` separately for the device running the app. It contains only the API address, never database or Better Auth secrets.

Use the appropriate API address for each local target:

- Physical Android or iPhone: `http://<computer-LAN-IP>:3000`
- Android emulator: `http://10.0.2.2:3000`
- iOS simulator: `http://127.0.0.1:3000`

Replace the LAN IP placeholder with the computer's current private network address. Keep the device and computer on the same local network, allow the development port only on the private network in the computer firewall, and do not configure router port forwarding. The server binds on all local interfaces by default only in development.

For production, configure `NODE_ENV=production`, `HOST`, `PORT`, `BETTER_AUTH_URL`, and `BETTER_AUTH_TRUSTED_ORIGINS` explicitly for the deployment. Use HTTPS for the public auth URL and a specific bind address or hostname. Do not copy local development origins or Expo Go wildcards into production settings.

In the Neon Console, select project **restaurant-app** and branch **auth-test** before getting the connection details. The hostname is the branch safeguard. Verify it in the Console before setting it. Keep both settings out of Expo environment files, frontend code and source control.

The API refuses to start when configuration is missing or invalid. Once it starts, `GET /health` returns HTTP 200 with `{"status":"ok"}` when `SELECT 1` succeeds, or HTTP 503 with `{"status":"unavailable"}` when the query fails.

## Fresh Neon database

Have an authorized database administrator prepare the intended test branch and apply these files in order from `server/schema/`:

1. `better-auth.sql`
2. `001-admin-roles.sql`
3. `002-customer-profile.sql`
4. `003-menu-catalog.sql`
5. `003-menu-catalog-seed.sql`, only for an empty catalog
6. `004-orders.sql`
7. `005-order-payments.sql`, once, after the prerequisites below are in place
8. [`server/schema/006-admin-dashboard.sql`](schema/006-admin-dashboard.sql), once, after Migration 005

The repository does not contain a complete, verified runtime-role bootstrap. An authorized database administrator must provision the restricted `restaurant_app_runtime` login, database CONNECT, public schema USAGE, and the effective access needed by Better Auth, the profile and administrator routes, and the catalog and order routes. Migration 004 creates the order tables and policies without granting runtime access. Verify the base order access after Migration 004 and before applying Migration 005. The deployed role's effective privileges and memberships have not been verified by this documentation review.

| Area | Access to provision separately for the existing queries |
|---|---|
| Menu and order pricing | SELECT on `menu_categories`, `menu_items`, `menu_option_groups`, and `menu_options`. |
| Orders and order items | SELECT and INSERT on `orders` and `order_items` for creation, returning the created order, request-key recovery, history, and details. Order creation omits the generated identity column `order_items.id`. Migration 005 does not grant sequence privileges. |
| Payment customer lookup and policies | Effective SELECT on `public."user"` columns `id`, `email`, and `role`. This is the payment-specific requirement. Better Auth itself also needs separately provisioned access for its normal auth operations. |
| Payment order lookup | SELECT on `orders` columns `id`, `customer_id`, `total_cents`, `currency`, and `payment_status`, covered by the base order access above. |

Migration 005 explicitly grants these column privileges to `restaurant_app_runtime`:

| Table | Privilege | Columns |
|---|---|---|
| `public.order_payments` | SELECT | `order_id`, `reference`, `amount_cents`, `currency`, `status`, `authorization_url` |
| `public.order_payments` | INSERT | `order_id`, `reference`, `amount_cents`, `currency`, `status` |
| `public.order_payments` | UPDATE | `status`, `authorization_url`, `paystack_transaction_id`, `paid_at`, `verified_at`, `updated_at` |
| `public.orders` | UPDATE | `payment_status`, `updated_at` |

Before those grants, Migration 005 revokes all privileges on `public.order_payments`, `public.require_verified_order_payment()`, and `public.require_paid_verified_order()` from `PUBLIC` and `restaurant_app_runtime`. It revokes no privileges on `public.orders`. It also changes the orders payment-status constraint and RLS policies. Those changes govern which rows and state transitions are allowed. The migration does not provision the login, grant the base access listed above, or establish the role's effective permissions through memberships.

### Migration 005 prerequisites

Run the verified file once on the intended Neon test branch after Migration 004. The opening SQL block checks for `neondb_owner` on `neondb` and rejects an existing effective UPDATE privilege on any orders column for `restaurant_app_runtime`. It does not verify the Neon branch or the full runtime permission baseline.

The runtime role must already exist. The migration owner needs authority to create the payment objects, reference `public.orders(id)`, and alter the orders table and its policies. The existing `orders_payment_status_check` constraint and `orders_customer_insert` policy must be present. New object names must be free. Do not rerun this migration on the database where it has already committed.

Verified SHA-256

`D7544875F394FF18D9F7F7EF8629C1410BAA3FD8E79CEDC0F0D0FCE79E8467FB`

### Migration 006 (Admin Dashboard)

Run this migration as `neondb_owner` on `neondb` in the intended Neon test branch. It creates the restaurant information singleton, grants column-level menu item INSERT and UPDATE access for the admin API, and adds admin SELECT policies for order history on `orders` and `order_items`. The order policies rely on existing runtime SELECT privileges. Do not rerun this migration where it has already committed.

### Paystack Test Mode

Leave both Paystack variables unset to run without payments. To enable hosted test payments, set both in the backend environment:

- `PAYSTACK_TEST_SECRET_KEY` holds the Test Mode secret. Keep it in the backend only and out of all `EXPO_PUBLIC_*` variables.
- `PAYSTACK_CALLBACK_URL` is an absolute, publicly reachable HTTPS URL ending in `/api/payments/paystack/return`, without credentials, a query string, or a fragment. For local testing, use an approved temporary HTTPS tunnel to the Fastify server.

Restart Fastify after changing its environment. Verify the public return page before starting a Test Mode payment. The return page tells the customer to return to the app. The backend separately verifies payment with Paystack before marking the order paid.

## First administrator setup

Review `schema/001-admin-roles.sql` and obtain explicit approval before applying it to the **auth-test** branch. It adds a role column whose default is `customer` and a one-time setup-state row. Do not run it against production.

After the migration has been approved and applied, register and sign in to the existing account that should become the first administrator. Temporarily provide a strong random `INITIAL_ADMIN_SETUP_TOKEN` only to the backend process, then send `POST /api/admin/setup/first-admin` with that account's Better Auth session cookie and an `x-initial-admin-token` header. The server promotes only the session's own account inside a transaction protected by a row lock. The endpoint can succeed once; subsequent and concurrent attempts are rejected. Remove the temporary token from the server environment and restart the backend after success. Never put this token in the Expo environment or mobile app.

The existing first-admin PowerShell helper is machine- and account-specific. It is excluded from the public setup. Use the documented endpoint with an authorized administrator overseeing the one-time promotion.

`GET /api/admin/health` is a protected example route. It requires a valid Better Auth session and reads the caller's role directly from PostgreSQL for every request. The client cannot supply or override the role. Future admin APIs must use the same server-side authorization rule.
