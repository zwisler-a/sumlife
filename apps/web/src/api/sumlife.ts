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
import type { SendOptions } from 'pocketbase';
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
