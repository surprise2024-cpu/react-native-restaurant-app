import { timingSafeEqual } from "node:crypto";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";

export type SessionUserLookup = (headers: Headers) => Promise<string | null>;
export type AdminErrorStage =
  | "session_lookup"
  | "admin_role_lookup"
  | "database_connect"
  | "transaction_begin"
  | "admin_identity"
  | "dashboard_query"
  | "setup_state_lock"
  | "existing_admin_check"
  | "account_lock"
  | "account_promotion"
  | "setup_state_update"
  | "transaction_commit"
  | "transaction_rollback";
export type AdminErrorLogger = (stage: AdminErrorStage, code: string) => void;

const SAFE_ERROR_CODE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "08000": "PG_CONNECTION_EXCEPTION",
  "08001": "PG_CONNECTION_FAILURE",
  "08003": "PG_CONNECTION_CLOSED",
  "08004": "PG_CONNECTION_REJECTED",
  "08006": "PG_CONNECTION_FAILURE",
  "08P01": "PG_PROTOCOL_ERROR",
  "23502": "PG_NOT_NULL_VIOLATION",
  "23503": "PG_FOREIGN_KEY_VIOLATION",
  "23505": "PG_UNIQUE_VIOLATION",
  "28P01": "PG_AUTHENTICATION_FAILED",
  "28000": "PG_AUTHORIZATION_FAILED",
  "40001": "PG_SERIALIZATION_FAILURE",
  "40P01": "PG_DEADLOCK",
  "42703": "PG_UNDEFINED_COLUMN",
  "42P01": "PG_UNDEFINED_TABLE",
  "57P01": "PG_SERVER_SHUTDOWN",
  ECONNABORTED: "NETWORK_CONNECTION_ABORTED",
  ECONNREFUSED: "NETWORK_CONNECTION_REFUSED",
  ECONNRESET: "NETWORK_CONNECTION_RESET",
  EHOSTUNREACH: "NETWORK_HOST_UNREACHABLE",
  EAI_AGAIN: "NETWORK_DNS_TEMPORARY_FAILURE",
  ENETUNREACH: "NETWORK_UNREACHABLE",
  ENOTFOUND: "NETWORK_DNS_LOOKUP_FAILED",
  ETIMEDOUT: "NETWORK_TIMEOUT",
  EPIPE: "NETWORK_PIPE_FAILURE",
});

type SetupRow = { completed: boolean };
type RoleRow = { role: string };
type UserRow = { id: string };

function hasValidSetupToken(candidate: unknown, expected: string) {
  if (typeof candidate !== "string") return false;
  const supplied = Buffer.from(candidate);
  const configured = Buffer.from(expected);
  return supplied.length === configured.length && timingSafeEqual(supplied, configured);
}

function safeErrorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return "UNKNOWN_ERROR";
  const code = error.code;
  if (typeof code !== "string" || !Object.hasOwn(SAFE_ERROR_CODE_LABELS, code)) {
    return "UNKNOWN_ERROR";
  }
  return SAFE_ERROR_CODE_LABELS[code];
}

function reportAdminError(logger: AdminErrorLogger, stage: AdminErrorStage, error: unknown) {
  try {
    // Never log error objects, messages, request headers, or values from the database.
    logger(stage, safeErrorCode(error));
  } catch {
    // Logging must not change the route response or transaction outcome.
  }
}

function logAdminError(stage: AdminErrorStage, code: string) {
  console.error(JSON.stringify({ event: "admin_operation_failed", stage, code }));
}

async function findSessionUser(
  headers: Headers,
  lookup: SessionUserLookup,
  logger: AdminErrorLogger,
) {
  try {
    return { userId: await lookup(headers), unavailable: false };
  } catch (error) {
    reportAdminError(logger, "session_lookup", error);
    return { userId: null, unavailable: true };
  }
}

export async function adminTransaction<T>(
  pool: Pick<Pool, "connect">,
  headers: Headers,
  lookupSessionUser: SessionUserLookup,
  readOnly: boolean,
  work: (client: PoolClient) => Promise<T>,
  logger: AdminErrorLogger = logAdminError,
) {
  const session = await findSessionUser(headers, lookupSessionUser, logger);
  if (session.unavailable) return { status: 503, body: { error: "unavailable" } } as const;
  if (!session.userId) return { status: 401, body: { error: "unauthorized" } } as const;

  let client: PoolClient | undefined;
  let committed = false;
  let stage: AdminErrorStage = "database_connect";
  try {
    client = await pool.connect();
    stage = "transaction_begin";
    await client.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
    stage = "admin_role_lookup";
    const result = await client.query<RoleRow>(
      'SELECT "role" FROM public."user" WHERE "id" = $1',
      [session.userId],
    );
    if (result.rows[0]?.role !== "admin") return { status: 403, body: { error: "forbidden" } } as const;

    stage = "admin_identity";
    await client.query("SELECT set_config('restaurant.admin_id', $1, true)", [session.userId]);
    stage = "dashboard_query";
    const body = await work(client);
    stage = "transaction_commit";
    await client.query("COMMIT");
    committed = true;
    return { status: 200, body } as const;
  } catch (error) {
    reportAdminError(logger, stage, error);
    return { status: 503, body: { error: "unavailable" } } as const;
  } finally {
    if (client) {
      let discard = false;
      if (!committed) {
        try {
          await client.query("ROLLBACK");
        } catch (error) {
          discard = true;
          reportAdminError(logger, "transaction_rollback", error);
        }
      }
      client.release(discard);
    }
  }
}

export function registerAdminRoutes(
  app: FastifyInstance,
  pool: Pool,
  lookupSessionUser: SessionUserLookup,
  setupToken?: string,
  logger: AdminErrorLogger = logAdminError,
) {
  app.get("/api/admin/health", async (request, reply) => {
    const session = await findSessionUser(fromNodeHeaders(request.headers), lookupSessionUser, logger);
    if (session.unavailable) return reply.code(503).send({ error: "unavailable" });
    if (!session.userId) return reply.code(401).send({ error: "unauthorized" });

    try {
      const result = await pool.query<RoleRow>(
        'SELECT "role" FROM public."user" WHERE "id" = $1',
        [session.userId],
      );
      if (result.rows[0]?.role !== "admin") {
        return reply.code(403).send({ error: "forbidden" });
      }
      return { status: "ok" };
    } catch (error) {
      reportAdminError(logger, "admin_role_lookup", error);
      return reply.code(503).send({ error: "unavailable" });
    }
  });

  app.post<{ Headers: { "x-initial-admin-token"?: string } }>(
    "/api/admin/setup/first-admin",
    async (request, reply) => {
      if (!setupToken) return reply.code(503).send({ error: "setup_unavailable" });
      if (!hasValidSetupToken(request.headers["x-initial-admin-token"], setupToken)) {
        return reply.code(403).send({ error: "forbidden" });
      }

      const session = await findSessionUser(fromNodeHeaders(request.headers), lookupSessionUser, logger);
      if (session.unavailable) return reply.code(503).send({ error: "unavailable" });
      if (!session.userId) return reply.code(401).send({ error: "unauthorized" });

      let client;
      let discardClient = false;
      let stage: AdminErrorStage = "database_connect";
      try {
        client = await pool.connect();
        stage = "transaction_begin";
        await client.query("BEGIN");

        stage = "setup_state_lock";
        const state = await client.query<SetupRow>(
          "SELECT completed FROM public.admin_setup_state WHERE id = 1 FOR UPDATE",
        );
        if (state.rows[0]?.completed !== false) {
          stage = "transaction_rollback";
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "setup_already_completed" });
        }

        stage = "existing_admin_check";
        const existingAdmin = await client.query<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM public."user" WHERE "role" = $1',
          ["admin"],
        );
        if (existingAdmin.rows[0]?.count !== "0") {
          stage = "transaction_rollback";
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "setup_already_completed" });
        }

        stage = "account_lock";
        const currentUser = await client.query<UserRow>(
          'SELECT "id" FROM public."user" WHERE "id" = $1 FOR UPDATE',
          [session.userId],
        );
        if (!currentUser.rowCount) {
          stage = "transaction_rollback";
          await client.query("ROLLBACK");
          return reply.code(401).send({ error: "unauthorized" });
        }

        stage = "account_promotion";
        const promoted = await client.query<UserRow>(
          'UPDATE public."user" SET "role" = $1 WHERE "id" = $2 AND "role" = $3 RETURNING "id"',
          ["admin", session.userId, "customer"],
        );
        if (!promoted.rowCount) {
          stage = "transaction_rollback";
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "setup_already_completed" });
        }

        stage = "setup_state_update";
        const completed = await client.query<{ id: number }>(
          "UPDATE public.admin_setup_state SET completed = TRUE WHERE id = 1 AND completed = FALSE RETURNING id",
        );
        if (!completed.rowCount) {
          stage = "transaction_rollback";
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "setup_already_completed" });
        }

        stage = "transaction_commit";
        await client.query("COMMIT");
        return reply.code(201).send({ status: "completed" });
      } catch (error) {
        reportAdminError(logger, stage, error);
        if (stage === "transaction_rollback") {
          discardClient = true;
        } else if (client) {
          try {
            await client.query("ROLLBACK");
          } catch (rollbackError) {
            discardClient = true;
            reportAdminError(logger, "transaction_rollback", rollbackError);
          }
        }
        return reply.code(503).send({ error: "setup_unavailable" });
      } finally {
        client?.release(discardClient);
      }
    },
  );
}
