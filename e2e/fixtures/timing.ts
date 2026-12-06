// Server-side timing helpers for latency budgets (ADR-0058).
import { pocketbaseUrl } from './env';

/** Duration in ms of the named metric in a `Server-Timing` header, or null when absent. */
export function parseServerTiming(header: string, name: string): number | null {
  for (const part of header.split(',')) {
    const [metric, ...params] = part.split(';').map((s) => s.trim());
    if (metric !== name) continue;
    for (const p of params) {
      const m = /^dur=([0-9]+(?:\.[0-9]+)?)$/.exec(p);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

/** One food search; returns status, round-trip ms and the server-side search ms. */
export async function timedFoodSearch(
  token: string,
  q: string,
  limit = 20,
): Promise<{ status: number; roundTripMs: number; serverMs: number | null }> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  const start = performance.now();
  const res = await fetch(`${pocketbaseUrl}/api/sumlife/foods/search?${params}`, {
    headers: { Authorization: token },
  });
  await res.arrayBuffer();
  const roundTripMs = performance.now() - start;
  return {
    status: res.status,
    roundTripMs,
    serverMs: parseServerTiming(res.headers.get('server-timing') ?? '', 'search'),
  };
}

/** Nearest-rank percentile of an unsorted list. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]!;
}
