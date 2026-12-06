# Gemini mock fixtures

Used instead of live Gemini calls when `GEMINI_MOCK=1` or no `GEMINI_API_KEY` is set (ADR-0005).
Owned by T05: add realistic fixtures here (at least 5 meals, 2 labels, 3 text inputs), e.g.
`photo-*.json` / `text-*.json` (`AiMealResult`) and `label-*.json` (`AiLabelResult`) as defined in
`packages/shared/src/api.ts`. `lib/config.js` exposes `geminiMockEnabled()` and `aiFixturesDir()`.
