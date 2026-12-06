// Typed wrappers for the custom routes under /api/sumlife. Later tasks append functions here.
import { API_PREFIX, apiPaths, pingResponseSchema, type PingResponse } from '@sumlife/shared';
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
