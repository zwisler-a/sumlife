// Live smoke test against the real Gemini API. Skipped without GEMINI_API_KEY (or with
// GEMINI_MOCK=1) — no key exists during the build (ADR-0005). The owner runs it once the key is
// in .env: `pnpm --filter @sumlife/server test gemini.live`.
import { aiLabelResultSchema, aiFoodsResultSchema } from '@sumlife/shared';
import { describe, expect, it } from 'vitest';
import { geminiRequest, geminiSettings } from '../../scripts/eval-photos-lib.mjs';

const settings = await geminiSettings();

describe.skipIf(settings.mock)('Gemini live smoke test', () => {
  it(
    'text: "2 Eier und eine Scheibe Roggenbrot" → plausible AiFoodsResult',
    { timeout: 120_000 },
    async () => {
      const r = await geminiRequest(
        'text',
        { text: '2 Eier und eine Scheibe Roggenbrot' },
        settings,
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) return;
      const result = aiFoodsResultSchema.parse(r.value);
      expect(result.items.length).toBeGreaterThanOrEqual(2);
      const kcal = result.items.reduce((s, i) => s + (i.grams * i.nutrients_per_100.kcal) / 100, 0);
      // 2 eggs (~180 kcal) + 1 slice rye bread (~110 kcal)
      expect(kcal).toBeGreaterThan(150);
      expect(kcal).toBeLessThan(600);
    },
  );

  it('label: a tiny generated PNG does not crash the flow', { timeout: 120_000 }, async () => {
    // 1×1 white PNG — Gemini may reject it or return zeros; both must map to a clean result.
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const r = await geminiRequest('label', { imageBase64: png, mimeType: 'image/png' }, settings);
    if (r.ok) aiLabelResultSchema.parse(r.value);
    else expect(['invalid_output', 'rejected', 'blocked']).toContain(r.error.code);
  });
});
