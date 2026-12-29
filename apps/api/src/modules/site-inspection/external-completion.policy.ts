import { z } from 'zod';
import { ANALYTICS_BUSINESS_TIME_ZONE } from '@aidn/shared';

const optionalText = (max: number) => z.string().trim().max(max).optional().transform(value => value || null);
const confirmation = z.object({
  externalReference: optionalText(100),
  externalCompletedOn: z.string().optional().transform(value => value ?? null),
  confirmationNote: optionalText(4000),
}).strict();
const revocation = z.object({
  reason: z.string().trim().min(1).max(2000),
  expectedConfirmationId: z.number().int().positive().safe(),
}).strict();

export function parseConfirmation(input: unknown) {
  const result = confirmation.safeParse(input);
  if (!result.success) throw new Error('EXTERNAL_COMPLETION_INPUT_INVALID');
  return result.data;
}

export function parseRevocation(input: unknown) {
  const result = revocation.safeParse(input);
  if (!result.success) throw new Error('EXTERNAL_COMPLETION_INPUT_INVALID');
  return result.data;
}

const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: ANALYTICS_BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
function calendarDate(date: Date): string {
  const parts = calendar.formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}

export function assertCompletionDate(value: string | null, openedAt: Date, confirmedAt: Date): void {
  if (value === null) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('EXTERNAL_COMPLETION_DATE_INVALID');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value || value < calendarDate(openedAt) || value > calendarDate(confirmedAt)) {
    throw new Error('EXTERNAL_COMPLETION_DATE_INVALID');
  }
}
