import { neon } from "@neondatabase/serverless";
import { fromNodeHeaders } from "better-auth/node";
import Fastify from "fastify";

import { authBasePath, createAuth } from "./auth.mts";
import { registerAdminRoutes } from "./admin.mts";
import { registerAdminRestaurantRoutes } from "./admin-restaurant.mts";
import { registerAdminMenuRoutes } from "./admin-menu.mts";
import { registerAdminOrderRoutes } from "./admin-orders.mts";
import { registerAdminAnalyticsRoutes } from "./admin-analytics.mts";
import { ConfigurationError, loadConfig } from "./config.mts";
import { createPool } from "./database.mts";
import { createSmtpSender } from "./smtp.mts";
import { registerProfileRoutes } from "./profile.mts";
import { registerMenuRoutes } from "./menu.mts";
import { registerOrderRoutes } from "./orders.mts";
import { registerPaymentRoutes } from "./payments.mts";
import { createPaystackClient } from "./paystack.mts";

export function createServer(
  makePool = createPool,
  config = loadConfig(),
  onRouteRegistration?: () => void,
) {
  if (config.paystack && (!URL.canParse(config.databaseUrl) || new URL(config.databaseUrl).username !== "restaurant_app_runtime")) {
    throw new ConfigurationError("Paystack requires the Restaurant App runtime database role.");
  }
  const app = Fastify();
  app.addHook("onSend", async (request, reply, payload) => {
    const vary = reply.getHeader("vary");
    reply.header("Vary", vary ? `${vary}, Origin` : "Origin");
    const origin = request.headers.origin;
    if (origin && config.trustedOrigins.includes(origin)) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Access-Control-Allow-Credentials", "true");
    }
    return payload;
  });
  const pool = makePool(config.databaseUrl);
  app.addHook("onClose", async () => {
    await pool.end();
  });

  const auth = createAuth(pool, config, createSmtpSender(config.smtp));
  const authOrigin = new URL(config.authUrl).origin;
  async function findSessionUserId(headers: Headers) {
    const session = await auth.api.getSession({
      headers,
      query: { disableCookieCache: true },
    });
    return session?.user.id ?? null;
  }
  onRouteRegistration?.();
  app.options("/*", (request, reply) => {
    const origin = request.headers.origin;
    if (!origin || !config.trustedOrigins.includes(origin)) return reply.code(403).send();
    const methods = request.url.split("?")[0] === "/api/admin/restaurant"
      ? "GET, PUT, OPTIONS"
      : "GET, POST, PATCH, OPTIONS";
    return reply
      .header("Access-Control-Allow-Methods", methods)
      .header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With")
      .code(204).send();
  });
  registerAdminRoutes(
    app,
    pool,
    findSessionUserId,
    config.initialAdminSetupToken,
  );
  registerAdminRestaurantRoutes(app, pool, findSessionUserId);
  registerAdminMenuRoutes(app, pool, findSessionUserId);
  registerAdminOrderRoutes(app, pool, findSessionUserId);
  registerAdminAnalyticsRoutes(app, pool, findSessionUserId);
  registerProfileRoutes(app, pool, findSessionUserId);
  registerMenuRoutes(app, pool);
  registerOrderRoutes(app, pool, findSessionUserId);
  registerPaymentRoutes(
    app, pool, findSessionUserId,
    config.paystack ? createPaystackClient(config.paystack) : undefined,
    [...config.trustedOrigins, authOrigin, "reactnativerestaurantapp://"],
  );

  app.route({
    method: ["GET", "POST"],
    url: `${authBasePath}/*`,
    errorHandler(_error, _request, reply) {
      return reply.code(500).send({ status: "unavailable" });
    },
    async handler(request, reply) {
      const authRequest = new Request(`${authOrigin}${request.url}`, {
        method: request.method,
        headers: fromNodeHeaders(request.headers),
        body: request.method === "POST" && request.body !== undefined
          ? JSON.stringify(request.body)
          : undefined,
      });

      const response = await auth.handler(authRequest);
      reply.code(response.status);
      for (const [name, value] of response.headers) {
        if (name !== "set-cookie") reply.header(name, value);
      }

      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header("set-cookie", cookies);

      return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : null);
    },
  });

  app.get("/health", async (_request, reply) => {
    try {
      const sql = neon(config.databaseUrl, {
        fetchOptions: { signal: AbortSignal.timeout(5000) },
      });
      await sql`SELECT 1`;
      return { status: "ok" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  return app;
}

const startupErrorCodes = new Set(["EADDRINUSE", "EADDRNOTAVAIL", "ECONNREFUSED", "EACCES", "EPERM"]);

async function startServer() {
  let app: ReturnType<typeof createServer> | undefined;
  let stage = "configuration";
  try {
    const config = loadConfig();
    stage = "server_creation";
    app = createServer(createPool, config, () => { stage = "route_registration"; });
    const server = app;
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      try {
        await server.close();
      } catch {
        console.error("Restaurant App API failed to shut down cleanly.");
        process.exitCode = 1;
      }
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    await server.ready();
    stage = "listening";
    await server.listen({ host: config.host, port: config.port });
    console.log(`Restaurant App API listening on ${config.host}:${config.port}`);
  } catch (error) {
    if (app) await app.close().catch(() => undefined);
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code : undefined;
    const safeCode = code && startupErrorCodes.has(code)
      ? code : error instanceof ConfigurationError ? "INVALID_CONFIGURATION" : "UNKNOWN";
    console.error(`Restaurant App API failed to start. stage=${stage} code=${safeCode}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) await startServer();
