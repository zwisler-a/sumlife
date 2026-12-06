// Share links (T16, ACC-10): a time-limited, read-only report of a date range (daily intake,
// weight, targets) for someone without an account. The report is built here so the owner's data
// never needs a client-side session.
//
// Pure helpers (validation, day types, report assembly) run in Node unit tests too; functions
// taking `app` use the PocketBase JSVM API.
// Load inside handlers with: const share = require(`${__hooks}/lib/share.js`);

const TOKEN_LENGTH = 32;
const TOKEN_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const MAX_RANGE_DAYS = 366;
const MAX_DAYS_VALID = 365;
const DAY_MS = 86400000;

const ERRORS = {
  invalid_range: 'Bitte wähle einen gültigen Zeitraum (bis höchstens 366 Tage).',
  invalid_validity: 'Die Gültigkeit muss zwischen 1 und 365 Tagen liegen.',
  not_found: 'Dieser Link existiert nicht oder wurde widerrufen.',
  expired: 'Dieser Link ist abgelaufen.',
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function isDate(value) {
  const m = DATE_RE.exec(String(value || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  );
}

function dateMs(date) {
  const m = DATE_RE.exec(date);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(date, days) {
  const t = new Date(dateMs(date) + days * DAY_MS);
  return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
}

function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Validates a create request. Returns { ok: true, value } or { ok: false, code, field }.
 */
function validateCreate(body) {
  const b = body || {};
  const from = String(b.from_date || '');
  const to = String(b.to_date || '');
  if (!isDate(from) || !isDate(to) || from > to) {
    return { ok: false, code: 'invalid_range', field: 'to_date' };
  }
  if ((dateMs(to) - dateMs(from)) / DAY_MS + 1 > MAX_RANGE_DAYS) {
    return { ok: false, code: 'invalid_range', field: 'to_date' };
  }
  const days = Number(b.days_valid);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS_VALID) {
    return { ok: false, code: 'invalid_validity', field: 'days_valid' };
  }
  const tz = typeof b.tz === 'string' ? b.tz.slice(0, 100) : '';
  return { ok: true, value: { from_date: from, to_date: to, days_valid: days, tz: tz } };
}

/** Expiry instant as PocketBase date string (UTC). */
function expiresAt(nowMs, daysValid) {
  return new Date(nowMs + daysValid * DAY_MS).toISOString().replace('T', ' ');
}

function isExpired(expires, nowMs) {
  const ms = Date.parse(String(expires || '').replace(' ', 'T'));
  return !Number.isFinite(ms) || ms <= nowMs;
}

/** Public URL of a share report; `origin` like "https://sumlife.example" (may be empty). */
function shareUrl(origin, token) {
  const base = String(origin || '').replace(/\/+$/, '');
  return base + '/share/' + encodeURIComponent(token);
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

/** Same rule as targetForDate() in @sumlife/shared. */
function targetForDate(targets, date, dayType) {
  let best = null;
  for (const t of targets) {
    if (t.deleted || (t.day_type || 'all') !== dayType || t.valid_from > date) continue;
    if (
      !best ||
      t.valid_from > best.valid_from ||
      (t.valid_from === best.valid_from && num(t.modified_at) > num(best.modified_at))
    ) {
      best = t;
    }
  }
  return best;
}

/** Same rule as resolveDayType() in @sumlife/shared: override → workout → rest. */
function dayTypeFor(date, profile, workoutDates) {
  if (!profile || !profile.training_days) return 'all';
  const o = profile.day_type_overrides && profile.day_type_overrides[date];
  if (o === 'training' || o === 'rest') return o;
  return workoutDates[date] ? 'training' : 'rest';
}

/** Same rule as activityBonusKcal() in @sumlife/shared: active kcal × 0 / 0.5 / 1, rounded. */
const ACTIVITY_FACTORS = { off: 0, half: 0.5, full: 1 };
function activityBonusKcal(activeKcal, adjust) {
  const kcal = typeof activeKcal === 'number' && isFinite(activeKcal) ? activeKcal : 0;
  if (kcal <= 0) return 0;
  const factor = ACTIVITY_FACTORS[adjust === 'half' || adjust === 'full' ? adjust : 'off'];
  return Math.round(kcal * factor);
}

/**
 * Same rule as activityByDate() in @sumlife/shared: one activity day per date, the preferred
 * source (profiles.sources.activity) wins, otherwise the newest. Returns { date: day }.
 */
function activityByDate(days, preferredSource) {
  const out = {};
  for (const day of days || []) {
    if (!day || day.deleted) continue;
    const current = out[day.date];
    if (!current) {
      out[day.date] = day;
      continue;
    }
    if (preferredSource) {
      const a = day.source === preferredSource;
      const b = current.source === preferredSource;
      if (a !== b) {
        if (a) out[day.date] = day;
        continue;
      }
    }
    if (num(day.modified_at) > num(current.modified_at)) out[day.date] = day;
  }
  return out;
}

/**
 * The kcal target of each date as Heute shows it (INT-4, NUT-9): the target version valid on the
 * date, of the date's day type when training days are on (fallback: general), plus the activity
 * bonus per profiles.activity_adjust. input: { dates, targets, profile, workoutDates
 * ({ date: true }), activityDays }. Returns { date: kcal | null } (null = no target).
 */
function dayTargetsKcal(input) {
  const targets = (input.targets || []).filter((t) => t && !t.deleted);
  const profile = input.profile && !input.profile.deleted ? input.profile : null;
  const adjust = profile ? profile.activity_adjust : 'off';
  const sources = (profile && profile.sources) || {};
  const activity = activityByDate(input.activityDays, sources.activity);
  const out = {};
  for (const date of input.dates) {
    const dayType = dayTypeFor(date, profile, input.workoutDates || {});
    const target =
      (dayType !== 'all' && targetForDate(targets, date, dayType)) ||
      targetForDate(targets, date, 'all');
    if (!target) {
      out[date] = null;
      continue;
    }
    const day = activity[date];
    out[date] = num(target.kcal) + activityBonusKcal(day ? num(day.active_kcal) : 0, adjust);
  }
  return out;
}

/**
 * Average target over `dates` (logged days) that have one, as weeklySummary() in @sumlife/shared
 * does; 0 without any target.
 */
function averageTargetKcal(dates, targetsByDate) {
  let sum = 0;
  let count = 0;
  for (const d of dates) {
    const kcal = targetsByDate[d];
    if (kcal === null || kcal === undefined) continue;
    sum += kcal;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

function targetValues(t) {
  return {
    kcal: num(t.kcal),
    protein_g: num(t.protein_g),
    carbs_g: num(t.carbs_g),
    fat_g: num(t.fat_g),
    fibre_g: num(t.fibre_g),
  };
}

/**
 * Assembles the report document (shape: shareReportSchema in @sumlife/shared).
 * input: { link: {from_date,to_date,expires_at}, ownerName, entries, weights, targets, workouts,
 *          profile, now (ms), localDate: (ms) => 'YYYY-MM-DD', localTime?: (ms) => 'HH:MM' }
 * Records are plain objects; deleted ones are ignored.
 */
function buildReport(input) {
  const from = input.link.from_date;
  const to = input.link.to_date;
  const localDate = input.localDate;
  const localTime = input.localTime || (() => '');
  const live = (list) => (list || []).filter((r) => r && !r.deleted);

  const workoutDates = {};
  for (const w of live(input.workouts)) workoutDates[localDate(num(w.start))] = true;

  const byDate = {};
  for (const e of live(input.entries)) {
    if (e.date < from || e.date > to) continue;
    (byDate[e.date] = byDate[e.date] || []).push(e);
  }
  const targets = live(input.targets);
  const profile = input.profile && !input.profile.deleted ? input.profile : null;

  const days = dateRange(from, to).map((date) => {
    const entries = (byDate[date] || [])
      .slice()
      .sort((a, b) => num(a.logged_at) - num(b.logged_at));
    const sum = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, sugar_g: 0, salt_g: 0 };
    for (const e of entries) {
      const n = e.nutrients || {};
      for (const k of Object.keys(sum)) sum[k] += num(n[k]);
    }
    for (const k of Object.keys(sum)) sum[k] = round1(sum[k]);
    const dayType = dayTypeFor(date, profile, workoutDates);
    const target =
      (dayType !== 'all' && targetForDate(targets, date, dayType)) ||
      targetForDate(targets, date, 'all');
    return {
      date: date,
      day_type: dayType,
      nutrients: sum,
      target: target ? targetValues(target) : null,
      entries: entries.map((e) => ({
        time: num(e.logged_at) > 0 ? localTime(num(e.logged_at)) : '',
        name: String(e.name || ''),
        quantity: num(e.quantity),
        unit: String(e.unit || ''),
        grams: round1(num(e.grams)),
        kcal: Math.round(num((e.nutrients || {}).kcal)),
      })),
    };
  });

  const weights = live(input.weights)
    .filter((w) => {
      const d = localDate(num(w.measured_at));
      return d >= from && d <= to;
    })
    .sort((a, b) => num(a.measured_at) - num(b.measured_at))
    .map((w) => ({
      measured_at: num(w.measured_at),
      weight_kg: num(w.weight_kg),
      body_fat_pct: num(w.body_fat_pct),
    }));

  // target versions relevant to the range: per day type the one valid at `from`, plus later ones
  const relevant = [];
  const types = ['all', 'training', 'rest'];
  for (const type of types) {
    const atStart = targetForDate(targets, from, type);
    if (atStart) relevant.push(atStart);
    for (const t of targets) {
      if ((t.day_type || 'all') === type && t.valid_from > from && t.valid_from <= to) {
        relevant.push(t);
      }
    }
  }
  relevant.sort((a, b) =>
    a.valid_from === b.valid_from
      ? types.indexOf(a.day_type || 'all') - types.indexOf(b.day_type || 'all')
      : a.valid_from < b.valid_from
        ? -1
        : 1,
  );

  return {
    owner_name: String(input.ownerName || ''),
    from_date: from,
    to_date: to,
    expires_at: String(input.link.expires_at || ''),
    generated_at: new Date(input.now).toISOString(),
    days: days,
    weights: weights,
    targets: relevant.map((t) =>
      Object.assign({ valid_from: t.valid_from, day_type: t.day_type || 'all' }, targetValues(t)),
    ),
  };
}

// ---------------------------------------------------------------- PocketBase access

function plain(record) {
  return JSON.parse(JSON.stringify(record));
}

function list(app, collection, filter, params) {
  return app.findRecordsByFilter(collection, filter, '', 0, 0, params).map(plain);
}

/** Loads the owner's records needed for a link and builds the report. */
function reportForLink(app, link, nowMs) {
  const schedule = require(`${__hooks}/lib/pushSchedule.js`);
  const owner = link.getString('owner');
  const from = link.getString('from_date');
  const to = link.getString('to_date');
  let tz = link.getString('tz');
  if (!schedule.isValidTimeZone(tz)) tz = 'UTC';
  const clock = schedule.makeClock();
  // instants are pre-filtered with a margin of two days for any time zone offset
  const fromMs = dateMs(from) - 2 * DAY_MS;
  const toMs = dateMs(to) + 3 * DAY_MS;
  const params = { o: owner, from: from, to: to, fromMs: fromMs, toMs: toMs };
  let ownerName = '';
  try {
    ownerName = app.findRecordById('users', owner).getString('name');
  } catch {
    // user gone: the link is removed with the account anyway
  }
  const profiles = list(app, 'profiles', 'owner = {:o} && deleted = false', params);
  profiles.sort((a, b) => num(b.modified_at) - num(a.modified_at));
  return buildReport({
    link: { from_date: from, to_date: to, expires_at: link.getString('expires_at') },
    ownerName: ownerName,
    entries: list(
      app,
      'log_entries',
      'owner = {:o} && deleted = false && date >= {:from} && date <= {:to}',
      params,
    ),
    weights: list(
      app,
      'weight_entries',
      'owner = {:o} && deleted = false && measured_at >= {:fromMs} && measured_at <= {:toMs}',
      params,
    ),
    workouts: list(
      app,
      'workouts',
      'owner = {:o} && deleted = false && start >= {:fromMs} && start <= {:toMs}',
      params,
    ),
    targets: list(app, 'targets', 'owner = {:o} && deleted = false && valid_from <= {:to}', params),
    profile: profiles[0] || null,
    now: nowMs,
    localDate: (ms) => clock(tz, ms).date,
    localTime: (ms) => {
      const m = clock(tz, ms).minutes;
      return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
    },
  });
}

module.exports = {
  TOKEN_LENGTH,
  TOKEN_ALPHABET,
  MAX_RANGE_DAYS,
  MAX_DAYS_VALID,
  ERRORS,
  validateCreate,
  expiresAt,
  isExpired,
  shareUrl,
  targetForDate,
  dayTypeFor,
  activityBonusKcal,
  activityByDate,
  dayTargetsKcal,
  averageTargetKcal,
  buildReport,
  reportForLink,
};
