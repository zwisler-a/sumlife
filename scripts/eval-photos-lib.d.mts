// Types for eval-photos-lib.mjs (used by server/tests/gemini.live.test.ts).
import type { AiLabelResult, AiFoodsResult } from '@sumlife/shared';

export type GeminiSettings = { apiKey: string; model: string; apiBase: string; mock: boolean };
export type GeminiRequestResult =
  | { ok: true; value: AiFoodsResult | AiLabelResult; attempts: number; ms: number }
  | {
      ok: false;
      error: { code: string; status: number; message: string };
      attempts: number;
      detail: string;
      ms: number;
    };

export const gemini: Record<string, unknown>;
export function geminiRequest(
  kind: 'photo' | 'label' | 'text',
  input: { text?: string; imageBase64?: string; mimeType?: string },
  options: Partial<GeminiSettings> & {
    retryBaseMs?: number;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<GeminiRequestResult>;
export function geminiSettings(): Promise<GeminiSettings>;
