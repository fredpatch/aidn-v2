import { and, eq, inArray, ne } from "drizzle-orm";
import { db, type DbExecutor } from "../../shared/db/index.js";
import { systemParameters } from "../../shared/db/schema.js";
import {
  normalizeParameterValue,
  parsePublicHolidays,
  PUBLIC_HOLIDAYS_PARAMETER_KEY,
  usableInspectionUrl,
  validateParameterValue,
  type PublicHolidays,
} from "@aidn/shared";
import { logAudit } from "../auth/auth.service.js";

export const INSPECTION_EXTERNALIZATION_KEY = 'inspection_externalization_enabled';

export interface ParameterView {
  id: number;
  key: string;
  value: string;
  type: "integer" | "boolean" | "text";
  module: string;
  description: string | null;
}

function toParameterView(row: typeof systemParameters.$inferSelect): ParameterView {
  return {
    id: row.id,
    key: row.key,
    value: row.value,
    type: row.type,
    module: row.module,
    description: row.description,
  };
}

export async function listParameters(module?: string): Promise<ParameterView[]> {
  const rows = module
    ? await db.select().from(systemParameters).where(and(eq(systemParameters.module, module), ne(systemParameters.key, INSPECTION_EXTERNALIZATION_KEY)))
    : await db.select().from(systemParameters).where(ne(systemParameters.key, INSPECTION_EXTERNALIZATION_KEY));
  return rows.map(toParameterView);
}

/** Used internally by other services (alerts, lockout policy, OTP expiry)
 *  to read a configured threshold, falling back to a hardcoded default if
 *  the row is missing rather than throwing - config should never be a hard
 *  dependency for the app to function. */
export async function getIntegerValue(key: string, fallback: number): Promise<number> {
  const [param] = await db.select().from(systemParameters).where(eq(systemParameters.key, key));
  if (!param) return fallback;
  const n = parseInt(param.value, 10);
  return isNaN(n) ? fallback : n;
}

export async function getBooleanValue(key: string, fallback: boolean, executor: DbExecutor = db): Promise<boolean> {
  const [param] = await executor.select().from(systemParameters).where(eq(systemParameters.key, key));
  if (!param) return fallback;
  return param.value === "true";
}

export async function getTextValue(key: string, fallback: string): Promise<string> {
  const [param] = await db.select().from(systemParameters).where(eq(systemParameters.key, key));
  return param ? param.value : fallback;
}

/** M6-EXT-07A - the configured inspection application address, or null when
 *  empty, a placeholder or invalid (even after a direct database edit).
 *  Read only: the API never requests or redirects to this address. */
export async function getInspectionApplicationUrl(key: string): Promise<string | null> {
  return usableInspectionUrl(await getTextValue(key, ''));
}

/** DN's public holidays for working-day counts (Circuit DG). Read leniently:
 *  invalid entries (only possible through a direct database edit, since
 *  updates are validated) are ignored rather than breaking the caller. */
export async function getPublicHolidays(): Promise<PublicHolidays> {
  return parsePublicHolidays(await getTextValue(PUBLIC_HOLIDAYS_PARAMETER_KEY, "")).holidays;
}

export async function updateParameter(
  key: string,
  rawValue: string,
  updatedByUserId: number
): Promise<ParameterView> {
  // Reserved until the external lifecycle is complete; hidden from configuration.
  if (key === INSPECTION_EXTERNALIZATION_KEY) throw new Error('PARAMETER_NOT_FOUND');
  const [existing] = await db
    .select()
    .from(systemParameters)
    .where(eq(systemParameters.key, key));
  if (!existing) throw new Error("PARAMETER_NOT_FOUND");

  // Same rules as the admin Configuration tab (shared), stored in canonical form.
  if (validateParameterValue(existing.type, rawValue, key) !== null) {
    throw new Error("INVALID_PARAMETER_VALUE");
  }
  const value = normalizeParameterValue(existing.type, rawValue, key);

  const [updated] = await db
    .update(systemParameters)
    .set({ value, updatedBy: updatedByUserId, updatedAt: new Date() })
    .where(eq(systemParameters.key, key))
    .returning();

  await logAudit({
    userId: updatedByUserId,
    action: "PARAMETER_UPDATED",
    module: "M13",
    entityId: updated.id,
    details: { key, oldValue: existing.value, newValue: value },
  });

  return toParameterView(updated);
}

/** SESSION1-COCKPIT-1 - several integer parameters in ONE query; missing or
 *  non-numeric values fall back, same rule as getIntegerValue. */
export async function getIntegerValues<K extends string>(fallbacks: Record<K, number>): Promise<Record<K, number>> {
  const keys = Object.keys(fallbacks) as K[];
  const rows =
    keys.length === 0
      ? []
      : await db
          .select({ key: systemParameters.key, value: systemParameters.value })
          .from(systemParameters)
          .where(inArray(systemParameters.key, keys));
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const raw = byKey.get(key);
    const n = raw === undefined ? NaN : parseInt(raw, 10);
    out[key] = Number.isNaN(n) ? fallbacks[key] : n;
  }
  return out;
}
