// Pushy channel in e2e: PocketBase runs with PUSHY_URL pointing at the mock Pushy server that
// e2e/scripts/start-pocketbase.mjs starts on SUMLIFE_PORT_BASE + 3 (e2e/scripts/mock-pushy.mjs).
import { portBase } from './env';

export const mockPushyUrl = `http://127.0.0.1:${portBase + 3}`;

/** One notification as the mock Pushy server received it (POST /api/admin/notify, JSON). */
export type PushyMessage = {
  topic: string;
  title: string;
  body: string;
  tag?: string;
  ttl?: number;
  priority?: string;
  symbol?: string;
  color?: string;
  url?: string;
  content_type: string;
};

/** Notifications the mock Pushy server received for `topic`. */
export async function pushyMessages(topic: string): Promise<PushyMessage[]> {
  const res = await fetch(`${mockPushyUrl}/messages?topic=${encodeURIComponent(topic)}`);
  if (!res.ok) throw new Error(`mock Pushy: ${res.status}`);
  return (await res.json()) as PushyMessage[];
}
