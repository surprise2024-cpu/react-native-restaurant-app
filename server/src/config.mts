import { URL } from "node:url";
import { isIP } from "node:net";

export class ConfigurationError extends Error {}

function required(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name];
  if (!value?.trim()) throw new ConfigurationError(`${name} is required.`);
  return value;
}

function parseUrl(value: string, message: string) {
  try {
    return new URL(value);
  } catch {
    throw new ConfigurationError(message);
  }
}

function webUrl(value: string, message: string) {
  const url = parseUrl(value, message);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new ConfigurationError(message);
  }
  return url;
}

function loadServerAddress(env: NodeJS.ProcessEnv) {
  const isDevelopment = env.NODE_ENV === "development";
  const configuredHost = env.HOST?.trim();
  const configuredPort = env.PORT?.trim();

  if (!isDevelopment && !configuredHost) {
    throw new ConfigurationError("HOST is required outside development.");
  }
  if (!isDevelopment && !configuredPort) {
    throw new ConfigurationError("PORT is required outside development.");
  }

  const host = configuredHost || "0.0.0.0";
  const validHostname = host.length <= 253 && host.split(".").every((label) =>
    /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label),
  );
  if (!isIP(host) && !validHostname) {
    throw new ConfigurationError("HOST must be a valid network hostname or IP address.");
  }
  const isWildcardHost = host === "0.0.0.0" || (
    isIP(host) === 6 && host.split(":").every((part) => part === "" || /^0{1,4}$/.test(part))
  );
  if (!isDevelopment && isWildcardHost) {
    throw new ConfigurationError("HOST must be a specific interface address outside development.");
  }

  if (configuredPort && !/^\d+$/.test(configuredPort)) {
    throw new ConfigurationError("PORT must contain digits only.");
  }
  const port = configuredPort ? Number(configuredPort) : 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigurationError("PORT must be an integer between 1 and 65535.");
  }

  return { host, port };
}

export function loadSmtpConfig(env: NodeJS.ProcessEnv) {
  const names = ["MAILTRAP_HOST", "MAILTRAP_PORT", "MAILTRAP_USER", "MAILTRAP_PASS", "EMAIL_FROM"];
  if (names.every((name) => env[name] === undefined)) return undefined;

  const host = env.MAILTRAP_HOST?.trim();
  const portText = env.MAILTRAP_PORT?.trim();
  const port = Number(portText);
  const user = env.MAILTRAP_USER?.trim();
  const pass = env.MAILTRAP_PASS;
  const from = env.EMAIL_FROM?.trim();
  if (!host || !portText || !/^\d+$/.test(portText) || !user || !pass?.trim() ||
      !from || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) {
    throw new ConfigurationError("SMTP requires a host, numeric port, username, password, and valid sender email.");
  }
  const gmail = host === "smtp.gmail.com" && port === 465;
  const sandbox = host === "sandbox.smtp.mailtrap.io" && [25, 465, 587, 2525].includes(port);
  if (!gmail && !sandbox) {
    throw new ConfigurationError("SMTP must use a supported Gmail or Mailtrap host and port.");
  }
  return { host, port, user, pass, from };
}

export function loadPaystackConfig(env: NodeJS.ProcessEnv) {
  const secretKey = env.PAYSTACK_TEST_SECRET_KEY;
  const callbackUrl = env.PAYSTACK_CALLBACK_URL;
  if (secretKey === undefined && callbackUrl === undefined) return undefined;
  if (!secretKey || !/^sk_test_[a-zA-Z0-9]+$/.test(secretKey)) {
    throw new ConfigurationError("PAYSTACK_TEST_SECRET_KEY must be a Paystack Test Mode secret key.");
  }
  const message = "PAYSTACK_CALLBACK_URL must be an absolute HTTPS URL without credentials, query or fragment.";
  const callback = webUrl(callbackUrl ?? "", message);
  if (callback.protocol !== "https:" || callback.search || callback.hash || callbackUrl?.includes("*")) {
    throw new ConfigurationError(message);
  }
  return { secretKey, callbackUrl: callback.href };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const serverAddress = loadServerAddress(env);
  const databaseUrl = required(env, "DATABASE_URL");
  const expectedHost = required(env, "NEON_AUTH_TEST_HOST").trim().toLowerCase();
  if (!/^ep-[a-z0-9-]+\.(?:c-\d+\.)?eu-central-1\.aws\.neon\.tech$/.test(expectedHost)) {
    throw new ConfigurationError("NEON_AUTH_TEST_HOST must be a Frankfurt Neon compute hostname.");
  }

  const database = parseUrl(databaseUrl, "DATABASE_URL must be a valid PostgreSQL URL.");
  if (!["postgres:", "postgresql:"].includes(database.protocol) ||
      !database.username || !database.password || database.pathname.length < 2 ||
      database.hash) {
    throw new ConfigurationError("DATABASE_URL must specify a PostgreSQL database and credentials.");
  }
  if (database.host !== expectedHost) {
    throw new ConfigurationError("DATABASE_URL hostname must match NEON_AUTH_TEST_HOST.");
  }
  if (database.searchParams.getAll("sslmode").length !== 1 ||
      database.searchParams.get("sslmode") !== "require") {
    throw new ConfigurationError("DATABASE_URL must include exactly one sslmode=require.");
  }
  if (database.searchParams.getAll("channel_binding").length !== 1 ||
      database.searchParams.get("channel_binding") !== "require") {
    throw new ConfigurationError("DATABASE_URL must include exactly one channel_binding=require.");
  }
  for (const key of database.searchParams.keys()) {
    if (key !== "sslmode" && key !== "channel_binding") {
      throw new ConfigurationError("DATABASE_URL contains an unsupported connection option.");
    }
  }

  const authSecret = required(env, "BETTER_AUTH_SECRET");
  if (authSecret.length < 32 || /\s/.test(authSecret) || new Set(authSecret).size < 16) {
    throw new ConfigurationError("BETTER_AUTH_SECRET must be a strong random secret of at least 32 characters.");
  }

  const authUrl = required(env, "BETTER_AUTH_URL");
  const baseUrl = webUrl(authUrl, "BETTER_AUTH_URL must be an absolute HTTP or HTTPS URL.");
  if (baseUrl.search || baseUrl.hash || authUrl.includes("*")) {
    throw new ConfigurationError("BETTER_AUTH_URL must not contain a query, fragment or wildcard.");
  }
  const effectiveAuthPort = Number(baseUrl.port || (baseUrl.protocol === "https:" ? 443 : 80));
  if (env.NODE_ENV !== "production" && effectiveAuthPort !== serverAddress.port) {
    throw new ConfigurationError("BETTER_AUTH_URL must use the configured PORT during development.");
  }

  const trustedOrigins = required(env, "BETTER_AUTH_TRUSTED_ORIGINS").split(",").map((entry) => {
    const value = entry.trim();
    const message = "BETTER_AUTH_TRUSTED_ORIGINS must list explicit HTTP or HTTPS origins.";
    const url = webUrl(value, message);
    if (value.includes("*") || (value !== url.origin && value !== `${url.origin}/`)) {
      throw new ConfigurationError(message);
    }
    return url.origin;
  });

  const initialAdminSetupToken = env.INITIAL_ADMIN_SETUP_TOKEN?.trim();
  if (env.NODE_ENV === "development" && !trustedOrigins.includes("http://localhost:8081")) {
    trustedOrigins.push("http://localhost:8081");
  }
  if (initialAdminSetupToken && (
    initialAdminSetupToken.length < 32 ||
    /\s/.test(initialAdminSetupToken) ||
    new Set(initialAdminSetupToken).size < 16
  )) {
    throw new ConfigurationError(
      "INITIAL_ADMIN_SETUP_TOKEN must be a strong random secret of at least 32 characters.",
    );
  }

  const smtp = loadSmtpConfig(env);
  const paystack = loadPaystackConfig(env);
  return {
    ...(smtp ? { smtp } : {}),
    ...(paystack ? { paystack } : {}),
    databaseUrl,
    authSecret,
    authUrl: baseUrl.href,
    trustedOrigins,
    initialAdminSetupToken,
    ...serverAddress,
  };
}
