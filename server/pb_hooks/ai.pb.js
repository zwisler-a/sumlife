/// <reference path="../pb_data/types.d.ts" />
// AI logging routes (T05, docs/architecture.md → "Custom routes", ADR-0005):
//   POST /api/sumlife/ai/photo  multipart `image` → AiFoodsResult
//   POST /api/sumlife/ai/label  multipart `image` → AiLabelResult
//   POST /api/sumlife/ai/text   { text }          → AiFoodsResult
// All logic lives in lib/gemini.js (AI_PROVIDER=hermes swaps only the transport, lib/hermes.js).
// Images are read into memory, sent to the AI provider and discarded;
// they are never written to disk or stored. The 16 MB body limit keeps multipart parsing in
// memory (Go spools file parts to disk only above 32 MB). Mock mode (GEMINI_MOCK=1 or no key)
// answers from fixtures/ai/.

routerAdd(
  'POST',
  '/api/sumlife/ai/photo',
  (e) => require(`${__hooks}/lib/gemini.js`).handleAiRequest(e, 'photo'),
  $apis.requireAuth('users'),
  $apis.bodyLimit(16 * 1024 * 1024),
);

routerAdd(
  'POST',
  '/api/sumlife/ai/label',
  (e) => require(`${__hooks}/lib/gemini.js`).handleAiRequest(e, 'label'),
  $apis.requireAuth('users'),
  $apis.bodyLimit(16 * 1024 * 1024),
);

routerAdd(
  'POST',
  '/api/sumlife/ai/text',
  (e) => require(`${__hooks}/lib/gemini.js`).handleAiRequest(e, 'text'),
  $apis.requireAuth('users'),
);
