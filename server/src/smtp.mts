import { createRequire } from "node:module";
import type { loadSmtpConfig } from "./config.mts";

type SmtpConfig = NonNullable<ReturnType<typeof loadSmtpConfig>>;
type Message = { from: string; to: string; subject: string; text: string };

function smtpOptions(config: SmtpConfig) {
  return {
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    tls: { rejectUnauthorized: true },
    logger: false,
    debug: false,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  };
}

// Type the small part of Nodemailer's CommonJS API this sender uses.
type CreateTransport = (options: ReturnType<typeof smtpOptions>) => {
  sendMail(message: Message): Promise<{ accepted: unknown[] }>;
};
const require = createRequire(import.meta.url);
const { createTransport } = require("nodemailer") as { createTransport: CreateTransport };

export function createSmtpSender(
  config: SmtpConfig | undefined,
  makeTransport: CreateTransport = createTransport,
) {
  if (!config) return undefined;
  const transport = makeTransport(smtpOptions(config));

  return async ({ to, url }: { to: string; url: string }) => {
    try {
      const result = await transport.sendMail({
        from: config.from,
        to,
        subject: "Verify your Restaurant App email address",
        text: `Open this link to verify your email address:\n\n${url}`,
      });
      if (result.accepted.length !== 1) throw new Error();
    } catch {
      throw new Error("Verification email delivery failed.");
    }
  };
}
