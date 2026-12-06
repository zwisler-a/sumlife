# Gemini mock fixtures

Used instead of live Gemini calls when `GEMINI_MOCK=1` or no `GEMINI_API_KEY` is set (ADR-0005,
pending T05 ADR). Each file holds the **raw model output** (what Gemini would return in JSON mode,
without kJ for photo and text results and without `matched_food_id`); the hook wraps it in a Gemini response, then
validates, completes kJ and matches catalog foods exactly as in live mode.

- `photo-*.json` — `{ description, result: AiFoodsResult }`, chosen by a fingerprint of the image
  bytes (the same photo always gives the same result).
- `text-*.json` — `{ input, keywords, result: AiFoodsResult }`, chosen by word overlap with `input`
  and `keywords`.
- `label-*.json` — `{ description, result: AiLabelResult }`.

In mock mode only, request headers select a fixture or a failure:
`X-Sumlife-Mock-Fixture: photo-03-haehnchen-reis-brokkoli` and
`X-Sumlife-Mock-Scenario: malformed | invalid | malformed_once | rate_limit | rate_limit_once | server_error | blocked`.
