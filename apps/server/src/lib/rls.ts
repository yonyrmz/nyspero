import { sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import type { Queryable } from "./schedules.ts";

/**
 * Ejecuta `fn` dentro de una transacción con `SET LOCAL app.business_id`, el valor que
 * leen las políticas RLS de PostgreSQL (USING / WITH CHECK sobre current_setting).
 *
 * set_config(..., true) tiene exactamente semántica SET LOCAL: el valor vive sólo durante
 * la transacción y se restaura al salir, incluso si fn lanza. El parámetro va ligado, así
 * que un businessId externo nunca puede inyectar SQL.
 */
export async function withBusiness<T>(
  db: Db,
  businessId: string,
  fn: (tx: Queryable) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.business_id', ${businessId}, true)`);
    return fn(tx);
  });
}

/** Log estructurado con businessId para poder seguir un tenant en producción. */
export function logForBusiness(
  level: "info" | "warn" | "error",
  message: string,
  businessId: string | null | undefined,
  fields: Record<string, unknown> = {},
) {
  const line = JSON.stringify({ level, message, businessId: businessId ?? null, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}
