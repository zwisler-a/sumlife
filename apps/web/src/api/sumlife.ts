// Typed wrappers for the custom routes under /api/sumlife. Later tasks append functions here.
import {
  API_PREFIX,
  apiPaths,
  authResponseSchema,
  householdResponseSchema,
  inviteResponseSchema,
  pingResponseSchema,
  type AuthResponse,
  type HouseholdResponse,
  type InviteResponse,
  type PingResponse,
  type RegisterRequest,
} from '@sumlife/shared';
import {
  barcodeSchema,
  foodListResponseSchema,
  foodSchema,
  foodSearchQuerySchema,
  offSearchQuerySchema,
  type FoodRecord,
} from '@sumlife/shared';
import {
  accountDeleteRequestSchema,
  exportFormatSchema,
  resetPasswordResponseSchema,
  type AccountDeleteRequest,
  type ExportFormat,
  type ResetPasswordResponse,
} from '@sumlife/shared';
import {
  aiLabelResultSchema,
  aiFoodsResultSchema,
  aiTextRequestSchema,
  chatRequestSchema,
  chatResponseSchema,
  type ChatRequest,
  type ChatResponse,
  type AiLabelResult,
  type AiFoodsResult,
  type AiTextRequest,
  pushConfigResponseSchema,
  pushSubscribeRequestSchema,
  pushTestResponseSchema,
  pushUnsubscribeRequestSchema,
  type PushConfigResponse,
  type PushSubscribeRequest,
  type PushTestResponse,
  pushySettingsRequestSchema,
  pushySettingsSchema,
  type PushySettings,
  type PushySettingsRequest,
} from '@sumlife/shared';
import {
  recipeUrlImportRequestSchema,
  recipeUrlImportResponseSchema,
  shareLinkCreateRequestSchema,
  shareLinkCreatedSchema,
  shareLinkSchema,
  shareReportSchema,
  type RecipeUrlImportRequest,
  type RecipeUrlImportResponse,
  type ShareLinkCreateRequest,
  type ShareLinkCreated,
  type ShareLinkRecord,
  type ShareReport,
} from '@sumlife/shared';
import { ClientResponseError, type SendOptions } from 'pocketbase';
import type { z } from 'zod';
import { pb } from './pocketbase';

/** Calls a custom route and validates the JSON response with `schema`. */
export async function sumlifeRequest<S extends z.ZodType>(
  path: string,
  schema: S,
  options?: SendOptions,
): Promise<z.infer<S>> {
  const data: unknown = await pb.send(`${API_PREFIX}${path}`, options ?? {});
  return schema.parse(data);
}

/** GET /api/sumlife/ping — example route, requires auth. */
export function ping(): Promise<PingResponse> {
  return sumlifeRequest(apiPaths.ping, pingResponseSchema, { method: 'GET' });
}

/** POST /api/sumlife/register — no auth; returns token + user record (T02). */
export function registerAccount(body: RegisterRequest): Promise<AuthResponse> {
  return sumlifeRequest(apiPaths.register, authResponseSchema, { method: 'POST', body });
}

/** POST /api/sumlife/invites — admin only; invite code valid for 7 days (T02). */
export function createInvite(): Promise<InviteResponse> {
  return sumlifeRequest(apiPaths.invites, inviteResponseSchema, { method: 'POST' });
}

/** GET /api/sumlife/household — members and (for admins) open invites (T02). */
export function fetchHousehold(): Promise<HouseholdResponse> {
  return sumlifeRequest(apiPaths.household, householdResponseSchema, { method: 'GET' });
}

// ---------------------------------------------------------------- foods & Open Food Facts (T04)

/** GET /api/sumlife/foods/search — catalog + own foods, ranked own → recently used → catalog. */
export async function searchFoods(
  q: string,
  limit?: number,
  signal?: AbortSignal,
): Promise<FoodRecord[]> {
  const query = foodSearchQuerySchema.parse({ q, limit });
  return sumlifeRequest(apiPaths.foodsSearch, foodListResponseSchema, {
    method: 'GET',
    query: { q: query.q, limit: query.limit },
    signal,
  });
}

/**
 * GET /api/sumlife/off/barcode/:code — product from the catalog cache or Open Food Facts.
 * Resolves to null when the product is unknown (404), so callers can offer a custom food.
 */
export async function lookupBarcode(
  code: string,
  signal?: AbortSignal,
): Promise<FoodRecord | null> {
  const barcode = barcodeSchema.parse(code);
  try {
    return await sumlifeRequest(apiPaths.offBarcode(barcode), foodSchema, {
      method: 'GET',
      signal,
    });
  } catch (err) {
    if (err instanceof ClientResponseError && err.status === 404) return null;
    throw err;
  }
}

/** GET /api/sumlife/off/search — German Open Food Facts product search (results are cached). */
export async function searchOffProducts(q: string, signal?: AbortSignal): Promise<FoodRecord[]> {
  const query = offSearchQuerySchema.parse({ q });
  return sumlifeRequest(apiPaths.offSearch, foodListResponseSchema, {
    method: 'GET',
    query: { q: query.q },
    signal,
  });
}

// ---------------------------------------------------------------- account & members (T10)

export type ExportDownload = { blob: Blob; filename: string };

/** Filename from a Content-Disposition header (falls back to `fallback`). */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  const match = header ? /filename="?([^";]+)"?/i.exec(header) : null;
  return match?.[1] ?? fallback;
}

/**
 * GET /api/sumlife/export?format=json|csv — downloads all own data (JSON document or a ZIP with
 * one CSV per collection). Uses fetch because the SDK only parses JSON responses.
 */
export async function downloadExport(format: ExportFormat): Promise<ExportDownload> {
  const parsed = exportFormatSchema.parse(format);
  const url = pb.buildURL(`${API_PREFIX}${apiPaths.export}?format=${parsed}`);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: pb.authStore.token } });
  } catch (err) {
    throw new ClientResponseError({ url, status: 0, originalError: err });
  }
  if (!res.ok) {
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      // not JSON
    }
    throw new ClientResponseError({ url, status: res.status, response: data });
  }
  const fallback = `sumlife-export.${parsed === 'json' ? 'json' : 'zip'}`;
  return {
    blob: await res.blob(),
    filename: filenameFromDisposition(res.headers.get('Content-Disposition'), fallback),
  };
}

/** POST /api/sumlife/account/delete — removes the account and all own data (204). */
export async function deleteAccount(password: string): Promise<void> {
  const body: AccountDeleteRequest = accountDeleteRequestSchema.parse({ password });
  await pb.send(`${API_PREFIX}${apiPaths.accountDelete}`, { method: 'POST', body });
}

/** DELETE /api/sumlife/household/members/:id — the admin removes a member and their data. */
export async function removeMember(id: string): Promise<void> {
  await pb.send(`${API_PREFIX}${apiPaths.householdMember(id)}`, { method: 'DELETE' });
}

/** POST /api/sumlife/household/members/:id/reset-password — temporary password (shown once). */
export function resetMemberPassword(id: string): Promise<ResetPasswordResponse> {
  return sumlifeRequest(apiPaths.householdMemberResetPassword(id), resetPasswordResponseSchema, {
    method: 'POST',
  });
}

// ---------------------------------------------------------------- AI logging (T11)
// The AI routes answer slowly (Gemini + retries, worst case ~90 s); never auto-cancel them.

function aiUpload(image: Blob, filename: string): FormData {
  const form = new FormData();
  form.append('image', image, filename);
  return form;
}

/** POST /api/sumlife/ai/photo — foods, grams and nutrition estimated from a photo of food. */
export function analyzeFoodPhoto(image: Blob, signal?: AbortSignal): Promise<AiFoodsResult> {
  return sumlifeRequest(apiPaths.aiPhoto, aiFoodsResultSchema, {
    method: 'POST',
    body: aiUpload(image, 'mahlzeit.jpg'),
    requestKey: null,
    signal,
  });
}

/** POST /api/sumlife/ai/label — nutrition values read from a label photo (prefills DB-3). */
export function analyzeLabelPhoto(image: Blob, signal?: AbortSignal): Promise<AiLabelResult> {
  return sumlifeRequest(apiPaths.aiLabel, aiLabelResultSchema, {
    method: 'POST',
    body: aiUpload(image, 'etikett.jpg'),
    requestKey: null,
    signal,
  });
}

/** POST /api/sumlife/ai/text — foods from a free-text description ("2 Eier und …"). */
export function analyzeFoodText(text: string, signal?: AbortSignal): Promise<AiFoodsResult> {
  const body: AiTextRequest = aiTextRequestSchema.parse({ text });
  return sumlifeRequest(apiPaths.aiText, aiFoodsResultSchema, {
    method: 'POST',
    body,
    requestKey: null,
    signal,
  });
}

/** POST /api/sumlife/ai/chat — one assistant turn for the conversation so far (ADR-0076). */
export function sendChat(request: ChatRequest, signal?: AbortSignal): Promise<ChatResponse> {
  const body = chatRequestSchema.parse(request);
  return sumlifeRequest(apiPaths.aiChat, chatResponseSchema, {
    method: 'POST',
    body,
    requestKey: null,
    signal,
  });
}

// ---------------------------------------------------------------- push (T13)

/** GET /api/sumlife/push/config — `{ enabled, public_key, pushy }` (VAPID public key). */
export function fetchPushConfig(): Promise<PushConfigResponse> {
  return sumlifeRequest(apiPaths.pushConfig, pushConfigResponseSchema, { method: 'GET' });
}

/** POST /api/sumlife/push/subscribe — stores (or refreshes) this browser's subscription. */
export async function savePushSubscription(body: PushSubscribeRequest): Promise<void> {
  const parsed = pushSubscribeRequestSchema.parse(body);
  await pb.send(`${API_PREFIX}${apiPaths.pushSubscribe}`, { method: 'POST', body: parsed });
}

/** POST /api/sumlife/push/unsubscribe — removes this browser's subscription. */
export async function deletePushSubscription(endpoint: string): Promise<void> {
  const body = pushUnsubscribeRequestSchema.parse({ endpoint });
  await pb.send(`${API_PREFIX}${apiPaths.pushUnsubscribe}`, { method: 'POST', body });
}

/** POST /api/sumlife/push/test — test notification to all own devices and the Pushy topic. */
export function sendTestPush(): Promise<PushTestResponse> {
  return sumlifeRequest(apiPaths.pushTest, pushTestResponseSchema, { method: 'POST' });
}

/** GET /api/sumlife/push/pushy — own Pushy settings (availability, opt-in, topic). */
export function fetchPushySettings(): Promise<PushySettings> {
  return sumlifeRequest(apiPaths.pushy, pushySettingsSchema, { method: 'GET' });
}

/** POST /api/sumlife/push/pushy — saves the Pushy opt-in, topic and this device's time zone. */
export function savePushySettings(body: PushySettingsRequest): Promise<PushySettings> {
  const parsed = pushySettingsRequestSchema.parse(body);
  return sumlifeRequest(apiPaths.pushy, pushySettingsSchema, { method: 'POST', body: parsed });
}

// ---------------------------------------------------------------- Release 3 (T16)

/** POST /api/sumlife/share-links — creates a time-limited read-only report link. */
export function createShareLink(body: ShareLinkCreateRequest): Promise<ShareLinkCreated> {
  const parsed = shareLinkCreateRequestSchema.parse(body);
  return sumlifeRequest(apiPaths.shareLinks, shareLinkCreatedSchema, {
    method: 'POST',
    body: parsed,
    requestKey: null,
  });
}

/** GET /api/sumlife/share/:token — the report behind a share link (no auth needed). */
export function fetchShareReport(token: string, signal?: AbortSignal): Promise<ShareReport> {
  return sumlifeRequest(apiPaths.share(token), shareReportSchema, {
    method: 'GET',
    requestKey: null,
    signal,
  });
}

/** Own share links (collection API: list = owner), newest first. */
export async function listShareLinks(userId: string): Promise<ShareLinkRecord[]> {
  const records = await pb.collection('share_links').getFullList({
    filter: pb.filter('owner = {:id}', { id: userId }),
    sort: '-created',
    requestKey: null,
  });
  return records.map((r) => shareLinkSchema.parse(r));
}

/** Revokes a share link (deletes it; the URL answers 404 afterwards). */
export async function revokeShareLink(id: string): Promise<void> {
  await pb.collection('share_links').delete(id, { requestKey: null });
}

/** POST /api/sumlife/import/recipe-url — recipe draft from a page's schema.org JSON-LD. */
export function importRecipeFromUrl(url: string): Promise<RecipeUrlImportResponse> {
  const body: RecipeUrlImportRequest = recipeUrlImportRequestSchema.parse({ url });
  return sumlifeRequest(apiPaths.importRecipeUrl, recipeUrlImportResponseSchema, {
    method: 'POST',
    body,
    requestKey: null,
  });
}
