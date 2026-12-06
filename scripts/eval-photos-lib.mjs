// Node driver for the Gemini service in server/pb_hooks/lib/gemini.js (same prompts, schema,
// validation and retry logic as the PocketBase hook). Used by `pnpm eval:photos` and the live
// smoke test (server/tests/gemini.live.test.ts).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
/** The CommonJS hook library (no PocketBase globals needed for the pure functions). */
export const gemini = require('../server/pb_hooks/lib/gemini.js');

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends one prepared request with fetch and returns the shape $http.send would return. */
async function send(request, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeout * 1000);
  try {
    const res = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    const headers = {};
    res.headers.forEach((value, key) => {
      headers[key] = [value];
    });
    return { statusCode: res.status, json, headers };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs one AI request against Gemini.
 * kind: 'photo' | 'label' | 'text'; input: { text } or { imageBase64, mimeType }.
 * options: { apiKey, model?, apiBase?, retryBaseMs?, fetchImpl?, sleep? }
 * Returns the geminiSteps result plus `ms` (total latency).
 */
export async function geminiRequest(kind, input, options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const started = Date.now();
  const steps = gemini.geminiSteps(kind, input, options);
  let step = steps.next();
  while (!step.done) {
    const action = step.value;
    if (action.send) {
      let reply;
      try {
        reply = { res: await send(action.send, fetchImpl) };
      } catch (error) {
        reply = { error };
      }
      step = steps.next(reply);
    } else {
      await sleep(action.sleep);
      step = steps.next();
    }
  }
  return { ...step.value, ms: Date.now() - started };
}

/** Reads GEMINI_* settings from the environment, falling back to the untracked .env file. */
export async function geminiSettings() {
  const { envFilePath, loadEnvFile } = await import('./lib.mjs');
  const file = loadEnvFile(envFilePath());
  const get = (key) => process.env[key] || file[key] || '';
  const apiKey = get('GEMINI_API_KEY');
  return {
    apiKey,
    model: get('GEMINI_MODEL') || gemini.DEFAULT_MODEL,
    apiBase: get('GEMINI_API_BASE') || gemini.DEFAULT_API_BASE,
    mock: get('GEMINI_MOCK') === '1' || !apiKey,
  };
}
