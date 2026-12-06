// Push schedule computation (T13): which notifications are due for one subscription right now.
// Pure logic, unit tested in server/tests/push-schedule.test.ts (time zones, DST).
//
// Everything is decided in the subscriber's local wall-clock time:
//   - a meal reminder is due when the local time is in [local_time, local_time + window) and it
//     has not been sent for this local date yet;
//   - the weekly summary ("Deine Woche") is due on Mondays from 08:00 local time (same window).
// This handles DST without special cases: a reminder inside the spring-forward gap fires at the
// first minute after the gap; during the fall-back hour it fires once (deduplicated by date).
//
// `clock(tz, ms)` converts an instant to local parts { date: 'YYYY-MM-DD', minutes, weekday }
// (weekday 1 = Monday … 7 = Sunday). `makeClock()` picks the PocketBase `Timezone` binding when
// running in the JSVM and `Intl` otherwise (Node tests).
// Load inside handlers with: const schedule = require(`${__hooks}/lib/pushSchedule.js`);

/** Minutes after the scheduled time in which a missed notification is still sent. */
const WINDOW_MINUTES = 120;
/** Weekly summary: Monday 08:00 local time. */
const WEEKLY_WEEKDAY = 1;
const WEEKLY_MINUTES = 8 * 60;
const WEEKLY_KEY = 'weekly';
const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'];

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

/** 'HH:MM' → minutes after midnight, or -1 when invalid. */
function parseLocalTime(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Weekday (1 = Monday … 7 = Sunday) of a 'YYYY-MM-DD' calendar date. */
function weekdayOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Adds `days` to a 'YYYY-MM-DD' calendar date. */
function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
}

function partsFromWallClock(y, mo, d, h, mi) {
  const date = y + '-' + pad2(mo) + '-' + pad2(d);
  return { date, minutes: h * 60 + mi, weekday: weekdayOf(date) };
}

/** Local clock based on Intl (Node, browsers). */
function intlClock(tz, ms) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = {};
  for (const p of fmt.formatToParts(new Date(ms))) parts[p.type] = p.value;
  return partsFromWallClock(
    Number(parts.year),
    Number(parts.month),
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
  );
}

/** Local clock based on PocketBase's JSVM bindings (Go time.LoadLocation). */
function pocketbaseClock(tz, ms) {
  const iso = new Date(ms).toISOString().replace('T', ' ');
  const text = new DateTime(iso).time().in(new Timezone(tz)).format('2006-01-02 15:04');
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text);
  if (!m) throw new Error('unexpected time format: ' + text);
  return partsFromWallClock(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

function makeClock() {
  if (typeof Timezone === 'function' && typeof DateTime === 'function') return pocketbaseClock;
  return intlClock;
}

/** Whether `tz` is an IANA zone name the runtime knows (unknown zones would silently be UTC). */
function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || tz === '' || tz.length > 100) return false;
  if (typeof Timezone === 'function') {
    // PocketBase falls back to UTC for unknown names instead of throwing
    return String(new Timezone(tz)) === tz || tz === 'UTC';
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Minutes since `scheduled` (minutes after midnight) if inside the send window, else -1. */
function minutesIntoWindow(localMinutes, scheduled) {
  const diff = localMinutes - scheduled;
  return diff >= 0 && diff < WINDOW_MINUTES ? diff : -1;
}

/**
 * Notifications due for one subscription at `nowMs`.
 * input: {
 *   nowMs, tz,
 *   reminders: [{ id, meal, local_time, enabled, deleted? }],
 *   lastSent: { [key]: 'YYYY-MM-DD' }   (local date each key was last sent)
 *   loggedMeals?: string[]              (meals already logged on the local date → skipped)
 *   weekly?: boolean                    (default true)
 *   clock?: (tz, ms) => parts
 * }
 * Returns [{ key, kind: 'meal' | 'weekly', meal?, date }] — `date` is the local date to store in
 * lastSent after sending.
 */
function dueNotifications(input) {
  const clock = input.clock || makeClock();
  const local = clock(input.tz || 'UTC', input.nowMs);
  const lastSent = input.lastSent || {};
  const logged = input.loggedMeals || [];
  const due = [];

  for (const r of input.reminders || []) {
    if (!r || !r.enabled || r.deleted || MEALS.indexOf(r.meal) < 0) continue;
    const scheduled = parseLocalTime(r.local_time);
    if (scheduled < 0 || minutesIntoWindow(local.minutes, scheduled) < 0) continue;
    const key = 'reminder:' + r.id;
    if (lastSent[key] === local.date) continue;
    if (logged.indexOf(r.meal) >= 0) continue;
    due.push({ key, kind: 'meal', meal: r.meal, date: local.date });
  }

  if (
    input.weekly !== false &&
    local.weekday === WEEKLY_WEEKDAY &&
    minutesIntoWindow(local.minutes, WEEKLY_MINUTES) >= 0 &&
    lastSent[WEEKLY_KEY] !== local.date
  ) {
    due.push({ key: WEEKLY_KEY, kind: 'weekly', date: local.date });
  }
  return due;
}

/**
 * The local week the Monday summary describes: the seven days before `mondayDate`
 * → { from: previous Monday, to: Sunday }.
 */
function previousWeek(mondayDate) {
  return { from: addDays(mondayDate, -7), to: addDays(mondayDate, -1) };
}

/** Removes lastSent entries older than `keepDays` before `today` (keeps the JSON small). */
function pruneLastSent(lastSent, today, keepDays) {
  const cutoff = addDays(today, -(keepDays || 14));
  const out = {};
  for (const key of Object.keys(lastSent || {})) {
    if (typeof lastSent[key] === 'string' && lastSent[key] >= cutoff) out[key] = lastSent[key];
  }
  return out;
}

module.exports = {
  WINDOW_MINUTES,
  WEEKLY_KEY,
  WEEKLY_MINUTES,
  MEALS,
  parseLocalTime,
  weekdayOf,
  addDays,
  intlClock,
  pocketbaseClock,
  makeClock,
  isValidTimeZone,
  dueNotifications,
  previousWeek,
  pruneLastSent,
};
