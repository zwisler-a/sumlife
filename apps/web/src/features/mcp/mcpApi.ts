// Access-token routes of the built-in MCP server (ADR-0087).
import {
  API_PREFIX,
  mcpPaths,
  mcpTokenCreateRequestSchema,
  mcpTokenCreatedSchema,
  mcpTokenListSchema,
  type McpToken,
  type McpTokenCreateRequest,
  type McpTokenCreated,
} from '@sumlife/shared';
import { sumlifeRequest } from '../../api/sumlife';
import { pb } from '../../api/pocketbase';

/** GET /api/sumlife/mcp-tokens — the user's tokens, newest first. */
export async function listMcpTokens(): Promise<McpToken[]> {
  const result = await sumlifeRequest(mcpPaths.tokens, mcpTokenListSchema, {
    method: 'GET',
    requestKey: null,
  });
  return result.tokens;
}

/** POST /api/sumlife/mcp-tokens — creates a token; the plaintext comes back only here. */
export function createMcpToken(body: McpTokenCreateRequest): Promise<McpTokenCreated> {
  const parsed = mcpTokenCreateRequestSchema.parse(body);
  return sumlifeRequest(mcpPaths.tokens, mcpTokenCreatedSchema, {
    method: 'POST',
    body: parsed,
    requestKey: null,
  });
}

/** DELETE /api/sumlife/mcp-tokens/:id — revokes a token. */
export async function revokeMcpToken(id: string): Promise<void> {
  await pb.send(`${API_PREFIX}${mcpPaths.token(id)}`, { method: 'DELETE', requestKey: null });
}
