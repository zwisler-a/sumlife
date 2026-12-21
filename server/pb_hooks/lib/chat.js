/// <reference path="../../pb_data/types.d.ts" />
// Chat assistant (ADR-0076): POST /api/sumlife/ai/chat { messages, today, tz } →
// { reply, proposals }. Gemini answers with function calling: read tools run here against the
// user's own records (scoped by owner); "propose_*" tools never write — they return proposals
// (log entries, weights, corrections) that the client shows for confirmation and saves locally.
// The conversation lives on the client; the server is stateless and logs no message text.

const MAX_MESSAGES = 30;
const MAX_MESSAGE_CHARS = 2000;
const MAX_TOOL_ROUNDS = 5;
const MAX_RANGE_DAYS = 92;
const MAX_WEIGHT_DAYS = 366;
const MAX_PROPOSALS = 5;
/**
 * Total time for one chat answer (all tool rounds and retries). Proxies and the app give up
 * around 60–100 s; a late answer is worse than a short one (ADR-0077).
 */
const CHAT_BUDGET_MS = 70000;
/**
 * Per-call HTTP timeout inside the budget. A slow call gets most of the budget instead of being
 * cut off and retried (ADR-0078).
 */
const CHAT_CALL_TIMEOUT_SECONDS = 55;
/**
 * The chat thinks less than photo/text analysis: it mostly picks tools and phrases results, and
 * every round costs time. Models without "minimal" (400) fall back to "low" (ADR-0078).
 */
const DEFAULT_CHAT_THINKING_LEVEL = 'minimal';
const FALLBACK_THINKING_LEVEL = 'low';
/** Below this remaining time the model must answer without further tool calls. */
const FINAL_ROUND_MS = 25000;
const DAY_MS = 86400000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** Loads a sibling lib in the JSVM (__hooks) and in Node tests (relative path). */
function lib(name) {
  if (typeof __hooks !== 'undefined') return require(`${__hooks}/lib/${name}`);
  return require('./' + name);
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function isDate(value) {
  const m = typeof value === 'string' ? DATE_RE.exec(value) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCDate() === Number(m[3]) && d.getUTCMonth() === Number(m[2]) - 1;
}

function dateMs(date) {
  const m = DATE_RE.exec(date);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(date, days) {
  const t = new Date(dateMs(date) + days * DAY_MS);
  return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
}

function daysBetween(from, to) {
  return Math.round((dateMs(to) - dateMs(from)) / DAY_MS);
}

/** Monday = 0 … Sunday = 6 */
function weekdayIndex(date) {
  return (new Date(dateMs(date)).getUTCDay() + 6) % 7;
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

function round1(v) {
  return Math.round(num(v) * 10) / 10;
}

// ---------------------------------------------------------------- request validation

const ERRORS = {
  invalid: 'Die Nachricht ist ungültig.',
  empty: 'Bitte schreib eine Nachricht.',
  too_long: 'Die Nachricht ist zu lang (höchstens 2000 Zeichen).',
};

/**
 * Validates { messages: [{ role: 'user'|'assistant', text }], today: 'YYYY-MM-DD', tz }.
 * Keeps the last MAX_MESSAGES messages; the last one must be the user's.
 */
function validateChatRequest(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages)) {
    return { ok: false, code: 'invalid' };
  }
  const messages = [];
  for (const m of body.messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.text !== 'string') {
      return { ok: false, code: 'invalid' };
    }
    const text = m.text.trim();
    if (text.length > MAX_MESSAGE_CHARS) return { ok: false, code: 'too_long' };
    if (text) messages.push({ role: m.role, text: text });
  }
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') return { ok: false, code: 'empty' };
  if (!isDate(body.today)) return { ok: false, code: 'invalid' };
  const tz = typeof body.tz === 'string' ? body.tz.slice(0, 100) : '';
  return {
    ok: true,
    value: { messages: messages.slice(-MAX_MESSAGES), today: body.today, tz: tz },
  };
}

// ---------------------------------------------------------------- prompt & tools

/** Prompt lines shared by both providers: role, language and the current date/time. */
function introLines(context) {
  return [
    'Du bist der Assistent der Ernährungs-App Sumlife. Du hilfst einer Person, ihre Ernährung, ' +
      'ihr Training und ihr Gewicht zu verstehen und Mahlzeiten einzutragen.',
    'Antworte immer auf Deutsch, freundlich, kurz und konkret (meist 2–6 Sätze oder eine kurze ' +
      'Liste). Duze die Person.',
    'Heute ist ' +
      WEEKDAYS[weekdayIndex(context.today)] +
      ', der ' +
      context.today +
      (context.time ? ', ' + context.time + ' Uhr' : '') +
      '. Rechne relative Angaben wie „gestern“ oder „letzte Woche“ selbst in Daten um ' +
      '(Wochen beginnen am Montag).',
  ];
}

const SETTINGS_LINE =
  'Andere Einstellungen (Erinnerungen, Anzeige, Konto) änderst du nicht selbst. Sag, wo sie in ' +
  'der App zu finden sind (Einstellungen → Erinnerungen usw.). Trainings trägst du nicht ein; ' +
  'sie kommen aus Health Connect.';
/** How to change goal settings and daily targets (both providers; tool/JSON name appended). */
const TARGETS_LINE =
  'Ziele: Will die Person ihr Ziel (abnehmen/halten/zunehmen/ausgewogener essen), das Tempo, ' +
  'das Zielgewicht, ihre Aktivität oder ihre Tagesziele (kcal, Eiweiß, Kohlenhydrate, Fett, ' +
  'Ballaststoffe) ändern, schlag genau die genannten Änderungen vor; alles andere bleibt. ' +
  'Ändern sich nur die kcal, passe Eiweiß, Kohlenhydrate und Fett so an, dass sie zusammen ' +
  'etwa die kcal ergeben (4/4/9 kcal pro g), außer die Person nennt eigene Werte. Rate von ' +
  'weniger als 1200 kcal (Frauen) bzw. 1500 kcal (Männer) ab.';
const HEALTH_LINE =
  'Du stellst keine Diagnosen. Bei Beschwerden, Essstörungen oder Krankheiten empfiehl ' +
  'ärztlichen Rat oder eine Ernährungsfachkraft.';
const FORMAT_LINE =
  'Formatierung: einfache Absätze, Listen mit „- “, **fett** nur sparsam. Keine Tabellen, ' +
  'keine Überschriften.';
const NO_NUMBERS_LINE =
  'WICHTIG: Die Person hat „Keine Zahlen“ eingestellt. Nenne keine Kalorien, Nährwerte, ' +
  'Gramm-Zahlen zu Nährstoffen oder Gewichtszahlen. Beschreibe qualitativ (z. B. „viel ' +
  'Gemüse“, „eher wenig Eiweiß“).';

/** System instruction with the current date/time and the user's "Keine Zahlen" setting. */
function buildSystemPrompt(context) {
  const lines = introLines(context).concat([
    'Nimm Daten aus den mitgeschickten aktuellen Daten oder lies sie mit den Werkzeugen, statt zu raten. Erfinde keine Einträge, Werte oder ' +
      'Trainings. Wenn Daten fehlen, sag das.',
    'Einträge: Wenn die Person etwas gegessen hat oder eintragen möchte, rufe ' +
      'propose_log_entries auf (eine Position pro Lebensmittel, Menge in Gramm bzw. ml, ' +
      'realistische Nährwerte pro 100 g für in Deutschland übliche Lebensmittel). ' +
      'Gespeichert wird erst, wenn die Person die Vorschau bestätigt — sag ihr das kurz.',
    'Bewertungen: Vergleiche mit den Zielen der Person (get_profile), nenne Durchschnitte und ' +
      'Auffälligkeiten und gib ein bis drei konkrete, alltagstaugliche Tipps.',
    'Training: Nutze get_activity für Schritte, aktive Kalorien und Trainingseinheiten.',
    'Gewicht: Nennt die Person ihr Gewicht („ich wiege heute 81,5“), rufe propose_weight auf.',
    'Korrekturen: Will die Person Einträge löschen oder eine Menge ändern, hol die ids mit ' +
      'get_day und rufe propose_delete_entries bzw. propose_update_entries auf.',
    TARGETS_LINE + ' Rufe dafür propose_targets auf.',
    'Arbeite zügig: Rufe alle Werkzeuge, die du brauchst, möglichst gleichzeitig in einem ' +
      'Schritt auf. Frag nur nach, wenn eine Angabe wirklich fehlt.',
    SETTINGS_LINE,
    HEALTH_LINE,
    FORMAT_LINE,
  ]);
  lines.push(
    'Vorschläge: Wenn du ein propose_-Werkzeug aufrufst, schreib deine Antwort im selben ' +
      'Schritt als Text dazu. Danach bekommst du keine weitere Runde.',
  );
  if (context.snapshot) {
    lines.push(
      'Aktuelle Daten der Person (JSON, gerade gelesen). Beantworte Fragen zu heute, den letzten ' +
        '7 Tagen, Aktivität, Gewicht und Profil direkt damit, ohne Werkzeuge. Nutze ' +
        'Werkzeuge nur für andere Tage oder Zeiträume, die Lebensmittelsuche und Vorschläge. ' +
        'Einträge von heute (mit id) stehen unter heute.entries.\n' +
        JSON.stringify(context.snapshot),
    );
  }
  if (context.noNumbers) lines.push(NO_NUMBERS_LINE);
  return lines.join('\n\n');
}

function dateParam(description) {
  return { type: 'STRING', description: description + ' (Format JJJJ-MM-TT)' };
}

function nutrientsParam() {
  return lib('gemini.js').nutrientsSchemaFor(false);
}

function foodItemsParam(gramsDescription) {
  return {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        name_de: { type: 'STRING', description: 'Deutscher Lebensmittelname' },
        grams: { type: 'NUMBER', description: gramsDescription },
        confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
        nutrients_per_100: nutrientsParam(),
      },
      required: ['name_de', 'grams', 'nutrients_per_100'],
    },
  };
}

function toolDeclarations() {
  return [
    {
      name: 'get_day',
      description:
        'Alle Einträge eines Tages mit Uhrzeit, Menge und Nährwerten, die Tagessumme, das ' +
        'Tagesziel und die Aktivität des Tages.',
      parameters: {
        type: 'OBJECT',
        properties: { date: dateParam('Datum') },
        required: ['date'],
      },
    },
    {
      name: 'get_nutrition_summary',
      description:
        'Nährwert-Summen pro Tag (kcal, Eiweiß, Kohlenhydrate, Fett, Ballaststoffe, Zucker, ' +
        'Salz) mit Tagesziel sowie Durchschnitte über die Tage mit Einträgen. Höchstens 92 Tage.',
      parameters: {
        type: 'OBJECT',
        properties: { from_date: dateParam('Erster Tag'), to_date: dateParam('Letzter Tag') },
        required: ['from_date', 'to_date'],
      },
    },
    {
      name: 'get_activity',
      description:
        'Schritte, aktive und gesamte Kalorien pro Tag sowie Trainingseinheiten (Art, Dauer, ' +
        'Kalorien, Strecke) aus Health Connect. Höchstens 92 Tage.',
      parameters: {
        type: 'OBJECT',
        properties: { from_date: dateParam('Erster Tag'), to_date: dateParam('Letzter Tag') },
        required: ['from_date', 'to_date'],
      },
    },
    {
      name: 'get_weight',
      description: 'Gewichtsmessungen (kg, ggf. Körperfett in %) im Zeitraum. Höchstens 366 Tage.',
      parameters: {
        type: 'OBJECT',
        properties: { from_date: dateParam('Erster Tag'), to_date: dateParam('Letzter Tag') },
        required: ['from_date', 'to_date'],
      },
    },
    {
      name: 'get_profile',
      description:
        'Ziel (abnehmen/halten/zunehmen), Zielgewicht, aktuelle Tagesziele (kcal und Makros, ' +
        'ggf. getrennt für Trainings- und Ruhetage) und ob aktive Kalorien das Ziel erhöhen.',
      parameters: { type: 'OBJECT', properties: {} },
    },
    {
      name: 'search_foods',
      description:
        'Sucht Lebensmittel in der Datenbank (eigene und Katalog) mit Nährwerten pro 100 g.',
      parameters: {
        type: 'OBJECT',
        properties: { query: { type: 'STRING', description: 'Suchbegriff, z. B. "Magerquark"' } },
        required: ['query'],
      },
    },
    {
      name: 'propose_log_entries',
      description:
        'Schlägt Tagebuch-Einträge vor (z. B. „ich hatte gerade …“). Speichert NICHT: die ' +
        'Person sieht eine Vorschau, kann sie bearbeiten und bestätigt selbst.',
      parameters: {
        type: 'OBJECT',
        properties: {
          date: dateParam('Tag der Mahlzeit, Standard heute'),
          time: { type: 'STRING', description: 'Uhrzeit HH:MM, Standard jetzt' },
          items: foodItemsParam('Gegessene Menge in g (Getränke in ml)'),
        },
        required: ['items'],
      },
    },
    {
      name: 'propose_weight',
      description: 'Schlägt eine Gewichtsmessung zum Eintragen vor. Speichert NICHT.',
      parameters: {
        type: 'OBJECT',
        properties: {
          weight_kg: { type: 'NUMBER', description: 'Gewicht in kg' },
          date: dateParam('Tag der Messung, Standard heute'),
          time: { type: 'STRING', description: 'Uhrzeit HH:MM, Standard jetzt' },
        },
        required: ['weight_kg'],
      },
    },
    {
      name: 'propose_delete_entries',
      description:
        'Schlägt vor, Einträge eines Tages zu löschen (ids aus get_day). Löscht NICHT: die ' +
        'Person bestätigt selbst.',
      parameters: {
        type: 'OBJECT',
        properties: {
          date: dateParam('Tag der Einträge'),
          entry_ids: { type: 'ARRAY', items: { type: 'STRING' }, description: 'ids aus get_day' },
        },
        required: ['date', 'entry_ids'],
      },
    },
    {
      name: 'propose_update_entries',
      description:
        'Schlägt neue Mengen für Einträge eines Tages vor (ids aus get_day); die Nährwerte ' +
        'werden anteilig angepasst. Ändert NICHT: die Person bestätigt selbst.',
      parameters: {
        type: 'OBJECT',
        properties: {
          date: dateParam('Tag der Einträge'),
          changes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                entry_id: { type: 'STRING' },
                grams: { type: 'NUMBER', description: 'Neue Menge in g bzw. ml' },
              },
              required: ['entry_id', 'grams'],
            },
          },
        },
        required: ['date', 'changes'],
      },
    },
    {
      name: 'propose_targets',
      description:
        'Schlägt neue Ziel-Einstellungen vor: Ziel, Tempo, Zielgewicht, Aktivität und/oder ' +
        'allgemeine Tagesziele (gelten ab heute). Nur angegebene Werte ändern sich. Speichert ' +
        'NICHT: die Person bestätigt selbst.',
      parameters: {
        type: 'OBJECT',
        properties: {
          goal: { type: 'STRING', enum: GOALS, description: 'balanced = ausgewogener essen' },
          pace_kg_week: {
            type: 'NUMBER',
            description: 'kg pro Woche (0,25–1), nur bei lose/gain',
          },
          target_weight_kg: { type: 'NUMBER', description: 'Zielgewicht in kg, 0 = keins' },
          activity_level: { type: 'STRING', enum: ACTIVITY_LEVELS },
          kcal: { type: 'NUMBER', description: 'kcal pro Tag (800–6000)' },
          protein_g: { type: 'NUMBER', description: 'Eiweiß in g pro Tag' },
          carbs_g: { type: 'NUMBER', description: 'Kohlenhydrate in g pro Tag' },
          fat_g: { type: 'NUMBER', description: 'Fett in g pro Tag' },
          fibre_g: { type: 'NUMBER', description: 'Ballaststoffe in g pro Tag' },
        },
      },
    },
  ];
}

// ---------------------------------------------------------------- tool execution

/** Validates and clamps a date range from tool args; defaults to the last 7 days. */
function rangeArgs(args, today, maxDays) {
  let to = args && isDate(args.to_date) ? args.to_date : today;
  let from = args && isDate(args.from_date) ? args.from_date : addDays(to, -6);
  if (from > to) {
    const t = from;
    from = to;
    to = t;
  }
  let note = '';
  if (daysBetween(from, to) + 1 > maxDays) {
    from = addDays(to, -(maxDays - 1));
    note = 'Zeitraum auf ' + maxDays + ' Tage gekürzt.';
  }
  return { from: from, to: to, note: note };
}

function macroTotals(n) {
  return {
    kcal: Math.round(num(n.kcal)),
    protein_g: round1(n.protein_g),
    carbs_g: round1(n.carbs_g),
    fat_g: round1(n.fat_g),
    fibre_g: round1(n.fibre_g),
    sugar_g: round1(n.sugar_g),
    salt_g: round1(n.salt_g),
  };
}

function reportFor(ctx, from, to) {
  const share = lib('share.js');
  const fromMs = dateMs(from) - 2 * DAY_MS;
  const toMs = dateMs(to) + 3 * DAY_MS;
  return share.buildReport({
    link: { from_date: from, to_date: to, expires_at: '' },
    ownerName: '',
    entries: ctx.load.entries(from, to),
    weights: [],
    workouts: ctx.load.workouts(fromMs, toMs),
    targets: ctx.load.targets(to),
    profile: ctx.load.profile(),
    now: ctx.nowMs,
    localDate: ctx.localDate,
    localTime: ctx.localTime,
  });
}

/** kcal targets per date incl. the activity bonus, as Heute shows them. */
function kcalTargets(ctx, from, to) {
  const share = lib('share.js');
  const dates = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const workoutDates = {};
  for (const w of ctx.load.workouts(dateMs(from) - 2 * DAY_MS, dateMs(to) + 3 * DAY_MS)) {
    if (!w.deleted) workoutDates[ctx.localDate(num(w.start))] = true;
  }
  return share.dayTargetsKcal({
    dates: dates,
    targets: ctx.load.targets(to),
    profile: ctx.load.profile(),
    workoutDates: workoutDates,
    activityDays: ctx.load.activityDays(from, to),
  });
}

function activityFor(ctx, from, to) {
  const share = lib('share.js');
  const profile = ctx.load.profile();
  const preferred = profile && profile.sources ? profile.sources.activity : '';
  const byDate = share.activityByDate(ctx.load.activityDays(from, to), preferred);
  const days = Object.keys(byDate)
    .filter((d) => d >= from && d <= to)
    .sort()
    .map((d) => ({
      date: d,
      steps: num(byDate[d].steps),
      active_kcal: Math.round(num(byDate[d].active_kcal)),
      total_kcal: Math.round(num(byDate[d].total_kcal)),
    }));
  const workouts = ctx.load
    .workouts(dateMs(from) - 2 * DAY_MS, dateMs(to) + 3 * DAY_MS)
    .filter((w) => !w.deleted)
    .map((w) => ({ w: w, date: ctx.localDate(num(w.start)) }))
    .filter((x) => x.date >= from && x.date <= to)
    .sort((a, b) => num(a.w.start) - num(b.w.start))
    .map((x) => ({
      date: x.date,
      time: ctx.localTime(num(x.w.start)),
      type: String(x.w.type || 'other'),
      minutes: Math.max(0, Math.round((num(x.w.end) - num(x.w.start)) / 60000)),
      kcal: Math.round(num(x.w.kcal)),
      distance_km: round1(num(x.w.distance_m) / 1000),
    }));
  return { days: days, workouts: workouts };
}

/**
 * Tool args as validateFoodsResult expects them: the model sometimes omits secondary nutrients;
 * a proposal is still useful with 0 there (the user reviews it), so only kcal and macros must be
 * present.
 */
function foodItemsArg(items, defaults) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    const raw = Object.assign({}, defaults || {}, item || {});
    const n = Object.assign({}, raw.nutrients_per_100 || {});
    for (const k of ['sugar_g', 'sat_fat_g', 'fibre_g', 'salt_g']) {
      if (n[k] === undefined || n[k] === null || n[k] === '') n[k] = 0;
    }
    raw.nutrients_per_100 = n;
    return raw;
  });
}

const TOOLS = {
  get_day(args, ctx) {
    const date = args && isDate(args.date) ? args.date : ctx.today;
    const report = reportFor(ctx, date, date);
    const day = report.days[0];
    const targets = kcalTargets(ctx, date, date);
    const activity = activityFor(ctx, date, date);
    const entries = ctx.load
      .entries(date, date)
      .filter((e) => !e.deleted)
      .sort((a, b) => num(a.logged_at) - num(b.logged_at))
      .map((e) => {
        const n = e.nutrients || {};
        return {
          id: String(e.id),
          time: ctx.localTime(num(e.logged_at)),
          name: String(e.name || ''),
          grams: round1(num(e.grams)),
          kcal: Math.round(num(n.kcal)),
          protein_g: round1(n.protein_g),
          carbs_g: round1(n.carbs_g),
          fat_g: round1(n.fat_g),
        };
      });
    return {
      date: date,
      entries: entries,
      totals: macroTotals(day.nutrients),
      target: day.target,
      target_kcal_incl_activity: targets[date],
      activity: activity.days[0] || null,
      workouts: activity.workouts,
    };
  },

  get_nutrition_summary(args, ctx) {
    const range = rangeArgs(args, ctx.today, MAX_RANGE_DAYS);
    const report = reportFor(ctx, range.from, range.to);
    const targets = kcalTargets(ctx, range.from, range.to);
    const days = report.days.map((d) => {
      const out = Object.assign(
        { date: d.date, entries: d.entries.length },
        macroTotals(d.nutrients),
      );
      out.target_kcal = targets[d.date];
      if (d.target) out.target_protein_g = d.target.protein_g;
      return out;
    });
    const logged = days.filter((d) => d.entries > 0);
    const average = {};
    if (logged.length > 0) {
      for (const k of ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g', 'sugar_g', 'salt_g']) {
        average[k] = round1(logged.reduce((s, d) => s + d[k], 0) / logged.length);
      }
      const withTarget = logged.filter((d) => typeof d.target_kcal === 'number');
      if (withTarget.length > 0) {
        average.target_kcal = Math.round(
          withTarget.reduce((s, d) => s + d.target_kcal, 0) / withTarget.length,
        );
      }
    }
    const result = {
      from_date: range.from,
      to_date: range.to,
      days_total: days.length,
      days_with_entries: logged.length,
      average_per_logged_day: average,
      days: days,
    };
    if (range.note) result.note = range.note;
    return result;
  },

  get_activity(args, ctx) {
    const range = rangeArgs(args, ctx.today, MAX_RANGE_DAYS);
    const activity = activityFor(ctx, range.from, range.to);
    const steps = activity.days.map((d) => d.steps);
    const result = {
      from_date: range.from,
      to_date: range.to,
      days: activity.days,
      workouts: activity.workouts,
      totals: {
        workouts: activity.workouts.length,
        workout_minutes: activity.workouts.reduce((s, w) => s + w.minutes, 0),
        active_kcal: activity.days.reduce((s, d) => s + d.active_kcal, 0),
        average_steps: steps.length
          ? Math.round(steps.reduce((s, v) => s + v, 0) / steps.length)
          : 0,
      },
    };
    if (range.note) result.note = range.note;
    return result;
  },

  get_weight(args, ctx) {
    const range = rangeArgs(args, ctx.today, MAX_WEIGHT_DAYS);
    const fromMs = dateMs(range.from) - DAY_MS;
    const toMs = dateMs(range.to) + 2 * DAY_MS;
    const weights = ctx.load
      .weights(fromMs, toMs)
      .filter((w) => !w.deleted)
      .map((w) => ({ w: w, date: ctx.localDate(num(w.measured_at)) }))
      .filter((x) => x.date >= range.from && x.date <= range.to)
      .sort((a, b) => num(a.w.measured_at) - num(b.w.measured_at))
      .map((x) => {
        const out = { date: x.date, weight_kg: round1(x.w.weight_kg) };
        if (num(x.w.body_fat_pct) > 0) out.body_fat_pct = round1(x.w.body_fat_pct);
        return out;
      });
    const result = { from_date: range.from, to_date: range.to, measurements: weights };
    if (weights.length >= 2) {
      result.change_kg = round1(weights[weights.length - 1].weight_kg - weights[0].weight_kg);
    }
    if (range.note) result.note = range.note;
    return result;
  },

  get_profile(args, ctx) {
    const share = lib('share.js');
    const p = ctx.load.profile() || {};
    const targets = ctx.load.targets(ctx.today);
    const current = {};
    for (const type of ['all', 'training', 'rest']) {
      const t = share.targetForDate(targets, ctx.today, type);
      if (t) {
        current[type] = {
          valid_from: t.valid_from,
          kcal: num(t.kcal),
          protein_g: num(t.protein_g),
          carbs_g: num(t.carbs_g),
          fat_g: num(t.fat_g),
          fibre_g: num(t.fibre_g),
        };
      }
    }
    return {
      goal: p.goal || 'unbekannt',
      target_weight_kg: num(p.target_weight_kg) || null,
      pace_kg_week: num(p.pace_kg_week) || null,
      activity_level: p.activity || null,
      training_days_separate: !!p.training_days,
      activity_adjust: p.activity_adjust || 'off',
      diet_prefs: Array.isArray(p.diet_prefs) ? p.diet_prefs : [],
      targets: current,
    };
  },

  search_foods(args, ctx) {
    const query = args && typeof args.query === 'string' ? args.query.trim().slice(0, 100) : '';
    if (!query) return { error: 'Suchbegriff fehlt' };
    return {
      foods: ctx.load.searchFoods(query).map((f) => {
        const n = f.nutrients_per_100 || {};
        return {
          name: String(f.name_de || '') + (f.brand ? ' (' + f.brand + ')' : ''),
          per_100: macroTotals(n),
          unit: f.base_unit === 'ml' ? 'ml' : 'g',
        };
      }),
    };
  },

  propose_log_entries(args, ctx) {
    if (ctx.proposals.length >= MAX_PROPOSALS) return { error: 'Zu viele Vorschläge auf einmal.' };
    const gemini = lib('gemini.js');
    const checked = gemini.validateFoodsResult({ items: foodItemsArg(args && args.items) });
    if (!checked.ok || checked.value.items.length === 0) {
      return { error: 'Keine gültigen Lebensmittel: ' + (checked.error || 'Liste leer') };
    }
    const items = ctx.matchItems(checked.value.items);
    const when = proposalWhen(args, ctx);
    const date = when.date;
    const time = when.time;
    ctx.proposals.push({ type: 'log', date: date, time: time, items: items });
    const kcal = items.reduce((s, i) => s + (num(i.nutrients_per_100.kcal) * i.grams) / 100, 0);
    return {
      status: 'Vorschau angezeigt, noch NICHT gespeichert. Die Person prüft und bestätigt sie.',
      date: date,
      time: time,
      items: items.length,
      kcal_total: Math.round(kcal),
    };
  },
};

/** Date and time args of a proposal: nearby days only, a typo must not land years away. */
function proposalWhen(args, ctx) {
  let date = args && isDate(args.date) ? args.date : ctx.today;
  if (Math.abs(daysBetween(ctx.today, date)) > 31) date = ctx.today;
  const time = args && TIME_RE.test(String(args.time || '')) ? args.time : ctx.time;
  return { date: date, time: time };
}

/** The day's (not deleted) entries with the given ids, in the given order. */
function entriesByIds(ctx, date, ids) {
  const byId = {};
  for (const e of ctx.load.entries(date, date)) if (!e.deleted) byId[String(e.id)] = e;
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const e = byId[String(id)];
    if (e && out.indexOf(e) < 0) out.push(e);
  }
  return out;
}

function entrySummary(e, ctx) {
  return {
    id: String(e.id),
    name: String(e.name || ''),
    time: ctx.localTime(num(e.logged_at)),
    grams: round1(num(e.grams)),
    kcal: Math.round(num((e.nutrients || {}).kcal)),
  };
}

const PREVIEW_STATUS = 'Vorschau angezeigt, noch NICHT gespeichert. Die Person bestätigt selbst.';

TOOLS.propose_weight = function (args, ctx) {
  if (ctx.proposals.length >= MAX_PROPOSALS) return { error: 'Zu viele Vorschläge auf einmal.' };
  const kg = round1(num(Number(args.weight_kg)));
  if (!(kg >= 20 && kg <= 400)) return { error: 'Gewicht muss zwischen 20 und 400 kg liegen' };
  const when = proposalWhen(args, ctx);
  ctx.proposals.push({ type: 'weight', date: when.date, time: when.time, weight_kg: kg });
  return { status: PREVIEW_STATUS, date: when.date, time: when.time, weight_kg: kg };
};

TOOLS.propose_delete_entries = function (args, ctx) {
  if (ctx.proposals.length >= MAX_PROPOSALS) return { error: 'Zu viele Vorschläge auf einmal.' };
  if (!isDate(args.date)) return { error: 'Datum fehlt (JJJJ-MM-TT)' };
  const entries = entriesByIds(ctx, args.date, args.entry_ids).slice(0, 30);
  if (entries.length === 0) return { error: 'Keine passenden Einträge. Hol die ids mit get_day.' };
  const list = entries.map((e) => entrySummary(e, ctx));
  ctx.proposals.push({ type: 'delete', date: args.date, entries: list });
  return { status: PREVIEW_STATUS, entries: list.map((e) => e.name) };
};

TOOLS.propose_update_entries = function (args, ctx) {
  if (ctx.proposals.length >= MAX_PROPOSALS) return { error: 'Zu viele Vorschläge auf einmal.' };
  if (!isDate(args.date)) return { error: 'Datum fehlt (JJJJ-MM-TT)' };
  const wanted = {};
  for (const c of Array.isArray(args.changes) ? args.changes : []) {
    const grams = round1(num(Number(c && c.grams)));
    if (c && grams > 0 && grams <= 5000) wanted[String(c.entry_id)] = grams;
  }
  const entries = entriesByIds(ctx, args.date, Object.keys(wanted)).filter((e) => num(e.grams) > 0);
  if (entries.length === 0) {
    return { error: 'Keine passenden Einträge oder Mengen. Hol die ids mit get_day.' };
  }
  const changes = entries.map((e) => {
    const before = entrySummary(e, ctx);
    const grams = wanted[before.id];
    return Object.assign(before, {
      new_grams: grams,
      new_kcal: Math.round((before.kcal * grams) / num(e.grams)),
    });
  });
  ctx.proposals.push({ type: 'update', date: args.date, changes: changes });
  return {
    status: PREVIEW_STATUS,
    changes: changes.map((c) => ({ name: c.name, grams: c.new_grams, kcal: c.new_kcal })),
  };
};

// ---------------------------------------------------------------- goal settings and targets

/** Same values as goalSchema / activityLevelSchema in @sumlife/shared. */
const GOALS = ['lose', 'maintain', 'gain', 'balanced'];
const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'very_active'];
/** Same ranges as the targets screen and onboarding (PACE_*, BODY_LIMITS.weightKg). */
const TARGET_LIMITS = {
  kcal: [800, 6000],
  protein_g: [0, 1000],
  carbs_g: [0, 1000],
  fat_g: [0, 1000],
  fibre_g: [0, 200],
};
const TARGET_KEYS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g'];
const PACE_MIN_KG_WEEK = 0.25;
const PACE_MAX_KG_WEEK = 1;
const DEFAULT_PACE_KG_WEEK = 0.5;
const TARGET_WEIGHT_MIN_KG = 30;
const TARGET_WEIGHT_MAX_KG = 350;

function goalUsesPace(goal) {
  return goal === 'lose' || goal === 'gain';
}

function given(v) {
  return v !== undefined && v !== null && v !== '';
}

/** Goal settings of the profile and the general target valid today (null without one). */
function currentGoalSettings(ctx) {
  const share = lib('share.js');
  const p = ctx.load.profile() || {};
  const t = share.targetForDate(ctx.load.targets(ctx.today), ctx.today, 'all');
  const out = {
    goal: GOALS.indexOf(p.goal) >= 0 ? p.goal : '',
    pace_kg_week: num(p.pace_kg_week),
    target_weight_kg: num(p.target_weight_kg),
    activity: ACTIVITY_LEVELS.indexOf(p.activity) >= 0 ? p.activity : '',
  };
  for (const k of TARGET_KEYS) out[k] = t ? Math.round(num(t[k])) : null;
  return out;
}

/**
 * Checks a change of goal settings and daily targets (propose_targets, MCP set_targets).
 * args: goal, pace_kg_week, target_weight_kg, activity_level, kcal, protein_g, carbs_g, fat_g,
 * fibre_g – all optional, only given values change. Returns { error } or
 * { before, profile, targets }: profile and targets hold only the values that really change
 * (profile field names; targets as a new general version valid from today).
 */
function checkTargetsChange(args, ctx) {
  const a = args || {};
  const before = currentGoalSettings(ctx);
  const profile = {};
  const targets = {};
  if (given(a.goal)) {
    if (GOALS.indexOf(a.goal) < 0)
      return { error: 'goal muss lose, maintain, gain oder balanced sein' };
    if (a.goal !== before.goal) profile.goal = a.goal;
  }
  const goal = profile.goal !== undefined ? profile.goal : before.goal;
  if (given(a.pace_kg_week)) {
    const pace = Math.round(Number(a.pace_kg_week) * 100) / 100;
    if (!goalUsesPace(goal)) return { error: 'Ein Tempo gibt es nur bei goal lose oder gain' };
    if (!(pace >= PACE_MIN_KG_WEEK && pace <= PACE_MAX_KG_WEEK)) {
      return { error: 'pace_kg_week muss zwischen 0,25 und 1 kg pro Woche liegen' };
    }
    if (pace !== before.pace_kg_week) profile.pace_kg_week = pace;
  } else if (profile.goal !== undefined) {
    // like onboarding: lose/gain need a pace, the other goals store 0
    if (goalUsesPace(goal) && !(before.pace_kg_week > 0))
      profile.pace_kg_week = DEFAULT_PACE_KG_WEEK;
    if (!goalUsesPace(goal) && before.pace_kg_week > 0) profile.pace_kg_week = 0;
  }
  if (given(a.target_weight_kg)) {
    const kg = Math.round(Number(a.target_weight_kg) * 10) / 10;
    if (!(kg === 0 || (kg >= TARGET_WEIGHT_MIN_KG && kg <= TARGET_WEIGHT_MAX_KG))) {
      return { error: 'target_weight_kg muss zwischen 30 und 350 liegen (0 = kein Zielgewicht)' };
    }
    if (kg !== before.target_weight_kg) profile.target_weight_kg = kg;
  }
  if (given(a.activity_level)) {
    if (ACTIVITY_LEVELS.indexOf(a.activity_level) < 0) {
      return { error: 'activity_level muss ' + ACTIVITY_LEVELS.join(', ') + ' sein' };
    }
    if (a.activity_level !== before.activity) profile.activity = a.activity_level;
  }
  for (const k of TARGET_KEYS) {
    if (!given(a[k])) continue;
    const v = Math.round(Number(a[k]));
    const range = TARGET_LIMITS[k];
    if (!(v >= range[0] && v <= range[1])) {
      return { error: k + ' muss zwischen ' + range[0] + ' und ' + range[1] + ' liegen' };
    }
    if (v !== before[k]) targets[k] = v;
  }
  if (before.kcal === null && Object.keys(targets).length > 0) {
    const missing = TARGET_KEYS.filter((k) => targets[k] === undefined);
    if (missing.length > 0) {
      return { error: 'Es gibt noch keine Tagesziele. Nenne auch ' + missing.join(', ') };
    }
  }
  if (Object.keys(profile).length === 0 && Object.keys(targets).length === 0) {
    return { error: 'Nichts zu ändern: Die Werte entsprechen schon den aktuellen Einstellungen' };
  }
  return { before: before, profile: profile, targets: targets };
}

TOOLS.propose_targets = function (args, ctx) {
  if (ctx.proposals.length >= MAX_PROPOSALS) return { error: 'Zu viele Vorschläge auf einmal.' };
  const checked = checkTargetsChange(args, ctx);
  if (checked.error) return checked;
  ctx.proposals.push({
    type: 'targets',
    before: checked.before,
    profile: checked.profile,
    targets: checked.targets,
  });
  return {
    status: PREVIEW_STATUS,
    changes: Object.assign({}, checked.profile, checked.targets),
  };
};

/** Runs one tool call; errors become a tool result the model can react to. */
function executeTool(name, args, ctx) {
  const tool = Object.prototype.hasOwnProperty.call(TOOLS, name) ? TOOLS[name] : null;
  if (!tool) return { error: 'Unbekanntes Werkzeug: ' + name };
  try {
    return tool(args || {}, ctx);
  } catch (err) {
    return { error: 'Werkzeug fehlgeschlagen: ' + String((err && err.message) || err) };
  }
}

// ---------------------------------------------------------------- Gemini loop

const FALLBACK_REPLY = 'Ich habe dir unten einen Vorschlag vorbereitet. Prüfe ihn und bestätige.';

function fmtDe(v) {
  return String(Math.round(num(v) * 10) / 10).replace('.', ',');
}

/** A short German answer for proposals when the model wrote none. */
function proposalReply(proposals, noNumbers) {
  if (!proposals || proposals.length === 0) return FALLBACK_REPLY;
  const lines = proposals.map((p) => {
    switch (p.type) {
      case 'log':
        return (
          'Ich habe ' +
          p.items.length +
          ' Lebensmittel für ' +
          p.time +
          ' Uhr vorbereitet. Prüfe die Mengen und trag sie ein.'
        );
      case 'weight':
        return noNumbers
          ? 'Ich habe dein Gewicht zum Eintragen vorbereitet.'
          : 'Ich habe ' + fmtDe(p.weight_kg) + ' kg zum Eintragen vorbereitet.';
      case 'delete':
        return 'Soll ich ' + p.entries.map((e) => e.name).join(', ') + ' löschen?';
      case 'update':
        return 'Ich habe die neuen Mengen vorbereitet.';
      case 'targets':
        return noNumbers || p.targets.kcal === undefined
          ? 'Ich habe deine neuen Ziele vorbereitet.'
          : 'Ich habe deine neuen Ziele mit ' + fmtDe(p.targets.kcal) + ' kcal vorbereitet.';
      default:
        return FALLBACK_REPLY;
    }
  });
  return lines.join(' ') + ' Bestätige unten.';
}

/**
 * The data most questions need, read before the first model call and put into the system
 * prompt, so a typical question needs one model call instead of two or three (ADR-0079).
 * Each part is optional: a failing loader just leaves it out.
 */
function buildSnapshot(ctx) {
  const part = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const today = ctx.today;
  const week = { from_date: addDays(today, -6), to_date: today };
  const nutrition = part(() => {
    const r = TOOLS.get_nutrition_summary(week, ctx);
    return {
      from_date: r.from_date,
      to_date: r.to_date,
      days_with_entries: r.days_with_entries,
      average_per_logged_day: r.average_per_logged_day,
      days: r.days.map((d) => ({
        date: d.date,
        entries: d.entries,
        kcal: d.kcal,
        protein_g: d.protein_g,
        carbs_g: d.carbs_g,
        fat_g: d.fat_g,
        target_kcal: d.target_kcal,
      })),
    };
  });
  const activity = part(() => {
    const r = TOOLS.get_activity(week, ctx);
    return { days: r.days, workouts: r.workouts, totals: r.totals };
  });
  const weight = part(() => {
    const r = TOOLS.get_weight({ from_date: addDays(today, -29), to_date: today }, ctx);
    const m = r.measurements;
    return {
      latest: m.length ? m[m.length - 1] : null,
      change_kg_30_days: r.change_kg === undefined ? null : r.change_kg,
      measurements_30_days: m.length,
    };
  });
  return {
    heute: part(() => TOOLS.get_day({ date: today }, ctx)),
    letzte_7_tage: nutrition,
    aktivitaet_7_tage: activity,
    gewicht: weight,
    profil: part(() => TOOLS.get_profile({}, ctx)),
  };
}

function buildChatRequestBody(contents, context, mode) {
  return {
    systemInstruction: { parts: [{ text: buildSystemPrompt(context) }] },
    contents: contents,
    tools: [{ functionDeclarations: toolDeclarations() }],
    // NONE on the last round: the model must answer with what it has
    toolConfig: { functionCallingConfig: { mode: mode || 'AUTO' } },
    generationConfig: {
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: context.thinkingLevel || DEFAULT_CHAT_THINKING_LEVEL },
    },
  };
}

function historyContents(messages) {
  return messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));
}

/** Text of a candidate (thought parts skipped). */
function candidateText(content) {
  return ((content && content.parts) || [])
    .filter((p) => p && typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
}

/**
 * The function-calling loop (Gemini; deps.transport hermes → runHermesChat).
 * input: { messages, today, time, noNumbers, thinkingLevel };
 * deps: { send, sleep, apiKey, model, apiBase, retryBaseMs }; ctx: tool context (load, proposals,
 * matchItems, today, time, nowMs, localDate, localTime).
 * Returns { ok: true, reply, proposals, attempts, rounds } or { ok: false, error, detail, attempts }.
 */
function runChat(input, deps, ctx) {
  if (deps.transport && deps.transport.name === 'hermes') return runHermesChat(input, deps, ctx);
  const gemini = lib('gemini.js');
  const contents = historyContents(input.messages);
  const model = deps.model || gemini.DEFAULT_MODEL;
  const base = (deps.apiBase || gemini.DEFAULT_API_BASE).replace(/\/$/, '');
  let attempts = 0;
  const now = deps.now || Date.now;
  const deadline = now() + (deps.budgetMs || CHAT_BUDGET_MS);
  const sendDeps = Object.assign({}, deps, { now: now, deadline: deadline });
  /** Proposals already made survive a late failure: the user still gets them to confirm. */
  let thinkingLevel = input.thinkingLevel || DEFAULT_CHAT_THINKING_LEVEL;
  const partial = (failed, round) =>
    ctx.proposals.length > 0
      ? {
          ok: true,
          reply: FALLBACK_REPLY,
          proposals: ctx.proposals,
          attempts: attempts,
          rounds: round,
          thinkingLevel: thinkingLevel,
          timings: timings,
          detail: failed.detail,
        }
      : {
          ok: false,
          error: failed.error,
          detail: failed.detail,
          attempts: attempts,
          rounds: round,
          thinkingLevel: thinkingLevel,
          timings: timings,
        };
  const timings = [];
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const final = round === MAX_TOOL_ROUNDS || deadline - now() < FINAL_ROUND_MS;
    const callStarted = now();
    const request = {
      url: base + '/models/' + encodeURIComponent(model) + ':generateContent',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': deps.apiKey || '' },
      body: JSON.stringify(
        buildChatRequestBody(
          contents,
          Object.assign({}, input, { thinkingLevel: thinkingLevel }),
          final ? 'NONE' : 'AUTO',
        ),
      ),
      timeout: CHAT_CALL_TIMEOUT_SECONDS,
    };
    const sent = gemini.sendGenerate(request, sendDeps);
    attempts += sent.attempts;
    timings.push(now() - callStarted);
    if (
      !sent.ok &&
      sent.error.code === 'rejected' &&
      thinkingLevel !== FALLBACK_THINKING_LEVEL &&
      /thinking/i.test(String(sent.detail || ''))
    ) {
      // this model does not know the level: same round again with "low"
      thinkingLevel = FALLBACK_THINKING_LEVEL;
      round -= 1;
      continue;
    }
    if (!sent.ok) return partial(sent, round);
    const json = sent.json || {};
    if (json.promptFeedback && json.promptFeedback.blockReason) {
      return { ok: false, error: gemini.aiError('blocked'), detail: 'blocked', attempts: attempts };
    }
    const candidate = Array.isArray(json.candidates) ? json.candidates[0] : null;
    const content = candidate && candidate.content;
    if (!content || !Array.isArray(content.parts)) {
      if (
        candidate &&
        ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].indexOf(candidate.finishReason) >= 0
      ) {
        return {
          ok: false,
          error: gemini.aiError('blocked'),
          detail: 'blocked',
          attempts: attempts,
        };
      }
      return {
        ok: false,
        error: gemini.aiError('invalid_output'),
        detail: 'no content',
        attempts: attempts,
      };
    }
    const calls = final ? [] : content.parts.filter((p) => p && p.functionCall);
    if (calls.length === 0) {
      const text = candidateText(content);
      if (!text && ctx.proposals.length === 0) {
        return {
          ok: false,
          error: gemini.aiError('invalid_output'),
          detail: final ? 'no answer in the final round' : 'empty answer',
          attempts: attempts,
        };
      }
      return {
        ok: true,
        reply: text || proposalReply(ctx.proposals, input.noNumbers),
        thinkingLevel: thinkingLevel,
        timings: timings,
        proposals: ctx.proposals,
        attempts: attempts,
        rounds: round,
      };
    }
    // keep the model turn as sent (Gemini 3 needs its thought signatures back)
    contents.push({ role: 'model', parts: content.parts });
    const results = calls.map((p) => executeTool(p.functionCall.name, p.functionCall.args, ctx));
    // only proposals, all accepted: the cards say what happens next, so no extra (slow) model
    // round just to phrase the answer (ADR-0079)
    const onlyProposals = calls.every((p) => /^propose_/.test(p.functionCall.name));
    if (onlyProposals && results.every((r) => !(r && r.error))) {
      return {
        ok: true,
        reply: candidateText(content) || proposalReply(ctx.proposals, input.noNumbers),
        thinkingLevel: thinkingLevel,
        timings: timings,
        proposals: ctx.proposals,
        attempts: attempts,
        rounds: round + 1,
      };
    }
    contents.push({
      role: 'user',
      parts: calls.map((p, i) => {
        const response = { name: p.functionCall.name, response: { result: results[i] } };
        if (p.functionCall.id) response.id = p.functionCall.id;
        return { functionResponse: response };
      }),
    });
  }
  return { ok: false, error: gemini.aiError('invalid_output'), detail: 'loop', attempts: attempts };
}

// ---------------------------------------------------------------- mock (GEMINI_MOCK=1)

const MOCK_LOG_ITEMS = [
  {
    name_de: 'Ei, gekocht',
    grams: 116,
    confidence: 'high',
    nutrients_per_100: {
      kcal: 155,
      protein_g: 12.6,
      carbs_g: 1.1,
      fat_g: 10.6,
      sugar_g: 1.1,
      sat_fat_g: 3.3,
      fibre_g: 0,
      salt_g: 0.3,
    },
  },
  {
    name_de: 'Roggenbrot',
    grams: 45,
    confidence: 'medium',
    nutrients_per_100: {
      kcal: 259,
      protein_g: 8.5,
      carbs_g: 48,
      fat_g: 3.3,
      sugar_g: 3.9,
      sat_fat_g: 0.6,
      fibre_g: 5.8,
      salt_g: 1.2,
    },
  },
];

function mockText(text) {
  return {
    statusCode: 200,
    headers: {},
    json: {
      candidates: [{ content: { role: 'model', parts: [{ text: text }] }, finishReason: 'STOP' }],
    },
  };
}

function mockCall(name, args) {
  return {
    statusCode: 200,
    headers: {},
    json: {
      candidates: [
        {
          content: { role: 'model', parts: [{ functionCall: { name: name, args: args } }] },
          finishReason: 'STOP',
        },
      ],
    },
  };
}

function fmt(n) {
  return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** German answer for a tool result (mock only). */
function mockAnswer(name, result) {
  if (result && result.error) return 'Das hat leider nicht geklappt: ' + result.error;
  switch (name) {
    case 'propose_weight':
      return 'Ich habe ' + fmt(result.weight_kg) + ' kg vorbereitet. Bestätige unten.';
    case 'propose_delete_entries':
      return 'Soll ich ' + result.entries.join(', ') + ' löschen? Bestätige unten.';
    case 'propose_update_entries':
      return 'Ich habe die neue Menge vorbereitet. Bestätige unten.';
    case 'propose_targets':
      return 'Ich habe deine neuen Ziele vorbereitet. Bestätige unten, dann gelten sie ab heute.';
    case 'propose_log_entries':
      return (
        'Ich habe ' +
        result.items +
        ' Lebensmittel für ' +
        result.time +
        ' Uhr vorbereitet (zusammen etwa ' +
        fmt(result.kcal_total) +
        ' kcal). Prüfe die Vorschau und bestätige sie, dann wird alles eingetragen.'
      );
    case 'get_activity':
      return (
        'In den letzten 7 Tagen hattest du ' +
        result.totals.workouts +
        ' Trainingseinheiten mit zusammen ' +
        result.totals.workout_minutes +
        ' Minuten und im Schnitt ' +
        fmt(result.totals.average_steps) +
        ' Schritte pro Tag.'
      );
    case 'get_nutrition_summary': {
      const avg = result.average_per_logged_day || {};
      if (!result.days_with_entries)
        return 'In den letzten 7 Tagen hast du noch nichts eingetragen.';
      return (
        'Du hast an ' +
        result.days_with_entries +
        ' von ' +
        result.days_total +
        ' Tagen etwas eingetragen. Im Schnitt waren es ' +
        fmt(avg.kcal) +
        ' kcal und ' +
        fmt(avg.protein_g) +
        ' g Eiweiß pro Tag.'
      );
    }
    default:
      return 'Erledigt.';
  }
}

/**
 * propose_targets arguments from a message like „Stell mein Ziel auf abnehmen, 2000 kcal und
 * 140 g Eiweiß“ (mock only); null when it is not about goals or targets.
 */
function mockTargetsArgs(text) {
  if (!/\bziel|kalorienziel|tagesziel/.test(text)) return null;
  const args = {};
  if (/abnehm/.test(text)) args.goal = 'lose';
  else if (/zunehm/.test(text)) args.goal = 'gain';
  else if (/halten/.test(text)) args.goal = 'maintain';
  else if (/ausgewogen/.test(text)) args.goal = 'balanced';
  const kcal = /(\d{3,4})\s*kcal/.exec(text);
  if (kcal) args.kcal = Number(kcal[1]);
  const macros = { protein_g: 'eiweiß', carbs_g: 'kohlenhydrate', fat_g: 'fett' };
  for (const k of Object.keys(macros)) {
    const m = new RegExp('(\\d{1,3})\\s*g\\s*' + macros[k]).exec(text);
    if (m) args[k] = Number(m[1]);
  }
  const weight = /zielgewicht\D{0,10}(\d{2,3}(?:[.,]\d)?)/.exec(text);
  if (weight) args.target_weight_kg = Number(weight[1].replace(',', '.'));
  return Object.keys(args).length > 0 ? args : null;
}

/**
 * Scripted transport for GEMINI_MOCK: the last user message picks one tool by keyword
 * (Ziel/Tagesziel → propose_targets, gegessen/hatte/eintragen → propose_log_entries,
 * Training/Sport → get_activity, otherwise get_nutrition_summary for the last 7 days);
 * the tool result is turned into a German answer. Scenario header: rate_limited | unavailable.
 */
function createChatMockSend(today, scenario) {
  return function (request) {
    if (scenario === 'rate_limited')
      return { statusCode: 429, headers: {}, json: { error: { code: 429 } } };
    if (scenario === 'unavailable')
      return { statusCode: 503, headers: {}, json: { error: { code: 503 } } };
    const body = JSON.parse(request.body);
    const last = body.contents[body.contents.length - 1];
    const response = last.parts[0] && last.parts[0].functionResponse;
    // the user's question of this turn (the last content with text)
    let asked = '';
    for (let i = body.contents.length - 1; i >= 0 && !asked; i--) {
      const part = body.contents[i].parts[0];
      if (body.contents[i].role === 'user' && part && typeof part.text === 'string') {
        asked = part.text.toLowerCase();
      }
    }
    if (response) {
      const result = response.response.result;
      // two-step flows: read first, then propose
      if (response.name === 'get_day' && /lösch|korrigier|waren nur/.test(asked)) {
        const entry = result.entries[result.entries.length - 1];
        if (entry && /lösch/.test(asked)) {
          return mockCall('propose_delete_entries', { date: result.date, entry_ids: [entry.id] });
        }
        if (entry) {
          const grams = /(\d+)\s*g/.exec(asked);
          return mockCall('propose_update_entries', {
            date: result.date,
            changes: [{ entry_id: entry.id, grams: grams ? Number(grams[1]) : entry.grams / 2 }],
          });
        }
      }
      return mockText(mockAnswer(response.name, result));
    }
    const text = asked;
    const week = { from_date: addDays(today, -6), to_date: today };
    const targetsArgs = mockTargetsArgs(text);
    if (targetsArgs) return mockCall('propose_targets', targetsArgs);
    const kg = /(\d{2,3}(?:[.,]\d)?)\s*kg/.exec(text);
    if (/wiege/.test(text) && kg) {
      return mockCall('propose_weight', { weight_kg: Number(kg[1].replace(',', '.')) });
    }
    if (/lösch|korrigier|waren nur/.test(text)) return mockCall('get_day', { date: today });
    if (/gegessen|hatte|eintragen|trag /.test(text)) {
      const time = /(\d{1,2}):(\d{2})/.exec(text);
      return mockCall('propose_log_entries', {
        date: today,
        time: time ? pad2(Number(time[1])) + ':' + time[2] : '12:00',
        items: MOCK_LOG_ITEMS,
      });
    }
    if (/training|sport|lauf|workout|aktiv/.test(text)) return mockCall('get_activity', week);
    return mockCall('get_nutrition_summary', week);
  };
}

// ---------------------------------------------------------------- Hermes (AI_PROVIDER=hermes)
// Hermes runs its own agent and does not return client-side tool calls. The chat therefore
// works in one call: a larger data snapshot goes into the system prompt and the model answers
// with JSON { reply, proposals } (ADR-0083). Proposals run through the
// same propose_* validators as the Gemini tools, so the client receives the same shapes.

/** Upper bound for the Hermes snapshot JSON; larger parts are trimmed in a fixed order. */
const MAX_HERMES_SNAPSHOT_CHARS = 24000;
const HERMES_EXTRA_DAYS = 2;
const HERMES_NUTRITION_DAYS = 30;
const HERMES_WEIGHT_DAYS = 90;
const HERMES_MAX_WEIGHTS = 60;
const HERMES_ACTIVITY_DAYS = 14;
const SNAPSHOT_HEADER =
  'Aktuelle Daten der Person (JSON, gerade gelesen). Das sind alle Daten, die du hast – ' +
  'Werkzeuge gibt es nicht. Fehlen Daten für eine Frage (z. B. ältere Zeiträume), sag das und ' +
  'nenne, wo die Person sie in der App findet (Verlauf, Auswertung).';

/** Proposal type in the JSON reply → the propose_* validator that builds it. */
const PROPOSAL_TOOLS = {
  log: 'propose_log_entries',
  weight: 'propose_weight',
  delete: 'propose_delete_entries',
  update: 'propose_update_entries',
  targets: 'propose_targets',
};

/**
 * buildSnapshot plus what the Gemini tools would otherwise fetch: entries (with ids) of the
 * previous days, 30 days of daily totals, 14 days of activity, 90 days of weights. Trimmed to MAX_HERMES_SNAPSHOT_CHARS.
 */
function buildHermesSnapshot(ctx) {
  const part = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const today = ctx.today;
  const snapshot = buildSnapshot(ctx);
  const previous = [];
  for (let i = 1; i <= HERMES_EXTRA_DAYS; i++) {
    const day = part(() => TOOLS.get_day({ date: addDays(today, -i) }, ctx));
    if (day) previous.push({ date: day.date, entries: day.entries, totals: day.totals });
  }
  snapshot.eintraege_vortage = previous;
  snapshot.naehrwerte_30_tage = part(() => {
    const r = TOOLS.get_nutrition_summary(
      { from_date: addDays(today, -(HERMES_NUTRITION_DAYS - 1)), to_date: today },
      ctx,
    );
    return {
      from_date: r.from_date,
      to_date: r.to_date,
      days_with_entries: r.days_with_entries,
      average_per_logged_day: r.average_per_logged_day,
      // only logged days: [date, kcal, protein_g, carbs_g, fat_g, target_kcal]
      spalten: ['date', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'target_kcal'],
      days: r.days
        .filter((d) => d.entries > 0)
        .map((d) => [d.date, d.kcal, d.protein_g, d.carbs_g, d.fat_g, d.target_kcal]),
    };
  });
  snapshot.aktivitaet_14_tage = part(() => {
    const r = TOOLS.get_activity(
      { from_date: addDays(today, -(HERMES_ACTIVITY_DAYS - 1)), to_date: today },
      ctx,
    );
    return { days: r.days, workouts: r.workouts, totals: r.totals };
  });
  const weights = part(() =>
    TOOLS.get_weight(
      { from_date: addDays(today, -(HERMES_WEIGHT_DAYS - 1)), to_date: today },
      ctx,
    ).measurements.slice(-HERMES_MAX_WEIGHTS),
  );
  if (snapshot.gewicht && weights) snapshot.gewicht.messungen_90_tage = weights;
  return trimSnapshot(snapshot, MAX_HERMES_SNAPSHOT_CHARS);
}

/** Drops the least important parts until the JSON fits (each step is one smaller variant). */
function trimSnapshot(snapshot, maxChars) {
  const steps = [
    (s) => {
      if (s.gewicht && s.gewicht.messungen_90_tage) {
        s.gewicht.messungen_90_tage = s.gewicht.messungen_90_tage.slice(-20);
      }
    },
    (s) => {
      delete s.aktivitaet_14_tage;
    },
    (s) => {
      delete s.naehrwerte_30_tage;
    },
    (s) => {
      delete s.eintraege_vortage;
    },
  ];
  for (const step of steps) {
    if (JSON.stringify(snapshot).length <= maxChars) break;
    step(snapshot);
  }
  return snapshot;
}

/** The JSON reply protocol (proposal shapes match the propose_* tool arguments). */
const HERMES_PROTOCOL_LINES = [
  'Antwortformat: Antworte ausschließlich mit einem einzigen JSON-Objekt – ohne ' +
    'Markdown-Codeblock und ohne Text davor oder danach:\n' +
    '{"reply": "deine Antwort an die Person (Text, darf Absätze und Listen enthalten)", ' +
    '"proposals": []}\n' +
    '"proposals" ist eine Liste mit höchstens ' +
    MAX_PROPOSALS +
    ' Vorschlägen, meist leer. Ein Vorschlag speichert NICHTS: die Person sieht eine Vorschau ' +
    'und bestätigt selbst – sag ihr das kurz in "reply". Mögliche Vorschläge:',
  '- Einträge (die Person hat etwas gegessen oder will es eintragen; eine Position pro ' +
    'Lebensmittel, Menge in Gramm bzw. ml, realistische Nährwerte pro 100 g für in ' +
    'Deutschland übliche Lebensmittel):\n' +
    '{"type": "log", "date": "JJJJ-MM-TT (Standard heute)", "time": "HH:MM (Standard jetzt)", ' +
    '"items": [{"name_de": "Ei, gekocht", "grams": 116, "confidence": "high|medium|low", ' +
    '"nutrients_per_100": {"kcal": 155, "protein_g": 12.6, "carbs_g": 1.1, "sugar_g": 1.1, ' +
    '"fat_g": 10.6, "sat_fat_g": 3.3, "fibre_g": 0, "salt_g": 0.3}}]}',
  '- Gewicht (die Person nennt ihr Gewicht):\n' +
    '{"type": "weight", "weight_kg": 81.5, "date": "JJJJ-MM-TT", "time": "HH:MM"}',
  '- Einträge löschen (ids aus heute.entries bzw. eintraege_vortage):\n' +
    '{"type": "delete", "date": "JJJJ-MM-TT", "entry_ids": ["…"]}',
  '- Mengen ändern (ids wie beim Löschen; Nährwerte werden anteilig angepasst):\n' +
    '{"type": "update", "date": "JJJJ-MM-TT", "changes": [{"entry_id": "…", "grams": 150}]}',
  '- Ziele ändern (nur die Felder, die sich ändern sollen; Tagesziele gelten ab heute):\n' +
    '{"type": "targets", "goal": "lose|maintain|gain|balanced", "pace_kg_week": 0.5, ' +
    '"target_weight_kg": 75, "activity_level": "sedentary|light|moderate|active|very_active", ' +
    '"kcal": 2000, "protein_g": 140, "carbs_g": 200, "fat_g": 70, "fibre_g": 30}',
  'Nutze nur ids, die in den Daten stehen. Frag nur nach, wenn eine Angabe wirklich fehlt.',
];

/** System prompt for Hermes: no tools, data snapshot, JSON reply protocol. */
function buildHermesSystemPrompt(context) {
  const lines = introLines(context).concat([
    'Nimm Daten nur aus den mitgeschickten aktuellen Daten, statt zu raten. Erfinde keine ' +
      'Einträge, Werte oder Trainings. Wenn Daten fehlen, sag das.',
    'Bewertungen: Vergleiche mit den Zielen der Person (profil), nenne Durchschnitte und ' +
      'Auffälligkeiten und gib ein bis drei konkrete, alltagstaugliche Tipps.',
    TARGETS_LINE + ' Das ist der Vorschlag „targets“ (siehe unten).',
    SETTINGS_LINE,
    HEALTH_LINE,
    FORMAT_LINE + ' Das gilt für den Text in "reply".',
  ]);
  for (const l of HERMES_PROTOCOL_LINES) lines.push(l);
  if (context.snapshot) lines.push(SNAPSHOT_HEADER + '\n' + JSON.stringify(context.snapshot));
  if (context.noNumbers) lines.push(NO_NUMBERS_LINE);
  return lines.join('\n\n');
}

/**
 * Parses the model's chat answer. JSON { reply, proposals } (fences and prose around it are
 * tolerated); a plain-text answer that is clearly not JSON is used as the reply.
 * Returns { reply, proposals } or undefined (broken JSON).
 */
function parseHermesChatReply(text) {
  const hermes = lib('hermes.js');
  const parsed = hermes.parseLenientJson(text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
    const proposals = Array.isArray(parsed.proposals) ? parsed.proposals : [];
    if (typeof parsed.reply !== 'string' && !Array.isArray(parsed.proposals)) return undefined;
    return { reply: reply, proposals: proposals };
  }
  const t = String(text || '').trim();
  if (!t || /^[{[`]/.test(t) || /"reply"\s*:/.test(t)) return undefined;
  return { reply: t, proposals: [] };
}

/** Runs each JSON proposal through its propose_* validator; returns the rejected count. */
function applyHermesProposals(list, ctx) {
  let rejected = 0;
  for (const raw of list.slice(0, MAX_PROPOSALS)) {
    const type = raw && typeof raw.type === 'string' ? raw.type : '';
    const tool = Object.prototype.hasOwnProperty.call(PROPOSAL_TOOLS, type)
      ? PROPOSAL_TOOLS[type]
      : '';
    const result = tool ? executeTool(tool, raw, ctx) : { error: 'unknown' };
    if (result && result.error) rejected += 1;
  }
  return rejected + Math.max(0, list.length - MAX_PROPOSALS);
}

const REJECTED_PROPOSAL_NOTE =
  'Einen Vorschlag konnte ich nicht vorbereiten. Formuliere ihn bitte noch einmal genauer.';

/**
 * One Hermes call: messages → { reply, proposals }. deps: { send, sleep, transport, apiKey,
 * apiUrl, model, timeoutSeconds, budgetMs, now, retryBaseMs }.
 */
function runHermesChat(input, deps, ctx) {
  const gemini = lib('gemini.js');
  const hermes = lib('hermes.js');
  const now = deps.now || Date.now;
  const deadline = now() + (deps.budgetMs || CHAT_BUDGET_MS);
  const messages = [{ role: 'system', content: buildHermesSystemPrompt(input) }].concat(
    input.messages.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.text,
    })),
  );
  const request = hermes.buildChatCompletionRequest(messages, deps);
  const started = now();
  const sent = gemini.sendGenerate(
    request,
    Object.assign({}, deps, { now: now, deadline: deadline }),
  );
  const timings = [now() - started];
  const fail = (error, detail) => ({
    ok: false,
    error: error,
    detail: detail,
    attempts: sent.attempts,
    rounds: 0,
    timings: timings,
  });
  if (!sent.ok) return fail(sent.error, sent.detail);
  const extracted = hermes.extractCompletionText(sent.json);
  if (!extracted.ok) return fail(gemini.aiError(extracted.code), extracted.detail);
  const parsed = parseHermesChatReply(extracted.text);
  if (!parsed) return fail(gemini.aiError('invalid_output'), 'invalid chat JSON');
  const rejected = applyHermesProposals(parsed.proposals, ctx);
  if (!parsed.reply && ctx.proposals.length === 0) {
    return fail(
      gemini.aiError('invalid_output'),
      rejected ? 'only invalid proposals' : 'empty answer',
    );
  }
  let reply = parsed.reply || proposalReply(ctx.proposals, input.noNumbers);
  if (rejected > 0) reply += '\n\n' + REJECTED_PROPOSAL_NOTE;
  return {
    ok: true,
    reply: reply,
    proposals: ctx.proposals,
    attempts: sent.attempts,
    rounds: 1,
    timings: timings,
    detail: rejected ? 'rejected proposals: ' + rejected : '',
  };
}

/** The snapshot JSON of a Hermes system prompt (mock only). */
function snapshotFromPrompt(system) {
  const at = system.indexOf(SNAPSHOT_HEADER);
  if (at < 0) return {};
  const rest = system.slice(at + SNAPSHOT_HEADER.length + 1);
  const end = rest.indexOf('\n\n');
  try {
    return JSON.parse(end >= 0 ? rest.slice(0, end) : rest);
  } catch {
    return {};
  }
}

/**
 * Scripted Hermes transport for mock mode: the last user message picks an answer like
 * createChatMockSend, but as JSON { reply, proposals } built from the snapshot in the system
 * prompt (the log answer comes in a ```json fence to exercise lenient parsing).
 * Scenario header: rate_limited | unavailable | malformed.
 */
function createHermesChatMockSend(today, scenario) {
  const hermes = lib('hermes.js');
  const answer = (value, fenced) => {
    const json = JSON.stringify(value);
    return {
      statusCode: 200,
      headers: {},
      json: hermes.completion(fenced ? '```json\n' + json + '\n```' : json),
    };
  };
  return function (request) {
    if (scenario === 'rate_limited')
      return { statusCode: 429, headers: {}, json: { error: { message: 'busy' } } };
    if (scenario === 'unavailable')
      return { statusCode: 503, headers: {}, json: { error: { message: 'down' } } };
    if (scenario === 'malformed')
      return { statusCode: 200, headers: {}, json: hermes.completion('{"reply": "Hal') };
    const body = JSON.parse(request.body);
    const data = snapshotFromPrompt(String(body.messages[0].content));
    let asked = '';
    for (let i = body.messages.length - 1; i > 0 && !asked; i--) {
      if (body.messages[i].role === 'user') asked = String(body.messages[i].content).toLowerCase();
    }
    const todayEntries = (data.heute && data.heute.entries) || [];
    const last = todayEntries[todayEntries.length - 1];
    const kg = /(\d{2,3}(?:[.,]\d)?)\s*kg/.exec(asked);
    if (/wiege/.test(asked) && kg) {
      return answer({
        reply: '',
        proposals: [{ type: 'weight', weight_kg: Number(kg[1].replace(',', '.')) }],
      });
    }
    const targetsArgs = mockTargetsArgs(asked);
    if (targetsArgs) {
      return answer({ reply: '', proposals: [Object.assign({ type: 'targets' }, targetsArgs)] });
    }
    if (/lösch/.test(asked) && last) {
      return answer({
        reply: '',
        proposals: [{ type: 'delete', date: today, entry_ids: [last.id] }],
      });
    }
    if (/korrigier|waren nur/.test(asked) && last) {
      const grams = /(\d+)\s*g/.exec(asked);
      return answer({
        reply: '',
        proposals: [
          {
            type: 'update',
            date: today,
            changes: [{ entry_id: last.id, grams: grams ? Number(grams[1]) : last.grams / 2 }],
          },
        ],
      });
    }
    if (/gegessen|hatte|eintragen|trag /.test(asked)) {
      const time = /(\d{1,2}):(\d{2})/.exec(asked);
      return answer(
        {
          reply: 'Ich habe deine Mahlzeit vorbereitet. Prüfe die Vorschau und bestätige sie.',
          proposals: [
            {
              type: 'log',
              date: today,
              time: time ? pad2(Number(time[1])) + ':' + time[2] : '12:00',
              items: MOCK_LOG_ITEMS,
            },
          ],
        },
        true,
      );
    }
    if (/training|sport|lauf|workout|aktiv/.test(asked)) {
      const activity = data.aktivitaet_7_tage || { totals: {} };
      return answer({ reply: mockAnswer('get_activity', activity), proposals: [] });
    }
    const week = data.letzte_7_tage || { days: [] };
    return answer({
      reply: mockAnswer('get_nutrition_summary', {
        days_with_entries: week.days_with_entries,
        days_total: week.days.length,
        average_per_logged_day: week.average_per_logged_day,
      }),
      proposals: [],
    });
  };
}

// ---------------------------------------------------------------- route handler

function plain(record) {
  return JSON.parse(JSON.stringify(record));
}

/** PocketBase loaders for the tools, all scoped to the signed-in user. */
function pocketbaseLoaders(app, userId) {
  const list = (collection, filter, params, sort, limit) =>
    app
      .findRecordsByFilter(
        collection,
        filter,
        sort || '',
        limit || 0,
        0,
        Object.assign({ o: userId }, params),
      )
      .map(plain);
  let profile;
  return {
    entries: (from, to) =>
      list('log_entries', 'owner = {:o} && deleted = false && date >= {:from} && date <= {:to}', {
        from: from,
        to: to,
      }),
    targets: (to) =>
      list('targets', 'owner = {:o} && deleted = false && valid_from <= {:to}', { to: to }),
    profile: () => {
      if (profile === undefined) {
        const all = list('profiles', 'owner = {:o} && deleted = false', {});
        all.sort((a, b) => num(b.modified_at) - num(a.modified_at));
        profile = all[0] || null;
      }
      return profile;
    },
    weights: (fromMs, toMs) =>
      list(
        'weight_entries',
        'owner = {:o} && deleted = false && measured_at >= {:a} && measured_at <= {:b}',
        { a: fromMs, b: toMs },
      ),
    workouts: (fromMs, toMs) =>
      list('workouts', 'owner = {:o} && deleted = false && start >= {:a} && start <= {:b}', {
        a: fromMs,
        b: toMs,
      }),
    activityDays: (from, to) =>
      list('activity_days', 'owner = {:o} && deleted = false && date >= {:from} && date <= {:to}', {
        from: from,
        to: to,
      }),
    searchFoods: (q) => lib('foods.js').searchFoods(app, userId, q, 8),
  };
}

function sendChatError(e, error, headers) {
  if (headers) for (const k of Object.keys(headers)) e.response.header().set(k, String(headers[k]));
  return e.json(error.status, { code: error.code, message: error.message });
}

/** Full flow for POST /api/sumlife/ai/chat. */
function handleChatRequest(e) {
  const gemini = lib('gemini.js');
  const config = lib('config.js');
  const schedule = lib('pushSchedule.js');
  const checked = validateChatRequest(e.requestInfo().body);
  if (!checked.ok) {
    throw new BadRequestError(ERRORS[checked.code], {
      messages: new ValidationError(checked.code, ERRORS[checked.code]),
    });
  }
  const input = checked.value;
  // the same per-user budget as the other AI routes
  const limit =
    Number($os.getenv('AI_RATE_LIMIT_PER_MINUTE')) || gemini.DEFAULT_RATE_LIMIT_PER_MINUTE;
  const storeKey = 'sumlife_ai_rate_' + e.auth.id;
  const step = gemini.rateLimitStep($app.store().get(storeKey) || '', Date.now(), limit, 60000);
  if (!step.allowed) {
    return sendChatError(
      e,
      gemini.aiError('local_rate_limit', { retry_after_seconds: step.retryAfterSeconds }),
      { 'Retry-After': step.retryAfterSeconds },
    );
  }
  $app.store().set(storeKey, step.state);

  const tz = schedule.isValidTimeZone(input.tz) ? input.tz : 'Europe/Berlin';
  const clock = schedule.makeClock();
  const nowMs = Date.now();
  const now = clock(tz, nowMs);
  const time = pad2(Math.floor(now.minutes / 60)) + ':' + pad2(now.minutes % 60);
  const load = pocketbaseLoaders($app, e.auth.id);
  const profile = load.profile();
  const ctx = {
    load: load,
    proposals: [],
    today: input.today,
    time: time,
    nowMs: nowMs,
    localDate: (ms) => clock(tz, ms).date,
    localTime: (ms) => {
      const m = clock(tz, ms).minutes;
      return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
    },
    matchItems: (items) => gemini.matchCatalog($app, e.auth.id, items),
  };
  const settings = config.aiSettings();
  const useHermes = settings.provider === 'hermes';
  if (settings.invalidProvider) {
    $app.logger().warn('Unknown AI_PROVIDER, using gemini', 'value', settings.invalidProvider);
  }
  const hermes = useHermes ? lib('hermes.js') : null;
  const chatInput = {
    snapshot: useHermes ? buildHermesSnapshot(ctx) : buildSnapshot(ctx),
    messages: input.messages,
    today: input.today,
    time: time,
    noNumbers: !!(profile && (profile.no_numbers || profile.show_calories === false)),
    thinkingLevel: $os.getenv('GEMINI_CHAT_THINKING_LEVEL') || DEFAULT_CHAT_THINKING_LEVEL,
  };
  const mock = settings.mock;
  const scenario = e.request.header.get('X-Sumlife-Mock-Scenario');
  const realSend = function (req) {
    return $http.send(req);
  };
  const realSleep = function (ms) {
    sleep(ms);
  };
  let deps;
  if (useHermes) {
    deps = mock
      ? {
          transport: hermes.HERMES_TRANSPORT,
          send: createHermesChatMockSend(input.today, scenario),
          sleep: function () {},
          retryBaseMs: 0,
        }
      : {
          transport: hermes.HERMES_TRANSPORT,
          apiKey: settings.apiKey,
          apiUrl: settings.apiUrl,
          model: settings.model,
          timeoutSeconds: settings.timeoutSeconds,
          send: realSend,
          sleep: realSleep,
        };
  } else if (mock) {
    deps = {
      send: createChatMockSend(input.today, scenario),
      sleep: function () {},
      retryBaseMs: 0,
    };
  } else {
    deps = {
      apiKey: $os.getenv('GEMINI_API_KEY'),
      model: $os.getenv('GEMINI_CHAT_MODEL') || $os.getenv('GEMINI_MODEL') || gemini.DEFAULT_MODEL,
      apiBase: $os.getenv('GEMINI_API_BASE') || gemini.DEFAULT_API_BASE,
      send: realSend,
      sleep: realSleep,
    };
  }

  const started = Date.now();
  const result = runChat(chatInput, deps, ctx);
  if (mock) e.response.header().set('X-Sumlife-Ai-Mock', '1');
  if (!result.ok) {
    // never log the conversation
    $app
      .logger()
      .warn(
        'AI chat failed',
        'provider',
        settings.provider,
        'code',
        result.error.code,
        'detail',
        result.detail,
        'attempts',
        result.attempts,
        'round',
        result.rounds,
        'ms',
        Date.now() - started,
        'thinking',
        result.thinkingLevel,
        'timings',
        (result.timings || []).join(','),
      );
    return sendChatError(
      e,
      result.error,
      result.error.status === 429 ? { 'Retry-After': 60 } : undefined,
    );
  }
  $app
    .logger()
    .info(
      'AI chat',
      'provider',
      settings.provider,
      'ms',
      Date.now() - started,
      'rounds',
      result.rounds,
      'proposals',
      result.proposals.length,
      'attempts',
      result.attempts,
      'detail',
      result.detail || '',
      'thinking',
      result.thinkingLevel,
      'timings',
      (result.timings || []).join(','),
    );
  return e.json(200, { reply: result.reply, proposals: result.proposals });
}

module.exports = {
  MAX_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_TOOL_ROUNDS,
  MAX_RANGE_DAYS,
  CHAT_BUDGET_MS,
  DEFAULT_CHAT_THINKING_LEVEL,
  FINAL_ROUND_MS,
  ERRORS,
  validateChatRequest,
  buildSnapshot,
  proposalReply,
  buildSystemPrompt,
  toolDeclarations,
  rangeArgs,
  executeTool,
  checkTargetsChange,
  buildChatRequestBody,
  runChat,
  createChatMockSend,
  MAX_HERMES_SNAPSHOT_CHARS,
  buildHermesSnapshot,
  trimSnapshot,
  buildHermesSystemPrompt,
  parseHermesChatReply,
  runHermesChat,
  createHermesChatMockSend,
  handleChatRequest,
  pocketbaseLoaders,
};
