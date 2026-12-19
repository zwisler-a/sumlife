// Pushy delivery channel for reminders (ADR pending-pushy-channel): the owner's self-hosted push
// server (https://github.com/zwisler-a/pushy) delivers to devices subscribed to a topic.
// Server-wide switch: PUSHY_URL (e.g. http://pushy:3000, reached on the internal Docker network,
// no auth header). Per user: users.pushy_enabled / pushy_topic / pushy_tz / pushy_last_sent
// (migration 1797200000_pushy.js), edited through /api/sumlife/push/pushy.
// Texts come from pushMessages.js, the schedule from pushSchedule.js; the per-minute run that fans
// out to both channels is in push.js.
// Load inside handlers with: const pushy = require(`${__hooks}/lib/pushy.js`);

const ERRORS = {
  not_configured: 'Pushy ist auf diesem Server nicht eingerichtet.',
  invalid_topic:
    'Ungültiges Thema. Es muss mit „/“ beginnen und darf nur Buchstaben, Ziffern, „-“, „_“, „.“ und „/“ enthalten (höchstens 255 Zeichen).',
  invalid_tz: 'Unbekannte Zeitzone.',
};

/** Pushy stores topics as varchar(255) and rejects longer ones. */
const TOPIC_MAX = 255;
/** "/a/b-c_d.e": leading slash, non-empty segments, no wildcards ("*" matches in Pushy). */
const TOPIC_PATTERN = '^/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$';
const TOPIC_RE = new RegExp(TOPIC_PATTERN);
/** Prefix of the default topic: /sumlife/<slug of the user's name>. */
const TOPIC_PREFIX = '/sumlife/';
const SLUG_MAX = 40;
/** Seconds to wait for Pushy; the cron runs every minute and must not stall on it. */
const TIMEOUT_SECONDS = 5;
/** Accent colour in the Pushy Android app (Sumlife primary green). */
const COLOR = '#15803d';

/**
 * Normalised PUSHY_URL ('' when unset or not an http(s) origin). The URL is admin-configured, so
 * plain http is allowed (internal Docker network); users never supply URLs.
 */
function pushyUrl(env) {
  const raw = String(env === undefined ? $os.getenv('PUSHY_URL') || '' : env || '').trim();
  if (!/^https?:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(raw)) return '';
  return raw.replace(/\/+$/, '');
}

/** { enabled, url } — Pushy is available when PUSHY_URL is set. */
function pushyConfig() {
  const url = pushyUrl();
  return { enabled: !!url, url: url };
}

/** Lowercase ASCII slug: umlauts transliterated, everything else non-alphanumeric → '-'. */
function slugify(value) {
  const map = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', é: 'e', è: 'e', á: 'a', à: 'a', ç: 'c' };
  let s = String(value || '')
    .toLowerCase()
    .replace(/[äöüßéèáàç]/g, (c) => map[c]);
  s = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > SLUG_MAX) s = s.slice(0, SLUG_MAX).replace(/-+$/, '');
  return s;
}

/** Default topic for a user: /sumlife/<name slug>, else the e-mail local part, else /sumlife/user. */
function defaultTopic(name, email) {
  const local = String(email || '').split('@')[0];
  const slug = slugify(name) || slugify(local) || 'user';
  return TOPIC_PREFIX + slug;
}

function isValidTopic(topic) {
  return typeof topic === 'string' && topic.length <= TOPIC_MAX && TOPIC_RE.test(topic);
}

/** Trims and validates a topic. Returns { value } or { error: 'invalid_topic' }. */
function normalizeTopic(input) {
  const topic = typeof input === 'string' ? input.trim() : '';
  return isValidTopic(topic) ? { value: topic } : { error: 'invalid_topic' };
}

/** Public app URL from PocketBase's "Application URL" setting — only when it is https. */
function appUrl(app, path) {
  let base = '';
  try {
    base = String(app.settings().meta.appURL || '').trim();
  } catch {
    base = '';
  }
  if (!/^https:\/\/[^\s/?#@]+/i.test(base)) return '';
  return base.replace(/\/+$/, '') + (path || '/');
}

/** Pushy fields per message kind (priority, symbol, ttl in seconds). */
const KINDS = {
  // one Android channel per topic takes the importance of its first message → same priority
  reminder: { priority: 'default', symbol: 'alarm', ttl: 2 * 60 * 60 },
  weekly: { priority: 'default', symbol: 'chart', ttl: 24 * 60 * 60 },
  test: { priority: 'default', symbol: 'check', ttl: 60 * 60 },
};

/**
 * JSON body for POST {PUSHY_URL}/api/admin/notify from a pushMessages payload
 * ({ title, body, url, tag }). `kind`: reminder | weekly | test. `base` is the https app URL
 * ('' → no url field).
 */
function buildNotification(topic, payload, kind, base) {
  const k = KINDS[kind] || KINDS.reminder;
  const n = {
    topic: topic,
    title: payload.title,
    body: payload.body,
    tag: 'sumlife-' + String(payload.tag || kind),
    ttl: k.ttl,
    priority: k.priority,
    symbol: k.symbol,
    color: COLOR,
  };
  if (base && /^https:\/\//.test(base)) {
    n.url = base.replace(/\/+$/, '') + (payload.url || '/');
  }
  return n;
}

/**
 * Sends one notification to Pushy. Returns { ok, status, error? }; never throws.
 * Errors carry the status or a short reason, never the URL or the message text.
 */
function send(url, notification) {
  let res;
  try {
    res = $http.send({
      url: url + '/api/admin/notify',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(notification),
      timeout: TIMEOUT_SECONDS,
    });
  } catch (err) {
    const reason = String(err).split('\n')[0].slice(0, 200);
    return { ok: false, status: 0, error: 'send: ' + reason };
  }
  const status = res.statusCode;
  if (status >= 200 && status < 300) return { ok: true, status: status };
  return { ok: false, status: status, error: 'status ' + status };
}

/** Pushy settings of a user record (hidden fields) for the settings screen. */
function userSettings(user) {
  const fallback = defaultTopic(user.getString('name'), user.getString('email'));
  return {
    available: pushyConfig().enabled,
    enabled: user.getBool('pushy_enabled'),
    topic: user.getString('pushy_topic') || fallback,
    default_topic: fallback,
    tz: user.getString('pushy_tz'),
  };
}

/**
 * Validates a settings update { enabled, topic?, tz? }. An empty topic means the default.
 * Returns { value: { enabled, topic, tz } } or { error } (key of ERRORS).
 */
function validateSettings(body, user) {
  const schedule = require(`${__hooks}/lib/pushSchedule.js`);
  const b = body || {};
  const enabled = b.enabled === true;
  let topic = typeof b.topic === 'string' ? b.topic.trim() : '';
  if (!topic) topic = defaultTopic(user.getString('name'), user.getString('email'));
  const checked = normalizeTopic(topic);
  if (checked.error) return { error: checked.error };
  const tz = typeof b.tz === 'string' ? b.tz.trim() : '';
  if (tz && !schedule.isValidTimeZone(tz)) return { error: 'invalid_tz' };
  if (enabled && !pushyConfig().enabled) return { error: 'not_configured' };
  return { value: { enabled: enabled, topic: checked.value, tz: tz } };
}

/** Stores validated settings on the user. A changed topic starts with a fresh last_sent. */
function saveSettings(app, user, value) {
  if (user.getString('pushy_topic') !== value.topic) user.set('pushy_last_sent', {});
  user.set('pushy_enabled', value.enabled);
  user.set('pushy_topic', value.topic);
  if (value.tz) user.set('pushy_tz', value.tz);
  app.save(user);
  return user;
}

module.exports = {
  ERRORS,
  TOPIC_MAX,
  TOPIC_PATTERN,
  TIMEOUT_SECONDS,
  KINDS,
  pushyUrl,
  pushyConfig,
  slugify,
  defaultTopic,
  isValidTopic,
  normalizeTopic,
  appUrl,
  buildNotification,
  send,
  userSettings,
  validateSettings,
  saveSettings,
};
