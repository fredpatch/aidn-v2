/** M13 - validation of system parameter values, shared by the admin
 *  Configuration tab and the API (PATCH /system-parameters/:key) so both
 *  apply exactly the same rules. */
import { parsePublicHolidays } from './workingDays.js';

export type SystemParameterType = 'integer' | 'boolean' | 'text';

export const PUBLIC_HOLIDAYS_PARAMETER_KEY = 'public_holidays';
/** Sanity cap (about 10 years of days) against typing mistakes. */
export const PARAMETER_INTEGER_MAX = 3650;
export const PARAMETER_TEXT_MAX_LENGTH = 500;

/** M6-EXT-07A - addresses of the dedicated inspection application: one for
 *  ANAC staff (Admin), one for applicants (Portal). Empty is the expected
 *  state until the addresses are communicated. */
export const INSPECTION_ADMIN_URL_KEY = 'inspection_admin_url';
export const INSPECTION_PORTAL_URL_KEY = 'inspection_portal_url';
const INSPECTION_URL_KEYS: readonly string[] = [INSPECTION_ADMIN_URL_KEY, INSPECTION_PORTAL_URL_KEY];

export function isInspectionUrlKey(key: string | undefined): boolean {
  return key !== undefined && INSPECTION_URL_KEYS.includes(key);
}

/** French error message, or null when empty or a usable address: absolute
 *  https only, no credentials, no whitespace, never the reserved `.invalid`
 *  domain (RFC 2606) used for non-production placeholders. */
export function inspectionUrlError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > PARAMETER_TEXT_MAX_LENGTH) return `${PARAMETER_TEXT_MAX_LENGTH} caractères maximum.`;
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return 'L’adresse ne doit pas contenir d’espace.';
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return 'Saisissez une adresse complète commençant par https://.';
  }
  if (url.protocol !== 'https:') return 'L’adresse doit commencer par https://.';
  if (url.username || url.password) return 'L’adresse ne doit pas contenir d’identifiant ni de mot de passe.';
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return 'Saisissez une adresse complète commençant par https://.';
  if (host === 'invalid' || host.endsWith('.invalid')) return 'Adresse réservée aux exemples : saisissez l’adresse réelle ou laissez vide.';
  return null;
}

/** The address a page may link to, or null: absent, placeholder or invalid
 *  values (including a direct database edit) never become a link. */
export function usableInspectionUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim() || inspectionUrlError(value) !== null) return null;
  return new URL(value.trim()).href;
}

/** French error message, or null when the value is valid. */
export function validateParameterValue(type: SystemParameterType, value: string, key?: string): string | null {
  const trimmed = value.trim();

  if (isInspectionUrlKey(key)) return inspectionUrlError(value);

  if (key === PUBLIC_HOLIDAYS_PARAMETER_KEY) {
    const { invalid } = parsePublicHolidays(trimmed);
    if (invalid.length > 0) {
      return `Date(s) invalide(s) : ${invalid.join(', ')}. Format attendu : AAAA-MM-JJ (date précise) ou MM-JJ (chaque année).`;
    }
    return trimmed.length <= PARAMETER_TEXT_MAX_LENGTH
      ? null
      : `${PARAMETER_TEXT_MAX_LENGTH} caractères maximum.`;
  }

  if (type === 'integer') {
    return /^\d+$/.test(trimmed) && Number(trimmed) >= 1 && Number(trimmed) <= PARAMETER_INTEGER_MAX
      ? null
      : `Saisissez un nombre entier entre 1 et ${PARAMETER_INTEGER_MAX}.`;
  }
  if (type === 'boolean') {
    return value === 'true' || value === 'false' ? null : 'Valeur invalide.';
  }
  if (!trimmed) return 'Ce champ ne peut pas être vide.';
  return trimmed.length <= PARAMETER_TEXT_MAX_LENGTH ? null : `${PARAMETER_TEXT_MAX_LENGTH} caractères maximum.`;
}

/** Canonical stored form of a valid value: integers without spaces or
 *  leading zeros, text trimmed, public holidays deduplicated and
 *  comma-separated in entry order. */
export function normalizeParameterValue(type: SystemParameterType, value: string, key?: string): string {
  if (key === PUBLIC_HOLIDAYS_PARAMETER_KEY) return parsePublicHolidays(value).entries.join(', ');
  if (type === 'integer') return String(Number(value.trim()));
  if (type === 'boolean') return value;
  return value.trim();
}
