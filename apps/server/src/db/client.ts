import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg, { type PoolClient } from "pg";
import * as schema from "./schema.ts";

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../drizzle", import.meta.url));

/**
 * Contexto de tenant por petición: las políticas RLS leen current_setting('app.business_id').
 * Cada conexión prestada por el pool recibe el valor activo y se resetea al devolverla,
 * así el rol de producción nyspero_app (NOBYPASSRLS) puede operar sin exponer otros tenants.
 */
const tenantContext = new AsyncLocalStorage<string>();

export function runWithTenant<T>(businessId: string | null, fn: () => Promise<T>): Promise<T> {
  return tenantContext.run(businessId ?? "", fn);
}

const SET_TENANT = "select set_config('app.business_id', $1, false)";

/**
 * Every path into pg (pool.query, pool.connect, db.transaction via drizzle's connect,
 * db.execute and prepared queries) ends up on a PoolClient handed out by pool.connect,
 * where app.business_id is set on that exact connection. On release the setting is
 * cleared, so an idle connection never carries a tenant into the next checkout.
 */
function tenantAwarePool(connectionString: string, max = 10) {
  const pool = new pg.Pool({ connectionString, max });
  const rawConnect = pool.connect.bind(pool);
  const setTenant = (client: PoolClient, businessId: string) =>
    client.query(SET_TENANT, [businessId]);

  const wrapRelease = (client: PoolClient): PoolClient => {
    const rawRelease = client.release.bind(client);
    let released = false;
    client.release = ((err?: Error | boolean) => {
      if (released) return rawRelease(err);
      released = true;
      // Passing an error makes pg discard the connection instead of reusing it.
      if (err) return rawRelease(err);
      // Queries on one pg client are serialized, so the next checkout's setTenant
      // is queued behind this reset even if the pool lends the client immediately.
      void setTenant(client, "").catch(() => {
        // A broken connection is discarded by pg on its next use.
      });
      return rawRelease();
    }) as PoolClient["release"];
    return client;
  };

  const releaseOnError = (client: PoolClient, error: unknown) => {
    client.release(error instanceof Error ? error : undefined);
  };

  const acquire = async (): Promise<PoolClient> => {
    const client = wrapRelease(await rawConnect());
    try {
      await setTenant(client, tenantContext.getStore() ?? "");
      return client;
    } catch (error) {
      releaseOnError(client, error);
      throw error;
    }
  };

  // pg.Pool.connect has both promise and callback (err, client, done) overloads.
  pool.connect = ((
    callback?: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: Error | boolean) => void,
    ) => void,
  ) => {
    const pending = acquire();
    if (!callback) return pending;
    pending.then(
      (client) => callback(undefined, client, (release) => client.release(release)),
      (error: unknown) =>
        callback(error instanceof Error ? error : new Error(String(error)), undefined, () => {}),
    );
    return;
  }) as typeof pool.connect;

  // Forward both promise and callback overloads to the checked-out client, never to
  // pool.query (no recursion), and release with the error on failure.
  pool.query = ((...args: unknown[]) => {
    const callback = args.at(-1);
    if (typeof callback === "function") {
      acquire().then(
        (client) => {
          const done = (error?: unknown, result?: unknown) => {
            if (error) releaseOnError(client, error);
            else client.release();
            (callback as (err?: unknown, res?: unknown) => void)(error, result);
          };
          try {
            (client.query as (...a: unknown[]) => unknown)(...args.slice(0, -1), done);
          } catch (error) {
            done(error);
          }
        },
        (error: unknown) => callback(error),
      );
      return;
    }
    return acquire().then(async (client) => {
      let released = false;
      try {
        return await (client.query as (...a: unknown[]) => Promise<unknown>)(...args);
      } catch (error) {
        released = true;
        releaseOnError(client, error);
        throw error;
      } finally {
        if (!released) client.release();
      }
    });
  }) as typeof pool.query;
  return pool;
}

/**
 * Owner-backed connection used only for the bootstrap hostname -> business_id lookup,
 * which must happen before any tenant context exists (domains has FORCE RLS).
 * allowExitOnIdle keeps this small pool from holding the process open on shutdown.
 */
export function openOwnerDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 1, allowExitOnIdle: true });
  return drizzle({ client: pool, schema });
}

/** Works the same on a real PostgreSQL server and on embedded PGlite. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type Database = { db: Db; close: () => Promise<void> };

/**
 * Connects to PostgreSQL (waiting for it to start) and applies pending migrations.
 * With RLS enabled, migrations must run as the owner (DATABASE_MIGRATE_URL / nyspero_admin),
 * never as the runtime role (DATABASE_URL / nyspero_app).
 */
export async function connectPostgres(url: string, migrateUrl?: string | null): Promise<Database> {
  if (migrateUrl && migrateUrl !== url) {
    const ownerPool = new pg.Pool({ connectionString: migrateUrl, max: 2 });
    try {
      await waitUntilReachable(ownerPool);
      await migrate(drizzle({ client: ownerPool, schema }), {
        migrationsFolder: MIGRATIONS_FOLDER,
      });
    } finally {
      await ownerPool.end();
    }
  }
  const pool = tenantAwarePool(url);
  await waitUntilReachable(pool);
  const db = drizzle({ client: pool, schema });
  if (!migrateUrl || migrateUrl === url) {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  }
  return { db, close: () => pool.end() };
}

/**
 * PostgreSQL compiled to WebAssembly, running inside Node: development and tests work
 * without a database server. `dataDir` undefined keeps everything in memory.
 * PGlite is a dev dependency, so production always needs DATABASE_URL.
 */
export async function openEmbeddedPostgres(dataDir?: string): Promise<Database> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pglite = await import("drizzle-orm/pglite");
  const { migrate: migrateEmbedded } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(dataDir);
  const db = pglite.drizzle({ client, schema });
  await migrateEmbedded(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { db, close: () => client.close() };
}

async function waitUntilReachable(pool: pg.Pool) {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query("select 1");
      return;
    } catch (error) {
      if (attempt >= 30) throw error;
      if (attempt === 1) console.log("Waiting for PostgreSQL…");
      await sleep(1000);
    }
  }
}
