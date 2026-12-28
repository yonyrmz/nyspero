import {
  AUTOMATION_EVENTS,
  emailConnectionSchema,
  emailTemplate,
  emailTestSchema,
  normalizePhone,
  renderEmailText,
  renderTemplate,
  smsConnectionSchema,
  smsTemplate,
  smsTestSchema,
  smsText,
  whatsappConnectionSchema,
  whatsappTestSchema,
  whatsappVariables,
} from "@nyspero/core";
import { eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import {
  type Business,
  businesses,
  type EmailConnection,
  emailConnections,
  type SmsConnection,
  smsConnections,
  type WhatsappConnection,
  whatsappConnections,
} from "../db/schema.ts";
import { sampleValues } from "../lib/automations.ts";
import { businessCountry } from "../lib/holidays.ts";
import {
  type AppEnv,
  apiError,
  type BusinessEnv,
  type Deps,
  parseBody,
  requireOwner,
} from "../lib/http.ts";
import { businessOrigin } from "../lib/origin.ts";
import { encryptSecret } from "../lib/secrets.ts";
import { createToken } from "../lib/tokens.ts";

/** Business scope of a call: explicit business context, query or tenant host. */
const scopeBusinessId = (c: Context): string | null => {
  const vars = c.var as Record<string, unknown>;
  const business = vars.business as Business | undefined;
  const hostBusiness = vars.hostBusiness as Business | undefined;
  return business?.id ?? c.req.query("businessId") ?? hostBusiness?.id ?? null;
};

/** WhatsApp Cloud API connections, one per business (null = legacy install connection). */
function whatsappEndpoints({ db, config, whatsapp }: Deps) {
  const anyBusiness = async () => {
    const [business] = await db.select().from(businesses).limit(1);
    if (!business) throw apiError(409, "no_business");
    return business;
  };

  /** The saved connection as the owner sees it: never the token or the app secret. */
  const presentWhatsapp = (connection: WhatsappConnection | null, requestOrigin: string) =>
    connection && {
      id: connection.id,
      businessId: connection.businessId,
      phoneNumberId: connection.phoneNumberId,
      wabaId: connection.wabaId,
      status: connection.status,
      phoneNumber: connection.phoneNumber,
      displayName: connection.displayName,
      lastError: connection.lastError,
      lastConnectedAt: connection.lastConnectedAt,
      hasAccessToken: Boolean(connection.encryptedAccessToken),
      hasAppSecret: Boolean(connection.encryptedAppSecret),
      webhookUrl: `${requestOrigin}/api/public/whatsapp/${connection.id}/webhook`,
      webhookVerifyToken: connection.webhookVerifyToken,
    };

  const overview = async (requestOrigin: string, businessId: string | null) => ({
    active: (await whatsapp.sender(businessId))?.source ?? null,
    default: await whatsapp.defaultProfile(),
    connection: presentWhatsapp(await whatsapp.findConnection(businessId), requestOrigin),
  });

  const save = async (c: Context, businessId: string | null) => {
    const input = await parseBody(c, whatsappConnectionSchema);
    const current = await whatsapp.findConnection(businessId);
    const values = {
      businessId,
      phoneNumberId: input.phoneNumberId,
      wabaId: input.wabaId || null,
      // Blank keeps what's saved, so the form can be sent again without retyping them.
      ...(input.accessToken
        ? { encryptedAccessToken: encryptSecret(config.secret, input.accessToken) }
        : {}),
      ...(input.appSecret
        ? { encryptedAppSecret: encryptSecret(config.secret, input.appSecret) }
        : {}),
    };
    // Other credentials have to prove themselves before anything goes out on them.
    const changed =
      !current ||
      current.phoneNumberId !== input.phoneNumberId ||
      Boolean(input.accessToken) ||
      Boolean(input.appSecret);
    if (current) {
      await db
        .update(whatsappConnections)
        .set({
          ...values,
          ...(changed ? { status: "disconnected" as const, lastError: null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(whatsappConnections.id, current.id));
    } else {
      await db.insert(whatsappConnections).values({ ...values, webhookVerifyToken: createToken() });
    }
    return c.json(await overview(c.get("requestOrigin"), businessId));
  };

  const connect = async (c: Context, businessId: string | null) => {
    const connection = await whatsapp.findConnection(businessId);
    if (!connection) throw apiError(404, "whatsapp_not_saved");
    const accessToken = whatsapp.readSecret(connection.encryptedAccessToken);
    if (!accessToken || !whatsapp.readSecret(connection.encryptedAppSecret)) {
      throw apiError(409, "whatsapp_credentials_missing");
    }
    const answer = await whatsapp.verifyNumber(accessToken, connection.phoneNumberId);
    await db
      .update(whatsappConnections)
      .set(
        answer.ok
          ? {
              status: "connected",
              phoneNumber: answer.phoneNumber,
              displayName: answer.displayName,
              lastError: null,
              lastConnectedAt: new Date(),
              updatedAt: new Date(),
            }
          : { status: "error", lastError: answer.error, updatedAt: new Date() },
      )
      .where(eq(whatsappConnections.id, connection.id));
    return c.json(await overview(c.get("requestOrigin"), businessId));
  };

  const remove = async (c: Context, businessId: string | null) => {
    await db
      .delete(whatsappConnections)
      .where(
        businessId
          ? eq(whatsappConnections.businessId, businessId)
          : isNull(whatsappConnections.businessId),
      );
    return c.json(await overview(c.get("requestOrigin"), businessId));
  };

  const listTemplates = async (businessId: string | null) => {
    const sender = await whatsapp.sender(businessId);
    if (!sender) return { source: null, templates: [], error: null };
    return { source: sender.source, ...(await whatsapp.templates(sender)) };
  };

  const createTemplates = async (businessId: string | null) => {
    const sender = await whatsapp.sender(businessId);
    if (!sender) throw apiError(409, "whatsapp_not_connected");
    // The environment's account is managed outside the panel.
    if (sender.source !== "own") throw apiError(403, "forbidden");
    const { created, error } = await whatsapp.createTemplates(sender);
    const { templates } = await whatsapp.templates(sender);
    return { created, error, templates };
  };

  const test = async (c: Context, businessId: string | null) => {
    const input = await parseBody(c, whatsappTestSchema);
    const [scoped] = businessId
      ? await db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1)
      : [];
    const business = scoped ?? (await anyBusiness());
    const phone = normalizePhone(input.phone, businessCountry(business) ?? undefined);
    if (!phone) throw apiError(400, "validation_failed", { phone: "invalid_phone" });
    const sender = await whatsapp.sender(businessId);
    if (!sender) throw apiError(409, "whatsapp_not_connected");
    const values = sampleValues(
      business,
      AUTOMATION_EVENTS.before,
      businessOrigin(config, business, c.get("requestOrigin")),
    );
    const result = await whatsapp.send(sender, {
      to: phone,
      template: input.template,
      language: input.language,
      variables: whatsappVariables(input.variables, values),
    });
    return c.json({ ok: result.ok, error: result.error, messageId: result.messageId });
  };

  return { overview, save, connect, remove, listTemplates, createTemplates, test };
}

/**
 * My account → Channels: how the install reaches customers. It belongs to whoever runs the
 * install, and can also work on one business's connection when a business is in context.
 */
export function channelRoutes(deps: Deps) {
  const { db, config, email, sms } = deps;
  const wa = whatsappEndpoints(deps);

  /** A test needs a business's name and data to fill the message with. */
  const anyBusiness = async () => {
    const [business] = await db.select().from(businesses).limit(1);
    if (!business) throw apiError(409, "no_business");
    return business;
  };

  /** The saved account as the owner sees it: never the password. */
  const presentEmail = (connection: EmailConnection | null) =>
    connection && {
      id: connection.id,
      provider: connection.provider,
      host: connection.host,
      port: connection.port,
      username: connection.username,
      fromEmail: connection.fromEmail,
      status: connection.status,
      lastError: connection.lastError,
      lastConnectedAt: connection.lastConnectedAt,
      hasPassword: Boolean(connection.encryptedPassword),
    };

  const emailOverview = async () => {
    const sender = await email.sender();
    return {
      active: sender?.source ?? null,
      default: email.defaultAddress(),
      connection: presentEmail(await email.findConnection()),
    };
  };

  /** The saved account as the owner sees it: never the key's secret. */
  const presentSms = (connection: SmsConnection | null) =>
    connection && {
      id: connection.id,
      accountSid: connection.accountSid,
      apiKeySid: connection.apiKeySid,
      sender: connection.sender,
      status: connection.status,
      lastError: connection.lastError,
      lastConnectedAt: connection.lastConnectedAt,
      hasApiKeySecret: Boolean(connection.encryptedApiKeySecret),
    };

  const smsOverview = async () => {
    const sender = await sms.sender();
    return {
      active: sender?.source ?? null,
      default: sms.defaultNumber(),
      connection: presentSms(await sms.findConnection()),
    };
  };

  return (
    new Hono<AppEnv>()
      .use(async (c, next) => {
        requireOwner(c);
        await next();
      })

      .get("/whatsapp", async (c) =>
        c.json(await wa.overview(c.get("requestOrigin"), scopeBusinessId(c))),
      )

      /** Saves the business's number (or the legacy install's); used once `connect` verifies it. */
      .put("/whatsapp", (c) => wa.save(c, scopeBusinessId(c)))

      /** Checks the saved credentials with WhatsApp; from then on messages use this number. */
      .post("/whatsapp/connect", (c) => wa.connect(c, scopeBusinessId(c)))

      /** Forgets this scope's number: back to the legacy one, or the environment's. */
      .delete("/whatsapp", (c) => wa.remove(c, scopeBusinessId(c)))

      .get("/whatsapp/templates", async (c) => c.json(await wa.listTemplates(scopeBusinessId(c))))

      /** Sends the ready-made templates for approval, on the number connected here. */
      .post("/whatsapp/templates", async (c) =>
        c.json(await wa.createTemplates(scopeBusinessId(c))),
      )

      /** Sends one message now, to see the number working. */
      .post("/whatsapp/test", (c) => wa.test(c, scopeBusinessId(c)))

      .get("/email", async (c) => c.json(await emailOverview()))

      /** Saves the install's account; it's used once `connect` logs in with it. */
      .put("/email", async (c) => {
        const input = await parseBody(c, emailConnectionSchema);
        const current = await email.findConnection();
        const { password, ...settings } = input;
        const values = {
          ...settings,
          // Blank keeps what's saved, so the form can be sent again without retyping it.
          ...(password ? { encryptedPassword: encryptSecret(config.secret, password) } : {}),
        };
        // Other details have to prove themselves before anything goes out with them.
        const changed =
          !current ||
          Boolean(password) ||
          current.host !== input.host ||
          current.port !== input.port ||
          current.username !== input.username ||
          current.fromEmail !== input.fromEmail;
        if (current) {
          await db
            .update(emailConnections)
            .set({
              ...values,
              ...(changed ? { status: "disconnected" as const, lastError: null } : {}),
              updatedAt: new Date(),
            })
            .where(eq(emailConnections.id, current.id));
        } else {
          await db.insert(emailConnections).values(values);
        }
        return c.json(await emailOverview());
      })

      /** Logs in with the saved details; from then on emails use this account. */
      .post("/email/connect", async (c) => {
        const connection = await email.findConnection();
        if (!connection) throw apiError(404, "email_not_saved");
        const password = email.readSecret(connection.encryptedPassword);
        if (!password) throw apiError(409, "email_credentials_missing");
        const answer = await email.verify({
          source: "own",
          host: connection.host,
          port: connection.port,
          username: connection.username,
          password,
          fromEmail: connection.fromEmail,
          footer: null,
        });
        await db
          .update(emailConnections)
          .set(
            answer.ok
              ? {
                  status: "connected",
                  lastError: null,
                  lastConnectedAt: new Date(),
                  updatedAt: new Date(),
                }
              : { status: "error", lastError: answer.error, updatedAt: new Date() },
          )
          .where(eq(emailConnections.id, connection.id));
        return c.json(await emailOverview());
      })

      /** Forgets the install's account: back to the environment's, if there is one. */
      .delete("/email", async (c) => {
        await db.delete(emailConnections);
        return c.json(await emailOverview());
      })

      /** Sends one email now, with example data, to see the account working. */
      .post("/email/test", async (c) => {
        const input = await parseBody(c, emailTestSchema);
        const business = await anyBusiness();
        const sender = await email.sender();
        if (!sender) throw apiError(409, "email_not_connected");
        const ready = emailTemplate(input.template);
        if (!ready) throw apiError(404, "not_found");
        const values = sampleValues(
          business,
          AUTOMATION_EVENTS.before,
          businessOrigin(config, business, c.get("requestOrigin")),
        );
        const result = await email.send(sender, {
          to: input.to,
          fromName: business.name,
          replyTo: business.email,
          subject: renderEmailText(ready.subject[input.language], values),
          body: renderEmailText(ready.body[input.language], values),
        });
        return c.json({ ok: result.ok, error: result.error });
      })

      .get("/sms", async (c) => c.json(await smsOverview()))

      /** Saves the install's Twilio account; it's used once `connect` checks it. */
      .put("/sms", async (c) => {
        const input = await parseBody(c, smsConnectionSchema);
        const current = await sms.findConnection();
        const { apiKeySecret, ...settings } = input;
        const values = {
          ...settings,
          // Blank keeps what's saved, so the form can be sent again without retyping it.
          ...(apiKeySecret
            ? { encryptedApiKeySecret: encryptSecret(config.secret, apiKeySecret) }
            : {}),
        };
        // Other details have to prove themselves before anything goes out with them.
        const changed =
          !current ||
          Boolean(apiKeySecret) ||
          current.accountSid !== input.accountSid ||
          current.apiKeySid !== input.apiKeySid ||
          current.sender !== input.sender;
        if (current) {
          await db
            .update(smsConnections)
            .set({
              ...values,
              ...(changed ? { status: "disconnected" as const, lastError: null } : {}),
              updatedAt: new Date(),
            })
            .where(eq(smsConnections.id, current.id));
        } else {
          await db.insert(smsConnections).values(values);
        }
        return c.json(await smsOverview());
      })

      /** Checks the saved account with Twilio; from then on texts go out on it. */
      .post("/sms/connect", async (c) => {
        const connection = await sms.findConnection();
        if (!connection) throw apiError(404, "sms_not_saved");
        const sender = sms.ownSender(connection);
        if (!sender) throw apiError(409, "sms_credentials_missing");
        const answer = await sms.verify(sender);
        await db
          .update(smsConnections)
          .set(
            answer.ok
              ? {
                  status: "connected",
                  lastError: null,
                  lastConnectedAt: new Date(),
                  updatedAt: new Date(),
                }
              : { status: "error", lastError: answer.error, updatedAt: new Date() },
          )
          .where(eq(smsConnections.id, connection.id));
        return c.json(await smsOverview());
      })

      /** Forgets the install's account: back to the environment's, if there is one. */
      .delete("/sms", async (c) => {
        await db.delete(smsConnections);
        return c.json(await smsOverview());
      })

      /** Sends one ready-made text now, with example data, to see the account working. */
      .post("/sms/test", async (c) => {
        const input = await parseBody(c, smsTestSchema);
        const business = await anyBusiness();
        const phone = normalizePhone(input.phone, businessCountry(business) ?? undefined);
        if (!phone) throw apiError(400, "validation_failed", { phone: "invalid_phone" });
        const sender = await sms.sender();
        if (!sender) throw apiError(409, "sms_not_connected");
        const ready = smsTemplate(input.template);
        if (!ready) throw apiError(404, "not_found");
        const values = sampleValues(
          business,
          AUTOMATION_EVENTS.before,
          businessOrigin(config, business, c.get("requestOrigin")),
        );
        const result = await sms.send(sender, {
          to: phone,
          body: smsText(renderTemplate(ready.body[input.language], values)),
        });
        return c.json({ ok: result.ok, error: result.error, messageId: result.messageId });
      })
  );
}

/** What a business's admins need to manage their own Cloud number and build flows. */
export function businessChannelRoutes(deps: Deps) {
  const { email, sms, whatsapp } = deps;
  const wa = whatsappEndpoints(deps);
  return new Hono<BusinessEnv>()
    .get("/", async (c) => {
      const businessId = c.get("business").id;
      const [whatsappSender, emailSender, smsSender] = await Promise.all([
        whatsapp.sender(businessId),
        email.sender(),
        sms.sender(),
      ]);
      return c.json({
        whatsapp: whatsappSender?.source ?? null,
        email: emailSender?.source ?? null,
        sms: smsSender?.source ?? null,
      });
    })
    .get("/whatsapp", async (c) =>
      c.json(await wa.overview(c.get("requestOrigin"), c.get("business").id)),
    )
    .put("/whatsapp", (c) => wa.save(c, c.get("business").id))
    .post("/whatsapp/connect", (c) => wa.connect(c, c.get("business").id))
    .delete("/whatsapp", (c) => wa.remove(c, c.get("business").id))
    .get("/whatsapp/templates", async (c) => c.json(await wa.listTemplates(c.get("business").id)))
    .post("/whatsapp/templates", async (c) =>
      c.json(await wa.createTemplates(c.get("business").id)),
    )
    .post("/whatsapp/test", (c) => wa.test(c, c.get("business").id))
    .get("/whatsapp-templates", async (c) => c.json(await wa.listTemplates(c.get("business").id)));
}
