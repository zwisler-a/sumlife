/**
 * KI-Zugang (MCP, ADR-0087): contracts of the access-token routes and the MCP endpoint path.
 * The MCP protocol itself (JSON-RPC over POST /api/sumlife/mcp) is spoken by agents, not by the
 * web app; the app only manages tokens.
 */
import { z } from 'zod';
import { API_PREFIX } from './api';

/** Paths relative to API_PREFIX. */
export const mcpPaths = {
  endpoint: '/mcp',
  tokens: '/mcp-tokens',
  token: (id: string) => `/mcp-tokens/${encodeURIComponent(id)}`,
} as const;

/** Absolute URL of the MCP server for an app origin ("https://host"). */
export function mcpEndpointUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}${API_PREFIX}${mcpPaths.endpoint}`;
}

export const MCP_TOKEN_NAME_MAX = 60;

export const mcpTokenScopeSchema = z.enum(['read', 'write']);
export type McpTokenScope = z.infer<typeof mcpTokenScopeSchema>;

/** A token as listed (never contains the token itself). */
export const mcpTokenSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** First characters of the token, e.g. "sl_pat_AbCd…". */
  prefix: z.string(),
  scope: mcpTokenScopeSchema,
  /** PocketBase datetime strings; last_used '' = never used. */
  created: z.string(),
  last_used: z.string(),
});
export type McpToken = z.infer<typeof mcpTokenSchema>;

export const mcpTokenListSchema = z.object({ tokens: z.array(mcpTokenSchema) });

export const mcpTokenCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(MCP_TOKEN_NAME_MAX),
  scope: mcpTokenScopeSchema,
  /** IANA time zone of this device; the tools read and write dates in it. */
  tz: z.string().max(100).optional(),
});
export type McpTokenCreateRequest = z.infer<typeof mcpTokenCreateRequestSchema>;

/** Response of the create route: the plaintext token, shown exactly once. */
export const mcpTokenCreatedSchema = mcpTokenSchema.extend({ token: z.string().min(1) });
export type McpTokenCreated = z.infer<typeof mcpTokenCreatedSchema>;
