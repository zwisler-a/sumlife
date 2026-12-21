/**
 * Request/response contracts for the custom routes under `/api/sumlife`
 * (docs/architecture.md → "Custom routes"). The web wrapper is apps/web/src/api/sumlife.ts.
 */
import { z } from 'zod';
import {
  activityLevelSchema,
  foodSchema,
  goalSchema,
  localDateSchema,
  nutrientSetSchema,
  servingSchema,
} from './schemas';
import { BODY_LIMITS, PACE_MAX_KG_WEEK, PACE_MIN_KG_WEEK, TARGET_LIMITS } from './targets';

export const API_PREFIX = '/api/sumlife';

/** Paths relative to API_PREFIX. */
export const apiPaths = {
  ping: '/ping',
  foodsSearch: '/foods/search',
  offBarcode: (code: string) => `/off/barcode/${encodeURIComponent(code)}`,
  offSearch: '/off/search',
  aiPhoto: '/ai/photo',
  aiLabel: '/ai/label',
  aiText: '/ai/text',
  aiChat: '/ai/chat',
  invites: '/invites',
  register: '/register',
  export: '/export',
  accountDelete: '/account/delete',
  pushSubscribe: '/push/subscribe',
  shareLinks: '/share-links',
  share: (token: string) => `/share/${encodeURIComponent(token)}`,
  household: '/household',
  householdMember: (id: string) => `/household/members/${encodeURIComponent(id)}`,
  householdMemberResetPassword: (id: string) =>
    `/household/members/${encodeURIComponent(id)}/reset-password`,
  pushConfig: '/push/config',
  pushUnsubscribe: '/push/unsubscribe',
  pushTest: '/push/test',
  pushy: '/push/pushy',
} as const;

// ---------------------------------------------------------------- ping (T01 example route)

export const pingResponseSchema = z.object({
  ok: z.literal(true),
  user: z.string(),
  time: z.string(),
  gemini_mock: z.boolean(),
});
export type PingResponse = z.infer<typeof pingResponseSchema>;

// ---------------------------------------------------------------- foods (T04)

export const foodSearchQuerySchema = z.object({
  q: z.string().min(1),
  limit: z.number().int().positive().max(100).default(20),
});
export type FoodSearchQuery = z.input<typeof foodSearchQuerySchema>;
export const foodListResponseSchema = z.array(foodSchema);
export const offSearchQuerySchema = z.object({ q: z.string().min(1) });
export const barcodeSchema = z.string().regex(/^\d{8,14}$/, 'invalid barcode');

// ---------------------------------------------------------------- AI (T05)

export const confidenceSchema = z.enum(['high', 'medium', 'low']);

export const aiItemSchema = z.object({
  name_de: z.string().min(1),
  grams: z.number().finite().positive(),
  confidence: confidenceSchema,
  nutrients_per_100: nutrientSetSchema,
  matched_food_id: z.string().optional(),
});
export type AiItem = z.infer<typeof aiItemSchema>;

export const aiFoodsResultSchema = z.object({
  items: z.array(aiItemSchema),
  notes: z.string().optional(),
});
export type AiFoodsResult = z.infer<typeof aiFoodsResultSchema>;

export const aiLabelResultSchema = z.object({
  name_de: z.string().optional(),
  brand: z.string().optional(),
  base_unit: z.enum(['g', 'ml']),
  nutrients_per_100: nutrientSetSchema,
  servings: z.array(servingSchema).optional(),
  /** NUT-7: allergen keys (flags.ts) printed on the pack, e.g. bold in the ingredient list. */
  allergens: z.array(z.string()).optional(),
  /** NUT-7: diet claims printed on the pack (vegan, vegetarisch, glutenfrei, laktosefrei, bio). */
  diet_flags: z.array(z.string()).optional(),
});
export type AiLabelResult = z.infer<typeof aiLabelResultSchema>;

export const aiTextRequestSchema = z.object({ text: z.string().trim().min(1).max(2000) });
export type AiTextRequest = z.infer<typeof aiTextRequestSchema>;

// ---------------------------------------------------------------- AI chat (ADR-0076)

export const CHAT_MAX_MESSAGES = 30;
export const CHAT_MAX_MESSAGE_CHARS = 2000;

export const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(CHAT_MAX_MESSAGE_CHARS),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const chatRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1).max(CHAT_MAX_MESSAGES),
  today: localDateSchema,
  tz: z.string(),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

/** Entries the assistant suggests; nothing is saved until the user confirms them. */
export const chatLogProposalSchema = z.object({
  type: z.literal('log'),
  date: localDateSchema,
  time: z.string().regex(/^\d{2}:\d{2}$/),
  items: z.array(aiItemSchema).min(1),
});
const chatTimeSchema = z.string().regex(/^\d{2}:\d{2}$/);
/** A weight measurement the assistant suggests (ADR-0077). */
export const chatWeightProposalSchema = z.object({
  type: z.literal('weight'),
  date: localDateSchema,
  time: chatTimeSchema,
  weight_kg: z.number().positive(),
});
const chatEntryRefSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  time: z.string(),
  grams: z.number().nonnegative(),
  kcal: z.number().nonnegative(),
});
export type ChatEntryRef = z.infer<typeof chatEntryRefSchema>;
/** Entries the assistant suggests to delete. */
export const chatDeleteProposalSchema = z.object({
  type: z.literal('delete'),
  date: localDateSchema,
  entries: z.array(chatEntryRefSchema).min(1),
});
/** New amounts for entries; nutrients scale with the amount. */
export const chatUpdateProposalSchema = z.object({
  type: z.literal('update'),
  date: localDateSchema,
  changes: z
    .array(
      chatEntryRefSchema.extend({
        new_grams: z.number().positive(),
        new_kcal: z.number().nonnegative(),
      }),
    )
    .min(1),
});
const targetValue = (key: keyof typeof TARGET_LIMITS) =>
  z.number().int().min(TARGET_LIMITS[key].min).max(TARGET_LIMITS[key].max);
/**
 * New goal settings and daily targets (propose_targets). `profile` and `targets` hold only the
 * values that change; `before` is what the server saw (targets null without a target yet).
 * Accepting writes a new general target version valid from today and patches the profile.
 */
export const chatTargetsProposalSchema = z.object({
  type: z.literal('targets'),
  before: z.object({
    goal: goalSchema.or(z.literal('')),
    pace_kg_week: z.number().nonnegative(),
    target_weight_kg: z.number().nonnegative(),
    activity: activityLevelSchema.or(z.literal('')),
    kcal: z.number().nonnegative().nullable(),
    protein_g: z.number().nonnegative().nullable(),
    carbs_g: z.number().nonnegative().nullable(),
    fat_g: z.number().nonnegative().nullable(),
    fibre_g: z.number().nonnegative().nullable(),
  }),
  profile: z.object({
    goal: goalSchema.optional(),
    pace_kg_week: z
      .union([z.literal(0), z.number().min(PACE_MIN_KG_WEEK).max(PACE_MAX_KG_WEEK)])
      .optional(),
    target_weight_kg: z
      .union([z.literal(0), z.number().min(BODY_LIMITS.weightKg.min).max(BODY_LIMITS.weightKg.max)])
      .optional(),
    activity: activityLevelSchema.optional(),
  }),
  targets: z.object({
    kcal: targetValue('kcal').optional(),
    protein_g: targetValue('protein_g').optional(),
    carbs_g: targetValue('carbs_g').optional(),
    fat_g: targetValue('fat_g').optional(),
    fibre_g: targetValue('fibre_g').optional(),
  }),
});
export const chatProposalSchema = z.discriminatedUnion('type', [
  chatLogProposalSchema,
  chatWeightProposalSchema,
  chatDeleteProposalSchema,
  chatUpdateProposalSchema,
  chatTargetsProposalSchema,
]);
export type ChatProposal = z.infer<typeof chatProposalSchema>;
export type ChatLogProposal = z.infer<typeof chatLogProposalSchema>;
export type ChatWeightProposal = z.infer<typeof chatWeightProposalSchema>;
export type ChatDeleteProposal = z.infer<typeof chatDeleteProposalSchema>;
export type ChatUpdateProposal = z.infer<typeof chatUpdateProposalSchema>;
export type ChatTargetsProposal = z.infer<typeof chatTargetsProposalSchema>;

export const chatResponseSchema = z.object({
  reply: z.string(),
  // proposals this app version does not know (newer server) are dropped, not fatal
  proposals: z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const parsed = chatProposalSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }),
  ),
});
export type ChatResponse = z.infer<typeof chatResponseSchema>;

/** Images sent to /ai/photo and /ai/label are downscaled on the client to this edge length. */
export const AI_IMAGE_MAX_EDGE_PX = 1600;

// ---------------------------------------------------------------- auth & household (T02)

export const inviteResponseSchema = z.object({
  code: z.string().min(1),
  url: z.string().min(1),
  expires_at: z.string(),
});
export type InviteResponse = z.infer<typeof inviteResponseSchema>;

export const registerRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().trim().min(1),
  invite_code: z.string().optional(),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const authResponseSchema = z.object({
  token: z.string(),
  record: z.record(z.string(), z.unknown()),
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const householdMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['admin', 'member']),
});
export type HouseholdMember = z.infer<typeof householdMemberSchema>;

/** GET /api/sumlife/household — members of the caller's household; open invites for admins. */
export const householdResponseSchema = z.object({
  household: z.object({ id: z.string(), name: z.string() }).nullable(),
  members: z.array(householdMemberSchema),
  invites: z.array(inviteResponseSchema),
});
export type HouseholdResponse = z.infer<typeof householdResponseSchema>;

// ---------------------------------------------------------------- account (T10)

export const exportFormatSchema = z.enum(['json', 'csv']);
export type ExportFormat = z.infer<typeof exportFormatSchema>;
export const accountDeleteRequestSchema = z.object({ password: z.string().min(1) });
export type AccountDeleteRequest = z.infer<typeof accountDeleteRequestSchema>;
/** POST /household/members/:id/reset-password — temporary password, shown to the admin once. */
export const resetPasswordResponseSchema = z.object({ password: z.string().min(8) });
export type ResetPasswordResponse = z.infer<typeof resetPasswordResponseSchema>;
/** Top level of the JSON export (GET /export?format=json). */
export const accountExportSchema = z.object({
  format: z.literal('sumlife-export'),
  version: z.number().int().positive(),
  exported_at: z.string(),
  user: z.object({ id: z.string(), email: z.string(), name: z.string(), role: z.string() }),
  collections: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export type AccountExport = z.infer<typeof accountExportSchema>;

// ---------------------------------------------------------------- push (T13)

export const pushSubscribeRequestSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
  tz: z.string().min(1),
});
export type PushSubscribeRequest = z.infer<typeof pushSubscribeRequestSchema>;

/**
 * GET /push/config — whether the server has VAPID keys, and the public key for subscribe().
 * `pushy`: the Pushy channel is available (PUSHY_URL set); missing on older servers.
 */
export const pushConfigResponseSchema = z.object({
  enabled: z.boolean(),
  public_key: z.string(),
  pushy: z.boolean().optional(),
});
export type PushConfigResponse = z.infer<typeof pushConfigResponseSchema>;

export const pushUnsubscribeRequestSchema = z.object({ endpoint: z.string().min(1) });
export type PushUnsubscribeRequest = z.infer<typeof pushUnsubscribeRequestSchema>;

/** POST /push/test — test notification to all own devices. */
export const pushTestResponseSchema = z.object({
  sent: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Pushy channel result (counted in sent/failed as well); missing on older servers. */
  pushy: z.enum(['sent', 'failed', 'off']).optional(),
});
export type PushTestResponse = z.infer<typeof pushTestResponseSchema>;

// ---------------------------------------------------------------- Pushy channel

/** Pushy topics: leading "/", segments of [A-Za-z0-9_.-], no wildcards, max 255 characters. */
export const PUSHY_TOPIC_MAX = 255;
export const PUSHY_TOPIC_PATTERN = /^\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/;

export function isValidPushyTopic(topic: string): boolean {
  return topic.length <= PUSHY_TOPIC_MAX && PUSHY_TOPIC_PATTERN.test(topic);
}

/** GET/POST /push/pushy — the user's Pushy settings. */
export const pushySettingsSchema = z.object({
  /** PUSHY_URL is set on the server. */
  available: z.boolean(),
  enabled: z.boolean(),
  topic: z.string(),
  default_topic: z.string(),
  /** Time zone stored with the settings ('' when never saved). */
  tz: z.string(),
});
export type PushySettings = z.infer<typeof pushySettingsSchema>;

/** POST /push/pushy — an empty topic means the default; tz is the device's time zone. */
export const pushySettingsRequestSchema = z.object({
  enabled: z.boolean(),
  topic: z.string().max(PUSHY_TOPIC_MAX),
  tz: z.string().min(1),
});
export type PushySettingsRequest = z.infer<typeof pushySettingsRequestSchema>;

/** Payload of every push message (read by the service worker, apps/web/public/push-sw.js). */
export const pushPayloadSchema = z.object({
  title: z.string(),
  body: z.string(),
  url: z.string(),
  tag: z.string().optional(),
});
export type PushPayload = z.infer<typeof pushPayloadSchema>;

// ---------------------------------------------------------------- share links (T16)

export const shareLinkCreateRequestSchema = z.object({
  from_date: localDateSchema,
  to_date: localDateSchema,
  days_valid: z.number().int().positive().max(365),
  /** T16: IANA time zone of the creating device (workout dates for training days). */
  tz: z.string().max(100).optional(),
});
export type ShareLinkCreateRequest = z.infer<typeof shareLinkCreateRequestSchema>;
export const shareLinkCreateResponseSchema = z.object({ url: z.string() });
export type ShareLinkCreateResponse = z.infer<typeof shareLinkCreateResponseSchema>;

// ---------------------------------------------------------------- errors

/** Error body returned by PocketBase / custom routes. `message` is German for custom routes. */
export const apiErrorSchema = z.object({
  status: z.number(),
  message: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
