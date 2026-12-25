import type { Db } from "../db/client.ts";
import { superadminAudit } from "../db/schema.ts";

/** Registra una acción de la consola superadmin para la auditoría. */
export async function writeSuperadminAudit(
  db: Db,
  actorId: string,
  accion: string,
  targetBusinessId?: string | null,
  metadata: Record<string, unknown> = {},
) {
  await db.insert(superadminAudit).values({
    actorId,
    accion,
    targetBusinessId: targetBusinessId ?? null,
    metadata,
  });
}
