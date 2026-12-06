// Unit tests for the push schedule (server/pb_hooks/lib/pushSchedule.js): time zones, DST
// transitions, deduplication, the Monday summary — and the German texts (pushMessages.js).
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

type Parts = { date: string; minutes: number; weekday: number };
type Reminder = {
  id: string;
  label?: string;
  local_time: string;
  enabled: boolean;
  deleted?: boolean;
};
type Due = { key: string; kind: 'reminder' | 'weekly'; label?: string; date: string };
type ScheduleLib = {
  WINDOW_MINUTES: number;
  parseLocalTime: (v: string) => number;
  weekdayOf: (d: string) => number;
  addDays: (d: string, n: number) => string;
  intlClock: (tz: string, ms: number) => Parts;
  makeClock: () => (tz: string, ms: number) => Parts;
  isValidTimeZone: (tz: unknown) => boolean;
  dueNotifications: (input: {
    nowMs: number;
    tz: string;
    reminders: Reminder[];
    lastSent?: Record<string, string>;
    weekly?: boolean;
  }) => Due[];
  previousWeek: (monday: string) => { from: string; to: string };
  pruneLastSent: (
    last: Record<string, string>,
    today: string,
    keep?: number,
  ) => Record<string, string>;
};
type Payload = { title: string; body: string; url: string; tag: string };
type MessagesLib = {
  formatInt: (n: number) => string;
  logReminder: (label: string, key: string) => Payload;
  weeklySummary: (s: {
    daysLogged: number;
    days: number;
    avgKcal: number;
    targetKcal: number;
    showNumbers: boolean;
  }) => Payload;
  testMessage: () => Payload;
};

const require = createRequire(import.meta.url);
const schedule = require('../pb_hooks/lib/pushSchedule.js') as ScheduleLib;
const messages = require('../pb_hooks/lib/pushMessages.js') as MessagesLib;

const utc = (iso: string) => Date.parse(iso);
const morning: Reminder = { id: 'r1', label: '', local_time: '08:00', enabled: true };

/** Runs the schedule minute by minute from `fromIso` for `minutes`, persisting lastSent. */
function simulate(tz: string, reminders: Reminder[], fromIso: string, minutes: number) {
  const lastSent: Record<string, string> = {};
  const sent: { at: string; key: string; date: string }[] = [];
  const start = utc(fromIso);
  for (let i = 0; i < minutes; i++) {
    const now = start + i * 60_000;
    for (const d of schedule.dueNotifications({ nowMs: now, tz, reminders, lastSent })) {
      lastSent[d.key] = d.date;
      sent.push({ at: new Date(now).toISOString(), key: d.key, date: d.date });
    }
  }
  return sent;
}

describe('local clock', () => {
  it('converts instants to local wall-clock parts per time zone', () => {
    const t = utc('2026-07-01T06:30:00Z');
    expect(schedule.intlClock('Europe/Berlin', t)).toEqual({
      date: '2026-07-01',
      minutes: 8 * 60 + 30,
      weekday: 3,
    });
    expect(schedule.intlClock('America/New_York', t)).toEqual({
      date: '2026-07-01',
      minutes: 2 * 60 + 30,
      weekday: 3,
    });
    // date line: already Thursday in Auckland
    expect(schedule.intlClock('Pacific/Auckland', t).date).toBe('2026-07-01');
    expect(schedule.intlClock('Pacific/Auckland', utc('2026-07-01T13:00:00Z'))).toEqual({
      date: '2026-07-02',
      minutes: 60,
      weekday: 4,
    });
    expect(schedule.intlClock('Asia/Kolkata', t).minutes).toBe(12 * 60);
  });

  it('follows DST offsets (Berlin winter +1, summer +2)', () => {
    expect(schedule.intlClock('Europe/Berlin', utc('2026-01-15T07:00:00Z')).minutes).toBe(8 * 60);
    expect(schedule.intlClock('Europe/Berlin', utc('2026-07-15T06:00:00Z')).minutes).toBe(8 * 60);
  });

  it('uses Intl outside the PocketBase JSVM', () => {
    expect(schedule.makeClock()).toBe(schedule.intlClock);
  });

  it('validates time zone names', () => {
    expect(schedule.isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(schedule.isValidTimeZone('UTC')).toBe(true);
    expect(schedule.isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(schedule.isValidTimeZone('')).toBe(false);
    expect(schedule.isValidTimeZone(42)).toBe(false);
  });

  it('parses HH:MM and calendar helpers', () => {
    expect(schedule.parseLocalTime('00:00')).toBe(0);
    expect(schedule.parseLocalTime('23:59')).toBe(1439);
    expect(schedule.parseLocalTime('24:00')).toBe(-1);
    expect(schedule.parseLocalTime('8:00')).toBe(-1);
    expect(schedule.weekdayOf('2026-12-07')).toBe(1); // Monday
    expect(schedule.weekdayOf('2026-12-06')).toBe(7); // Sunday
    expect(schedule.addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(schedule.addDays('2024-12-31', 1)).toBe('2025-01-01');
    expect(schedule.previousWeek('2026-12-07')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
  });
});

describe('reminders at chosen times', () => {
  it('fires at the local time of the subscription time zone', () => {
    // 08:00 Berlin (CET) = 07:00 UTC
    expect(
      schedule.dueNotifications({
        nowMs: utc('2026-01-15T06:59:00Z'),
        tz: 'Europe/Berlin',
        reminders: [morning],
      }),
    ).toEqual([]);
    expect(
      schedule.dueNotifications({
        nowMs: utc('2026-01-15T07:00:00Z'),
        tz: 'Europe/Berlin',
        reminders: [morning],
      }),
    ).toEqual([{ key: 'reminder:r1', kind: 'reminder', label: '', date: '2026-01-15' }]);
    // the same instant is 02:00 in New York → nothing due there
    expect(
      schedule.dueNotifications({
        nowMs: utc('2026-01-15T07:00:00Z'),
        tz: 'America/New_York',
        reminders: [morning],
      }),
    ).toEqual([]);
    // 08:00 New York (EST) = 13:00 UTC
    expect(
      schedule.dueNotifications({
        nowMs: utc('2026-01-15T13:00:00Z'),
        tz: 'America/New_York',
        reminders: [morning],
      }),
    ).toHaveLength(1);
  });

  it('sends exactly once per local day when the cron runs every minute', () => {
    const sent = simulate('Europe/Berlin', [morning], '2026-01-15T00:00:00Z', 3 * 24 * 60);
    expect(sent.map((s) => s.at)).toEqual([
      '2026-01-15T07:00:00.000Z',
      '2026-01-16T07:00:00.000Z',
      '2026-01-17T07:00:00.000Z',
    ]);
  });

  it('keeps the local time across the spring-forward DST switch', () => {
    // Berlin switches 2026-03-29 02:00 CET → 03:00 CEST
    const sent = simulate('Europe/Berlin', [morning], '2026-03-28T00:00:00Z', 2 * 24 * 60);
    expect(sent.map((s) => s.at)).toEqual([
      '2026-03-28T07:00:00.000Z', // 08:00 CET
      '2026-03-29T06:00:00.000Z', // 08:00 CEST
    ]);
  });

  it('keeps the local time across the fall-back DST switch', () => {
    // Berlin switches 2026-10-25 03:00 CEST → 02:00 CET
    const sent = simulate('Europe/Berlin', [morning], '2026-10-24T00:00:00Z', 2 * 24 * 60);
    expect(sent.map((s) => s.at)).toEqual([
      '2026-10-24T06:00:00.000Z', // 08:00 CEST
      '2026-10-25T07:00:00.000Z', // 08:00 CET
    ]);
  });

  it('fires a reminder inside the spring-forward gap right after the gap', () => {
    const night: Reminder = { id: 'n', label: 'Nachts', local_time: '02:30', enabled: true };
    const sent = simulate('Europe/Berlin', [night], '2026-03-29T00:00:00Z', 6 * 60);
    // 02:30 does not exist; 01:00 UTC is 03:00 CEST, 30 minutes into the window
    expect(sent).toEqual([
      { at: '2026-03-29T01:00:00.000Z', key: 'reminder:n', date: '2026-03-29' },
    ]);
  });

  it('fires a reminder in the repeated fall-back hour only once', () => {
    const night: Reminder = { id: 'n', label: 'Nachts', local_time: '02:30', enabled: true };
    const sent = simulate('Europe/Berlin', [night], '2026-10-24T22:00:00Z', 8 * 60);
    // 02:30 CEST = 00:30 UTC; the second 02:30 (CET, 01:30 UTC) is skipped
    expect(sent).toEqual([
      { at: '2026-10-25T00:30:00.000Z', key: 'reminder:n', date: '2026-10-25' },
    ]);
  });

  it('handles US DST (different switch dates than Europe)', () => {
    // New York switches 2026-03-08; Berlin is still on CET then
    const sent = simulate('America/New_York', [morning], '2026-03-07T00:00:00Z', 2 * 24 * 60);
    expect(sent.map((s) => s.at)).toEqual([
      '2026-03-07T13:00:00.000Z', // 08:00 EST
      '2026-03-08T12:00:00.000Z', // 08:00 EDT
    ]);
  });

  it('catches up within the window after downtime, but not later', () => {
    const at = (iso: string) =>
      schedule.dueNotifications({ nowMs: utc(iso), tz: 'UTC', reminders: [morning] });
    expect(at('2026-01-15T09:59:00Z')).toHaveLength(1);
    expect(at('2026-01-15T10:00:00Z')).toHaveLength(0);
    expect(schedule.WINDOW_MINUTES).toBe(120);
  });

  it('skips disabled, deleted and invalid reminders', () => {
    const now = utc('2026-01-15T12:30:00Z');
    const reminders: Reminder[] = [
      { id: 'a', label: '', local_time: '12:30', enabled: false },
      { id: 'b', label: '', local_time: '12:30', enabled: true, deleted: true },
      { id: 'd', label: '', local_time: '25:00', enabled: true },
      { id: 'e', label: '', local_time: '12:30', enabled: true },
      { id: 'f', label: 'Nach dem Training', local_time: '12:00', enabled: true },
    ];
    expect(
      schedule.dueNotifications({ nowMs: now, tz: 'UTC', reminders }).map((d) => d.key),
    ).toEqual(['reminder:e', 'reminder:f']);
    expect(
      schedule.dueNotifications({
        nowMs: now,
        tz: 'UTC',
        reminders,
        lastSent: { 'reminder:e': '2026-01-15', 'reminder:f': '2026-01-14' },
      }),
    ).toEqual([
      { key: 'reminder:f', kind: 'reminder', label: 'Nach dem Training', date: '2026-01-15' },
    ]);
  });

  it('allows several reminders at the same time (each its own key)', () => {
    const now = utc('2026-01-15T12:30:00Z');
    const due = schedule.dueNotifications({
      nowMs: now,
      tz: 'UTC',
      reminders: [
        { id: 'x', local_time: '12:30', enabled: true },
        { id: 'y', label: 'Tabletten', local_time: '12:30', enabled: true },
      ],
    });
    expect(due.map((d) => [d.key, d.label])).toEqual([
      ['reminder:x', ''],
      ['reminder:y', 'Tabletten'],
    ]);
  });
});

describe('weekly summary', () => {
  it('is due on Monday from 08:00 local time, once', () => {
    // 2026-12-07 is a Monday; 08:00 Berlin (CET) = 07:00 UTC
    const sent = simulate('Europe/Berlin', [], '2026-12-05T00:00:00Z', 7 * 24 * 60);
    expect(sent).toEqual([{ at: '2026-12-07T07:00:00.000Z', key: 'weekly', date: '2026-12-07' }]);
  });

  it('uses the local weekday, not the UTC one', () => {
    // Monday 08:00 in Auckland (NZDT, +13) is Sunday 19:00 UTC
    const due = schedule.dueNotifications({
      nowMs: utc('2026-12-06T19:00:00Z'),
      tz: 'Pacific/Auckland',
      reminders: [],
    });
    expect(due).toEqual([{ key: 'weekly', kind: 'weekly', date: '2026-12-07' }]);
    // …while it is still Sunday evening in Berlin
    expect(
      schedule.dueNotifications({
        nowMs: utc('2026-12-06T19:00:00Z'),
        tz: 'Europe/Berlin',
        reminders: [],
      }),
    ).toEqual([]);
  });

  it('can be turned off', () => {
    expect(
      schedule.dueNotifications({
        nowMs: utc('2026-12-07T07:00:00Z'),
        tz: 'Europe/Berlin',
        reminders: [],
        weekly: false,
      }),
    ).toEqual([]);
  });

  it('prunes old lastSent entries', () => {
    expect(
      schedule.pruneLastSent(
        { a: '2026-12-01', b: '2026-11-01', weekly: '2026-11-23', bad: 5 as unknown as string },
        '2026-12-07',
        14,
      ),
    ).toEqual({ a: '2026-12-01', weekly: '2026-11-23' });
  });
});

describe('messages', () => {
  it('formats numbers the German way', () => {
    expect(messages.formatInt(1850.4)).toBe('1.850');
    expect(messages.formatInt(999)).toBe('999');
    expect(messages.formatInt(1234567)).toBe('1.234.567');
    expect(messages.formatInt(-2500)).toBe('-2.500');
  });

  it('builds reminders that open Heute, titled by the optional label', () => {
    expect(messages.logReminder('', 'r1')).toEqual({
      title: 'Zeit zum Erfassen',
      body: 'Tippe hier, um dein Essen zu erfassen.',
      url: '/',
      tag: 'reminder-r1',
    });
    expect(messages.logReminder('  Nach dem Training ', 'r2')).toMatchObject({
      title: 'Nach dem Training',
      tag: 'reminder-r2',
    });
  });

  it('builds "Deine Woche" that opens Fortschritt, respecting the no-numbers mode', () => {
    const withNumbers = messages.weeklySummary({
      daysLogged: 5,
      days: 7,
      avgKcal: 1849.6,
      targetKcal: 2000,
      showNumbers: true,
    });
    expect(withNumbers).toEqual({
      title: 'Deine Woche',
      body: 'Ø 1.850 kcal pro Tag (Ziel 2.000). An 5 von 7 Tagen erfasst.',
      url: '/fortschritt',
      tag: 'weekly-summary',
    });
    const noNumbers = messages.weeklySummary({
      daysLogged: 1,
      days: 7,
      avgKcal: 1800,
      targetKcal: 2000,
      showNumbers: false,
    });
    expect(noNumbers.body).toBe('An 1 von 7 Tagen erfasst. Schau dir deinen Wochenrückblick an.');
    expect(noNumbers.body).not.toMatch(/kcal/);
    const empty = messages.weeklySummary({
      daysLogged: 0,
      days: 7,
      avgKcal: 0,
      targetKcal: 2000,
      showNumbers: true,
    });
    expect(empty.body).toMatch(/nichts erfasst/);
  });

  it('has a test message that opens the reminder settings', () => {
    expect(messages.testMessage().url).toBe('/einstellungen/erinnerungen');
  });
});
