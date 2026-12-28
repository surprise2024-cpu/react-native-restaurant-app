import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { Pool } from "pg";

import type { loadConfig } from "./config.mts";
import { registrationDetailsSchema } from "../../src/schemas/auth.schema.ts";

export const authBasePath = "/api/auth";

// Keep this scheme aligned with the Expo app configuration.
const appOrigin = "reactnativerestaurantapp://";

type VerificationEmailSender = (message: { to: string; url: string }) => Promise<void>;

export function createAuth(
  pool: Pool,
  config: ReturnType<typeof loadConfig>,
  sendVerificationEmail?: VerificationEmailSender,
) {
  const trustedOrigins = [...config.trustedOrigins, appOrigin];
  if (process.env.NODE_ENV === "development") trustedOrigins.push("exp://**");

  return betterAuth({
    database: pool,
    secret: config.authSecret,
    baseURL: config.authUrl,
    basePath: authBasePath,
    trustedOrigins,
    emailAndPassword: { enabled: true },
    emailVerification: sendVerificationEmail ? {
      async sendVerificationEmail({ user, url }) {
        try {
          await sendVerificationEmail({ to: user.email, url });
        } catch {
          throw new APIError("INTERNAL_SERVER_ERROR", { message: "Verification email delivery failed." });
        }
      },
    } : undefined,
    user: {
      changeEmail: {
        enabled: Boolean(sendVerificationEmail),
        updateEmailWithoutVerification: false,
      },
      additionalFields: {
        role: { type: "string", defaultValue: "customer", input: false, returned: true },
        firstName: { type: "string", required: false, returned: false },
        surname: { type: "string", required: false, returned: false },
        contactNumber: { type: "string", required: false, returned: false },
        deliveryAddress: { type: "string", required: false, returned: false },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // These fields are writable only during registration for now.
        if (ctx.path === "/update-user" && ctx.body &&
            Object.keys(registrationDetailsSchema.shape).some((field) => Object.hasOwn(ctx.body, field))) {
          throw new APIError("BAD_REQUEST", { message: "Profile editing is not available yet." });
        }
        if (ctx.path !== "/sign-up/email") return;
        const details = registrationDetailsSchema.safeParse(ctx.body);
        if (!details.success) {
          throw new APIError("BAD_REQUEST", { message: "Enter valid registration details." });
        }
        Object.assign(ctx.body, details.data, {
          name: `${details.data.firstName} ${details.data.surname}`,
        });
        delete ctx.body.id;
        delete ctx.body.userId;
        delete ctx.body.role;
        delete ctx.body.confirmPassword;
      }),
    },
    plugins: [expo()],
  });
}
