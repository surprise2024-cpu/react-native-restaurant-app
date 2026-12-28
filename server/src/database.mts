import { Pool } from "pg";

export function createPool(databaseUrl: string) {
  const url = new URL(databaseUrl);

  // Use explicit fields so URL query options cannot override TLS settings.
  const pool = new Pool({
    host: url.hostname,
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true },
    enableChannelBinding: url.searchParams.get("channel_binding") === "require",
    connectionTimeoutMillis: 30000,
    idleTimeoutMillis: 30000,
    max: 5,
  });
  pool.on("error", () => console.error("Restaurant App database pool error."));
  return pool;
}
