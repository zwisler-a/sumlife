/**
 * Read-only share report (ACC-10, T16): a time-limited link (`/share/:token`) shows daily intake,
 * weight and targets of a date range to someone without an account (dietitian, coach).
 */
import { z } from 'zod';
import { localDateSchema } from './schemas';

/** Longest date range a report may cover. */
export const SHARE_MAX_RANGE_DAYS = 366;
/** Validity choices offered in the UI (days). */
export const SHARE_VALIDITY_OPTIONS = [1, 7, 14, 30, 90] as const;

const reportNutrientsSchema = z.object({
  kcal: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number(),
  sugar_g: z.number(),
  salt_g: z.number(),
});
export type ShareReportNutrients = z.infer<typeof reportNutrientsSchema>;

const reportTargetSchema = z.object({
  kcal: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number(),
});

export const shareReportSchema = z.object({
  owner_name: z.string(),
  from_date: localDateSchema,
  to_date: localDateSchema,
  expires_at: z.string(),
  generated_at: z.string(),
  days: z.array(
    z.object({
      date: localDateSchema,
      /** 'all' when training/rest days are off. */
      day_type: z.enum(['all', 'training', 'rest']),
      nutrients: reportNutrientsSchema,
      target: reportTargetSchema.nullable(),
      entries: z.array(
        z.object({
          /** Local time of day "HH:MM" in the link's time zone ('' when unknown). */
          time: z.string(),
          name: z.string(),
          quantity: z.number(),
          unit: z.string(),
          grams: z.number(),
          kcal: z.number(),
        }),
      ),
    }),
  ),
  weights: z.array(
    z.object({
      measured_at: z.number(),
      weight_kg: z.number(),
      body_fat_pct: z.number(),
    }),
  ),
  targets: z.array(
    reportTargetSchema.extend({
      valid_from: localDateSchema,
      day_type: z.enum(['all', 'training', 'rest']),
    }),
  ),
});
export type ShareReport = z.infer<typeof shareReportSchema>;

/** Full response of POST /share-links (the contract's `{ url }` plus the stored link). */
export const shareLinkCreatedSchema = z.object({
  url: z.string(),
  id: z.string(),
  token: z.string(),
  expires_at: z.string(),
  from_date: localDateSchema,
  to_date: localDateSchema,
});
export type ShareLinkCreated = z.infer<typeof shareLinkCreatedSchema>;

/** Client path of a share report. */
export function sharePath(token: string): string {
  return `/share/${encodeURIComponent(token)}`;
}

/** Whether a link is expired at `now` (expires_at as ISO or PocketBase date string). */
export function isShareLinkExpired(expiresAt: string, now: number = Date.now()): boolean {
  const ms = Date.parse(expiresAt.replace(' ', 'T'));
  return Number.isNaN(ms) || ms <= now;
}
