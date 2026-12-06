// Typed access to the CommonJS hook library server/pb_hooks/lib/gemini.js for Vitest.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { AiLabelResult, AiFoodsResult, NutrientSet } from '@sumlife/shared';

export type Kind = 'photo' | 'label' | 'text';
export type HttpRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  timeout: number;
};
export type HttpResponse = {
  statusCode: number;
  json: unknown;
  headers: Record<string, string[] | string>;
};
export type AiErr = {
  code: string;
  status: number;
  message: string;
  data: Record<string, unknown>;
};
export type RunResult =
  | { ok: true; value: AiFoodsResult | AiLabelResult; attempts: number }
  | { ok: false; error: AiErr; attempts: number; detail: string };
export type Validation<T> =
  { ok: true; value: T; dropped?: string[] } | { ok: false; error: string };
export type Fixture = { name: string; input?: string; keywords?: string[]; result: unknown };
export type Fixtures = Record<Kind, Fixture[]>;
export type Input = {
  text?: string;
  imageBase64?: string;
  mimeType?: string;
  fingerprint?: number;
};
export type Deps = {
  apiKey: string;
  model?: string;
  apiBase?: string;
  thinkingLevel?: string;
  retryBaseMs?: number;
  send: (req: HttpRequest) => HttpResponse;
  sleep: (ms: number) => void;
};
type Json = Record<string, unknown>;

export type GeminiLib = {
  MAX_IMAGE_EDGE_PX: number;
  MAX_IMAGE_BYTES: number;
  MAX_TEXT_LENGTH: number;
  ALLERGEN_KEYS: string[];
  DIET_FLAG_KEYS: string[];
  DEFAULT_MODEL: string;
  DEFAULT_THINKING_LEVEL: string;
  TIMEOUT_SECONDS: number;
  MAX_ATTEMPTS: number;
  AI_ERRORS: Record<string, { status: number; message: string }>;
  MOCK_SCENARIOS: string[];
  FOODS_RESPONSE_SCHEMA: Json;
  LABEL_RESPONSE_SCHEMA: Json;
  SYSTEM_PROMPT: string;
  aiError(code: string, data?: Json): AiErr;
  buildPhotoPrompt(): string;
  buildTextPrompt(text: unknown): string;
  buildLabelPrompt(): string;
  buildGenerateRequest(kind: string, input: Input, thinkingLevel?: string): Json;
  buildHttpRequest(kind: Kind, input: Input, options: Partial<Deps>): HttpRequest;
  extractCandidateText(res: unknown): { ok: true; text: string } | { ok: false; code: string };
  parseModelJson(text: string): unknown;
  normalizeNutrients(raw: unknown): Validation<NutrientSet>;
  validateFoodsResult(raw: unknown): Validation<AiFoodsResult>;
  validateLabelResult(raw: unknown): Validation<AiLabelResult>;
  retryDelayMs(attempt: number, retryAfter: unknown, baseMs?: number): number;
  runGemini(kind: Kind, input: Input, deps: Deps): RunResult;
  rateLimitStep(
    state: string,
    nowMs: number,
    limit: number,
    windowMs?: number,
  ): { allowed: boolean; state: string; retryAfterSeconds: number };
  sniffImageMime(bytes: ArrayLike<number>): string;
  base64Encode(bytes: ArrayLike<number>): string;
  fingerprint(bytes: ArrayLike<number>): number;
  foldText(text: string): string;
  tokenize(text: string): string[];
  matchScore(a: string, b: string): number;
  pickBestMatch(
    name: string,
    candidates: { id: string; name_de: string; owner?: string }[],
  ): string | undefined;
  candidatePrefixes(name: string): string[];
  selectFixture(
    kind: Kind,
    input: Input,
    fixtures: Fixtures,
    requested?: string,
  ): Fixture | undefined;
  createMockSend(
    kind: Kind,
    input: Input,
    fixtures: Fixtures,
    scenario?: string,
    fixtureName?: string,
  ): (req: HttpRequest) => HttpResponse;
  groupFixtures(files: { file: string; data: Json }[]): Fixtures;
};

const require = createRequire(import.meta.url);
export const gemini = require('../pb_hooks/lib/gemini.js') as GeminiLib;

export const fixturesDir = join(import.meta.dirname, '..', 'pb_hooks', 'fixtures', 'ai');

/** Loads fixtures from disk like the hook does. */
export function loadFixtures(): Fixtures {
  const files = readdirSync(fixturesDir)
    .filter((f) => f.endsWith('.json'))
    .map((file) => ({
      file,
      data: JSON.parse(readFileSync(join(fixturesDir, file), 'utf8')) as Json,
    }));
  return gemini.groupFixtures(files);
}

/** Wraps model text in a generateContent response envelope. */
export function envelope(text: string): Json {
  return { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] };
}
