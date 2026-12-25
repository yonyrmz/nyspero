import { PASSWORD_MIN_LENGTH } from "@nyspero/core";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
import type { Config } from "./config.ts";
import type { Db } from "./db/client.ts";
import { accounts, sessions, users, verifications } from "./db/schema.ts";
import { CLIENT_IP_HEADER } from "./lib/client-ip.ts";
import { passwordResetSender, RESET_LINK_MINUTES } from "./lib/password-reset.ts";
import { createTrustedOrigins } from "./lib/trusted-origins.ts";

/**
 * Accounts are created only by Nyspero itself (first-run setup and invitations),
 * so the public sign-up endpoint is blocked in app.ts.
 */
export function createAuth({ db, config }: { db: Db; config: Config }) {
  const trusted = createTrustedOrigins({ db, config });
  const auth = betterAuth({
    appName: "Nyspero",
    // Each tenant resolves its own baseURL from the incoming Host; static APP_URL is the fallback.
    baseURL: {
      allowedHosts: trusted.allowedHosts(),
      fallback: config.appUrl,
      protocol: "auto",
    },
    secret: config.secret,
    trustedOrigins: trusted.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      usePlural: true,
      schema: { users, sessions, accounts, verifications },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: 128,
      // "Forgot your password?": a link by email, good once for an hour (lib/password-reset.ts).
      sendResetPassword: passwordResetSender({ db, config }),
      resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
      revokeSessionsOnPasswordReset: true,
    },
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "member", input: false },
      },
    },
    advanced: {
      // Set by app.ts from the socket (or the trusted proxy), never by the client.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      trustedProxyHeaders: config.trustProxy,
    },
    telemetry: { enabled: false },
    // The phone apps keep the session's token and send it as "Authorization: Bearer"; it's
    // the same session a browser keeps in a cookie, and signing out ends it the same way.
    plugins: [bearer()],
  });
  return Object.assign(auth, {
    isTrustedOrigin: trusted.isTrustedOrigin,
    invalidateTrustedOrigins: trusted.invalidate,
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type SessionUser = Auth["$Infer"]["Session"]["user"];
