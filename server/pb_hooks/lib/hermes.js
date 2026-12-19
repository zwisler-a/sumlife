// Hermes Agent transport for the AI features (AI_PROVIDER=hermes, pending ADR "hermes-ai-provider").
//
// Hermes exposes an OpenAI-compatible Chat Completions API (POST {HERMES_API_URL}/chat/completions,
// non-streaming). This module only swaps the wire format: prompts, validation, retries and
// catalog matching stay in lib/gemini.js and lib/chat.js. Hermes enforces neither
// response_format nor client-side function tools, so the JSON shape is described in the prompt
// and the answer is parsed leniently (code fences, text around the JSON) before validation.
//
// Plain CommonJS without PocketBase globals at load time (runs in the JSVM and in Node tests).

const DEFAULT_HERMES_MODEL = 'sumlife';
/** Hermes runs a whole agent turn (~1–60 s); a timed-out call is not retried. */
const DEFAULT_HERMES_TIMEOUT_SECONDS = 120;
const SESSION_PREFIX = 'sumlife-';

const JSON_ONLY =
  'Antworte ausschließlich mit einem einzigen JSON-Objekt – ohne Markdown-Codeblock und ohne ' +
  'Text davor oder danach.';

/** Loads a sibling lib in the JSVM (__hooks) and in Node tests (relative path). */
function lib(name) {
  if (typeof __hooks !== 'undefined') return require(`${__hooks}/lib/${name}`);
  return require('./' + name);
}

// ---------------------------------------------------------------- request building

/** Gemini's OpenAPI-subset schema (upper-case types, propertyOrdering) → plain JSON Schema. */
function toJsonSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toJsonSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const key of Object.keys(schema)) {
    if (key === 'propertyOrdering') continue;
    const value = schema[key];
    if (key === 'type' && typeof value === 'string') out.type = value.toLowerCase();
    else if (key === 'properties') {
      out.properties = {};
      for (const p of Object.keys(value)) out.properties[p] = toJsonSchema(value[p]);
    } else if (key === 'items') out.items = toJsonSchema(value);
    else out[key] = value;
  }
  return out;
}

/** The format instruction appended to the system prompt (Hermes does not enforce schemas). */
function formatInstruction(schema) {
  return (
    JSON_ONLY + ' Es muss diesem JSON-Schema entsprechen:\n' + JSON.stringify(toJsonSchema(schema))
  );
}

/** OpenAI messages for photo/label/text: same prompts as Gemini, image as a data URL. */
function buildHermesMessages(kind, input) {
  const gemini = lib('gemini.js');
  let prompt;
  if (kind === 'text') prompt = gemini.buildTextPrompt(input.text);
  else if (kind === 'photo') prompt = gemini.buildPhotoPrompt();
  else if (kind === 'label') prompt = gemini.buildLabelPrompt();
  else throw new Error('unknown AI request kind: ' + kind);
  const schema = kind === 'label' ? gemini.LABEL_RESPONSE_SCHEMA : gemini.FOODS_RESPONSE_SCHEMA;
  const content =
    kind === 'text'
      ? prompt
      : [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: { url: 'data:' + input.mimeType + ';base64,' + input.imageBase64 },
          },
        ];
  return [
    { role: 'system', content: gemini.SYSTEM_PROMPT + '\n\n' + formatInstruction(schema) },
    { role: 'user', content: content },
  ];
}

/** A fresh Hermes session id, so unrelated requests (and retries) never share history. */
function newSessionId(random) {
  const rnd = random || Math.random;
  let s = '';
  for (let i = 0; i < 4; i++) {
    s += ('0000000' + Math.floor(rnd() * 0x100000000).toString(16)).slice(-8);
  }
  return SESSION_PREFIX + s;
}

/**
 * HTTP request for POST {apiUrl}/chat/completions. options: apiKey, apiUrl, model,
 * timeoutSeconds, sessionId (optional, tests). The key goes in a header, never the URL.
 */
function buildChatCompletionRequest(messages, options) {
  const opts = options || {};
  const base = String(opts.apiUrl || '').replace(/\/+$/, '');
  return {
    url: base + '/chat/completions',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (opts.apiKey || ''),
      'X-Hermes-Session-Id': opts.sessionId || newSessionId(),
    },
    body: JSON.stringify({
      model: opts.model || DEFAULT_HERMES_MODEL,
      messages: messages,
      stream: false,
    }),
    timeout:
      Number(opts.timeoutSeconds) > 0
        ? Number(opts.timeoutSeconds)
        : DEFAULT_HERMES_TIMEOUT_SECONDS,
  };
}

/** Transport hook: buildRequest(kind, input, options) for photo/label/text. */
function buildHermesHttpRequest(kind, input, options) {
  return buildChatCompletionRequest(buildHermesMessages(kind, input), options);
}

/** Every attempt (retries too) gets its own Hermes session. */
function withNewSession(request, options) {
  const headers = Object.assign({}, request.headers);
  headers['X-Hermes-Session-Id'] =
    options && typeof options.newSessionId === 'function' ? options.newSessionId() : newSessionId();
  return Object.assign({}, request, { headers: headers });
}

// ---------------------------------------------------------------- response parsing

/** Text of an OpenAI message content (string or [{ type: 'text', text }]). */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((p) => p && typeof p.text === 'string' && (!p.type || p.type === 'text'))
    .map((p) => p.text)
    .join('');
}

/**
 * Extracts the answer text from a chat completion. Returns { ok: true, text } or
 * { ok: false, code, detail } with code 'unavailable' (finish_reason error/cancelled: the agent
 * run failed, not retried), 'blocked' (content_filter) or 'invalid_output' (length, empty).
 */
function extractCompletionText(response) {
  if (!response || typeof response !== 'object') {
    return { ok: false, code: 'invalid_output', detail: 'no JSON body' };
  }
  const choice = Array.isArray(response.choices) ? response.choices[0] : undefined;
  if (!choice) return { ok: false, code: 'invalid_output', detail: 'no choices' };
  const reason = String(choice.finish_reason || '');
  if (reason === 'error' || reason === 'cancelled') {
    return { ok: false, code: 'unavailable', detail: 'finish_reason ' + reason };
  }
  if (reason === 'content_filter') {
    return { ok: false, code: 'blocked', detail: 'finish_reason content_filter' };
  }
  if (reason === 'length') {
    // the JSON is cut off; a partial answer must not be used
    return { ok: false, code: 'invalid_output', detail: 'finish_reason length' };
  }
  const text = contentText(choice.message && choice.message.content);
  if (!text.trim()) return { ok: false, code: 'invalid_output', detail: 'empty answer' };
  return { ok: true, text: text };
}

/**
 * Parses model JSON leniently: plain JSON, a ```json fence anywhere, or the outermost {…} inside
 * surrounding prose. Returns undefined when nothing parses.
 */
function parseLenientJson(text) {
  const t = String(text == null ? '' : text).trim();
  const tryParse = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  let parsed = tryParse(t);
  if (parsed !== undefined) return parsed;
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)\s*```/.exec(t);
  if (fence) {
    parsed = tryParse(fence[1]);
    if (parsed !== undefined) return parsed;
  }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) return tryParse(t.slice(start, end + 1));
  return undefined;
}

/** The transport used by gemini.geminiSteps / sendGenerate for AI_PROVIDER=hermes. */
const HERMES_TRANSPORT = {
  name: 'hermes',
  buildRequest: buildHermesHttpRequest,
  extractText: extractCompletionText,
  parseJson: parseLenientJson,
  prepareAttempt: withNewSession,
  // a timed-out agent run is not retried blindly: the retry would likely be just as slow
  retryTimeouts: false,
};

// ---------------------------------------------------------------- mock mode

/** Wraps a Gemini-format mock response as a chat completion (same fixtures for both providers). */
function toCompletionResponse(res) {
  if (!res || res.statusCode !== 200) return res;
  const json = res.json || {};
  if (json.promptFeedback && json.promptFeedback.blockReason) {
    return {
      statusCode: 200,
      headers: res.headers || {},
      json: {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '' },
            finish_reason: 'content_filter',
          },
        ],
      },
    };
  }
  const candidate = Array.isArray(json.candidates) ? json.candidates[0] : undefined;
  const parts = (candidate && candidate.content && candidate.content.parts) || [];
  const text = parts
    .filter((p) => p && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  return { statusCode: 200, headers: res.headers || {}, json: completion(text) };
}

function completion(text, finishReason) {
  return {
    object: 'chat.completion',
    model: DEFAULT_HERMES_MODEL,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: text },
        finish_reason: finishReason || 'stop',
      },
    ],
    usage: {},
  };
}

/** A mock `send` in Hermes format built from the Gemini fixture mock (gemini.createMockSend). */
function createHermesMockSend(geminiMockSend) {
  return function (request) {
    return toCompletionResponse(geminiMockSend(request));
  };
}

module.exports = {
  DEFAULT_HERMES_MODEL,
  DEFAULT_HERMES_TIMEOUT_SECONDS,
  HERMES_TRANSPORT,
  toJsonSchema,
  formatInstruction,
  buildHermesMessages,
  buildChatCompletionRequest,
  buildHermesHttpRequest,
  newSessionId,
  withNewSession,
  contentText,
  extractCompletionText,
  parseLenientJson,
  toCompletionResponse,
  completion,
  createHermesMockSend,
};
