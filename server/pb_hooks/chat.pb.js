/// <reference path="../pb_data/types.d.ts" />
// Chat assistant (ADR-0076): POST /api/sumlife/ai/chat { messages, today, tz } →
// { reply, proposals }. Logic in lib/chat.js; Gemini is mocked with GEMINI_MOCK=1 or no key.

routerAdd(
  'POST',
  '/api/sumlife/ai/chat',
  (e) => require(`${__hooks}/lib/chat.js`).handleChatRequest(e),
  $apis.requireAuth('users'),
  $apis.bodyLimit(256 * 1024),
);
