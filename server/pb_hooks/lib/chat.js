/// <reference path="../../pb_data/types.d.ts" />
// Chat assistant (ADR-0076): POST /api/sumlife/ai/chat { messages, today, tz } →
// { reply, proposals }. Gemini answers with function calling: read tools run here against the
// user's own records (scoped by owner); "propose_*" tools never write — they return proposals
// (log entries, a recipe) that the client shows for confirmation and saves locally.
// The conversation lives on the client; the server is stateless and logs no message text.

const MAX_MESSAGES = 30;
const MAX_MESSAGE_CHARS = 2000;
const MAX_TOOL_ROUNDS = 5;
const MAX_RANGE_DAYS = 92;
const MAX_WEIGHT_DAYS = 366;
const MAX_PROPOSALS = 3;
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

/** System instruction with the current date/time and the user's "Keine Zahlen" setting. */
function buildSystemPrompt(context) {
  const lines = [
    'Du bist der Assistent der Ernährungs-App Sumlife. Du hilfst einer Person, ihre Ernährung, ' +
      'ihr Training und ihr Gewicht zu verstehen, Mahlzeiten einzutragen und Rezepte anzulegen.',
    'Antworte immer auf Deutsch, freundlich, kurz und konkret (meist 2–6 Sätze oder eine kurze ' +
      'Liste). Duze die Person.',
    'Heute ist ' +
      WEEKDAYS[weekdayIndex(context.today)] +
      ', der ' +
      context.today +
      (context.time ? ', ' + context.time + ' Uhr' : '') +
      '. Rechne relative Angaben wie „gestern“ oder „letzte Woche“ selbst in Daten um ' +
      '(Wochen beginnen am Montag).',
    'Lies Daten immer mit den Werkzeugen, statt zu raten. Erfinde keine Einträge, Werte oder ' +
      'Trainings. Wenn Daten fehlen, sag das.',
    'Einträge: Wenn die Person etwas gegessen hat oder eintragen möchte, rufe ' +
      'propose_log_entries auf (eine Position pro Lebensmittel, Menge in Gramm bzw. ml, ' +
      'realistische Nährwerte pro 100 g für in Deutschland übliche Lebensmittel). ' +
      'Gespeichert wird erst, wenn die Person die Vorschau bestätigt — sag ihr das kurz.',
    'Rezepte: Wenn die Person kochen will oder ein Rezept möchte, rufe propose_recipe mit den ' +
      'Zutaten (Gramm für das ganze Rezept) und der Portionenzahl auf und beschreibe die ' +
      'Zubereitung in deiner Antwort in wenigen Schritten. Prüfe vorher mit list_recipes, ob es ' +
      'das Rezept schon gibt, wenn die Person danach fragt.',
    'Bewertungen: Vergleiche mit den Zielen der Person (get_profile), nenne Durchschnitte und ' +
      'Auffälligkeiten und gib ein bis drei konkrete, alltagstaugliche Tipps.',
    'Training: Nutze get_activity für Schritte, aktive Kalorien und Trainingseinheiten.',
    'Du stellst keine Diagnosen. Bei Beschwerden, Essstörungen oder Krankheiten empfiehl ' +
      'ärztlichen Rat oder eine Ernährungsfachkraft.',
    'Formatierung: einfache Absätze, Listen mit „- “, **fett** nur sparsam. Keine Tabellen, ' +
      'keine Überschriften.',
  ];
  if (context.noNumbers) {
    lines.push(
      'WICHTIG: Die Person hat „Keine Zahlen“ eingestellt. Nenne keine Kalorien, Nährwerte, ' +
        'Gramm-Zahlen zu Nährstoffen oder Gewichtszahlen. Beschreibe qualitativ (z. B. „viel ' +
        'Gemüse“, „eher wenig Eiweiß“).',
    );
  }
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
      name: 'list_recipes',
      description: 'Die gespeicherten Rezepte der Person mit Portionen und Nährwerten pro Portion.',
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
      name: 'propose_recipe',
      description:
        'Schlägt ein neues Rezept zum Speichern vor. Speichert NICHT: die Person sieht eine ' +
        'Vorschau und bestätigt selbst. Die Zubereitung beschreibst du in deiner Antwort.',
      parameters: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING', description: 'Name des Rezepts' },
          servings: { type: 'NUMBER', description: 'Anzahl Portionen' },
          items: foodItemsParam('Menge der Zutat für das ganze Rezept in g (Flüssigkeiten in ml)'),
        },
        required: ['name', 'servings', 'items'],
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

  list_recipes(args, ctx) {
    return {
      recipes: ctx.load.recipes().map((r) => {
        const n = r.nutrients_per_serving || {};
        return {
          name: String(r.name || ''),
          servings: num(r.yield_servings),
          ingredients: (r.items || []).map((i) => String(i.name || '')).slice(0, 20),
          per_serving: macroTotals(n),
        };
      }),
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
    let date = args && isDate(args.date) ? args.date : ctx.today;
    // only nearby days: a typo must not put entries years away
    if (Math.abs(daysBetween(ctx.today, date)) > 31) date = ctx.today;
    const time = args && TIME_RE.test(String(args.time || '')) ? args.time : ctx.time;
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

  propose_recipe(args, ctx) {
    if (ctx.proposals.length >= MAX_PROPOSALS) return { error: 'Zu viele Vorschläge auf einmal.' };
    const gemini = lib('gemini.js');
    const name = args && typeof args.name === 'string' ? args.name.trim().slice(0, 120) : '';
    if (!name) return { error: 'Name fehlt' };
    const servings = Math.round(num(args.servings));
    if (servings < 1 || servings > 50)
      return { error: 'Portionen müssen zwischen 1 und 50 liegen' };
    const raw = foodItemsArg(args && args.items, { confidence: 'medium' });
    const checked = gemini.validateFoodsResult({ items: raw });
    if (!checked.ok || checked.value.items.length === 0) {
      return { error: 'Keine gültigen Zutaten: ' + (checked.error || 'Liste leer') };
    }
    const items = ctx.matchItems(checked.value.items);
    ctx.proposals.push({ type: 'recipe', name: name, servings: servings, items: items });
    const kcal = items.reduce((s, i) => s + (num(i.nutrients_per_100.kcal) * i.grams) / 100, 0);
    return {
      status: 'Vorschau angezeigt, noch NICHT gespeichert. Die Person prüft und speichert sie.',
      ingredients: items.length,
      kcal_per_serving: Math.round(kcal / servings),
    };
  },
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

function buildChatRequestBody(contents, context) {
  const gemini = lib('gemini.js');
  return {
    systemInstruction: { parts: [{ text: buildSystemPrompt(context) }] },
    contents: contents,
    tools: [{ functionDeclarations: toolDeclarations() }],
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    generationConfig: {
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: context.thinkingLevel || gemini.DEFAULT_THINKING_LEVEL },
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
 * The function-calling loop. input: { messages, today, time, noNumbers, thinkingLevel };
 * deps: { send, sleep, apiKey, model, apiBase, retryBaseMs }; ctx: tool context (load, proposals,
 * matchItems, today, time, nowMs, localDate, localTime).
 * Returns { ok: true, reply, proposals, attempts, rounds } or { ok: false, error, detail, attempts }.
 */
function runChat(input, deps, ctx) {
  const gemini = lib('gemini.js');
  const contents = historyContents(input.messages);
  const model = deps.model || gemini.DEFAULT_MODEL;
  const base = (deps.apiBase || gemini.DEFAULT_API_BASE).replace(/\/$/, '');
  let attempts = 0;
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const request = {
      url: base + '/models/' + encodeURIComponent(model) + ':generateContent',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': deps.apiKey || '' },
      body: JSON.stringify(buildChatRequestBody(contents, input)),
      timeout: gemini.TIMEOUT_SECONDS,
    };
    const sent = gemini.sendGenerate(request, deps);
    attempts += sent.attempts;
    if (!sent.ok) return { ok: false, error: sent.error, detail: sent.detail, attempts: attempts };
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
    const calls = content.parts.filter((p) => p && p.functionCall);
    if (calls.length === 0 || round === MAX_TOOL_ROUNDS) {
      const text = candidateText(content);
      if (!text && ctx.proposals.length === 0) {
        return {
          ok: false,
          error: gemini.aiError('invalid_output'),
          detail: calls.length ? 'too many tool rounds' : 'empty answer',
          attempts: attempts,
        };
      }
      return {
        ok: true,
        reply: text || 'Ich habe dir unten einen Vorschlag vorbereitet. Prüfe ihn und bestätige.',
        proposals: ctx.proposals,
        attempts: attempts,
        rounds: round,
      };
    }
    // keep the model turn as sent (Gemini 3 needs its thought signatures back)
    contents.push({ role: 'model', parts: content.parts });
    contents.push({
      role: 'user',
      parts: calls.map((p) => {
        const response = {
          name: p.functionCall.name,
          response: { result: executeTool(p.functionCall.name, p.functionCall.args, ctx) },
        };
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

const MOCK_RECIPE = {
  name: 'Linsen-Curry',
  servings: 2,
  items: [
    {
      name_de: 'Rote Linsen, getrocknet',
      grams: 150,
      nutrients_per_100: {
        kcal: 343,
        protein_g: 24,
        carbs_g: 50,
        fat_g: 1.5,
        sugar_g: 2,
        sat_fat_g: 0.2,
        fibre_g: 11,
        salt_g: 0,
      },
    },
    {
      name_de: 'Kokosmilch',
      grams: 200,
      nutrients_per_100: {
        kcal: 197,
        protein_g: 2,
        carbs_g: 3,
        fat_g: 20,
        sugar_g: 2.5,
        sat_fat_g: 18,
        fibre_g: 0,
        salt_g: 0.05,
      },
    },
    {
      name_de: 'Tomaten, gehackt (Dose)',
      grams: 400,
      nutrients_per_100: {
        kcal: 21,
        protein_g: 1.1,
        carbs_g: 3.5,
        fat_g: 0.2,
        sugar_g: 3,
        sat_fat_g: 0,
        fibre_g: 1,
        salt_g: 0.1,
      },
    },
  ],
};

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
    case 'propose_recipe':
      return (
        'Hier ist ein Vorschlag für ein Linsen-Curry mit 2 Portionen (etwa ' +
        fmt(result.kcal_per_serving) +
        ' kcal pro Portion).\n\n- Linsen mit Tomaten und Kokosmilch 15 Minuten köcheln lassen\n' +
        '- Mit Curry, Salz und Pfeffer abschmecken\n\nSpeichere das Rezept unten, wenn es dir gefällt.'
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
 * Scripted transport for GEMINI_MOCK: the last user message picks one tool by keyword
 * (Rezept/kochen → propose_recipe, gegessen/hatte/eintragen → propose_log_entries,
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
    if (response) return mockText(mockAnswer(response.name, response.response.result));
    const text = String((last.parts[0] && last.parts[0].text) || '').toLowerCase();
    const week = { from_date: addDays(today, -6), to_date: today };
    if (/rezept|kochen/.test(text)) return mockCall('propose_recipe', MOCK_RECIPE);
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
    recipes: () => list('recipes', 'owner = {:o} && deleted = false', {}, '-modified_at', 50),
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
  const chatInput = {
    messages: input.messages,
    today: input.today,
    time: time,
    noNumbers: !!(profile && (profile.no_numbers || profile.show_calories === false)),
    thinkingLevel: $os.getenv('GEMINI_THINKING_LEVEL') || gemini.DEFAULT_THINKING_LEVEL,
  };
  const mock = config.geminiMockEnabled();
  const deps = mock
    ? {
        send: createChatMockSend(input.today, e.request.header.get('X-Sumlife-Mock-Scenario')),
        sleep: function () {},
        retryBaseMs: 0,
      }
    : {
        apiKey: $os.getenv('GEMINI_API_KEY'),
        model: $os.getenv('GEMINI_MODEL') || gemini.DEFAULT_MODEL,
        apiBase: $os.getenv('GEMINI_API_BASE') || gemini.DEFAULT_API_BASE,
        send: function (req) {
          return $http.send(req);
        },
        sleep: function (ms) {
          sleep(ms);
        },
      };

  const started = Date.now();
  const result = runChat(chatInput, deps, ctx);
  if (mock) e.response.header().set('X-Sumlife-Ai-Mock', '1');
  if (!result.ok) {
    // never log the conversation
    $app
      .logger()
      .warn(
        'Gemini chat failed',
        'code',
        result.error.code,
        'detail',
        result.detail,
        'attempts',
        result.attempts,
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
      'Gemini chat',
      'ms',
      Date.now() - started,
      'rounds',
      result.rounds,
      'proposals',
      result.proposals.length,
    );
  return e.json(200, { reply: result.reply, proposals: result.proposals });
}

module.exports = {
  MAX_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_TOOL_ROUNDS,
  MAX_RANGE_DAYS,
  ERRORS,
  validateChatRequest,
  buildSystemPrompt,
  toolDeclarations,
  rangeArgs,
  executeTool,
  buildChatRequestBody,
  runChat,
  createChatMockSend,
  handleChatRequest,
};
