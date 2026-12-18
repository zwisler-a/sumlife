// Web Push delivery for the PocketBase JSVM (T13): subscriptions, the per-minute schedule run
// (fans out to Web Push and Pushy, see pushy.js) and sending one message. Crypto lives in pushCrypto.js, schedule logic in pushSchedule.js, texts in
// pushMessages.js. Load inside handlers with: const push = require(`${__hooks}/lib/push.js`);

const ERRORS = {
  not_configured:
    'Mitteilungen sind auf diesem Server nicht eingerichtet (VAPID-Schlüssel fehlen).',
  invalid_endpoint: 'Ungültige Push-Adresse.',
  invalid_keys: 'Ungültige Schlüssel des Push-Abonnements.',
  invalid_tz: 'Unbekannte Zeitzone.',
  no_channel:
    'Mitteilungen sind auf diesem Server nicht eingerichtet (weder VAPID-Schlüssel noch Pushy).',
};

/** Push services answer these when a subscription no longer exists → delete it. */
const GONE_STATUSES = [404, 410];

function lib(name) {
  return require(`${__hooks}/lib/${name}.js`);
}

/**
 * VAPID configuration from the environment (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT).
 * Returns { enabled: true, publicKeyB64, publicKey, privateKey, subject } or
 * { enabled: false, reason }.
 */
function vapidConfig() {
  const publicKeyB64 = ($os.getenv('VAPID_PUBLIC_KEY') || '').trim();
  const privateKeyB64 = ($os.getenv('VAPID_PRIVATE_KEY') || '').trim();
  if (!publicKeyB64 || !privateKeyB64) return { enabled: false, reason: 'missing' };
  try {
    const keys = lib('pushCrypto').parseVapidKeys(publicKeyB64, privateKeyB64);
    return {
      enabled: true,
      publicKeyB64: publicKeyB64,
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      subject: ($os.getenv('VAPID_SUBJECT') || '').trim() || 'mailto:admin@sumlife.invalid',
    };
  } catch (err) {
    return { enabled: false, reason: 'invalid: ' + err };
  }
}

/** Cryptographically secure random bytes (Go crypto/rand via $security). */
function randomBytes(n) {
  const hex = $security.randomStringWithAlphabet(n * 2, '0123456789abcdef');
  const out = [];
  for (let i = 0; i < n; i++) out.push(parseInt(hex.substr(i * 2, 2), 16));
  return out;
}

/**
 * Test mode (PUSH_ALLOW_HTTP=1, e2e mock push service only): plain http and any host are
 * accepted. Never set in production.
 */
function allowHttp() {
  return $os.getenv('PUSH_ALLOW_HTTP') === '1';
}

/**
 * Hosts of the browser push services (ADR-0043). Only these receive server-side POSTs, so a
 * member cannot point the cron or /push/test at an internal host (SSRF).
 * Exact names, and suffixes (leading dot) that match any subdomain.
 */
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge (Android), Samsung Internet, Opera, Brave
  '.push.services.mozilla.com', // Firefox (updates.push.services.mozilla.com)
  '.notify.windows.com', // Edge on Windows (WNS, e.g. wns2-par02p.notify.windows.com)
  'web.push.apple.com', // Safari / iOS home screen apps
];

/** True when `host` (lowercase) is one of PUSH_SERVICE_HOSTS or a subdomain of a suffix entry. */
function isPushServiceHost(host) {
  for (const entry of PUSH_SERVICE_HOSTS) {
    if (entry.charAt(0) === '.') {
      const label = host.slice(0, host.length - entry.length);
      if (
        host.length > entry.length &&
        host.endsWith(entry) &&
        /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(label)
      ) {
        return true;
      }
    } else if (host === entry) {
      return true;
    }
  }
  return false;
}

/**
 * Checks a push endpoint URL. Production: `https://<push service host>[:443]/<path>`, no user
 * info, no other port. With `testMode` (PUSH_ALLOW_HTTP=1): any http(s) URL.
 */
function isAllowedEndpoint(endpoint, testMode) {
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > 2000) return false;
  if (testMode) return /^https?:\/\/[^/\s]+\/\S*$/i.test(endpoint);
  const m = /^https:\/\/([a-z0-9.-]+)(?::443)?\/[^\s]*$/i.exec(endpoint);
  if (!m) return false;
  return isPushServiceHost(m[1].toLowerCase());
}

/**
 * Validates a subscribe request body { endpoint, keys: { p256dh, auth }, tz }.
 * Returns { value } or { error } (key of ERRORS).
 */
function validateSubscription(body) {
  const crypto = lib('pushCrypto');
  const schedule = lib('pushSchedule');
  const b = body || {};
  const endpoint = typeof b.endpoint === 'string' ? b.endpoint.trim() : '';
  if (!isAllowedEndpoint(endpoint, allowHttp())) return { error: 'invalid_endpoint' };
  const keys = b.keys || {};
  try {
    const p256dh = crypto.base64UrlDecode(String(keys.p256dh || ''));
    const auth = crypto.base64UrlDecode(String(keys.auth || ''));
    if (auth.length !== 16) throw new Error('auth');
    // throws when the key is not a valid P-256 point
    crypto.decodePoint(p256dh);
  } catch {
    return { error: 'invalid_keys' };
  }
  const tz = typeof b.tz === 'string' ? b.tz.trim() : '';
  if (!schedule.isValidTimeZone(tz)) return { error: 'invalid_tz' };
  return {
    value: { endpoint: endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, tz: tz },
  };
}

/**
 * Creates or updates the subscription for `endpoint` (one browser = one endpoint). An endpoint
 * that belonged to another account on the same device moves to the current user.
 */
function upsertSubscription(app, userId, value) {
  let record = null;
  try {
    record = app.findFirstRecordByData('push_subscriptions', 'endpoint', value.endpoint);
  } catch {
    record = null;
  }
  if (!record) record = new Record(app.findCollectionByNameOrId('push_subscriptions'));
  const sameOwner = record.getString('owner') === userId;
  record.set('owner', userId);
  record.set('endpoint', value.endpoint);
  record.set('keys', value.keys);
  record.set('tz', value.tz);
  if (!sameOwner) record.set('last_sent', {});
  app.save(record);
  return record;
}

/** Deletes the caller's subscription for `endpoint`. Returns true when one was removed. */
function removeSubscription(app, userId, endpoint) {
  try {
    const record = app.findFirstRecordByData('push_subscriptions', 'endpoint', endpoint);
    if (record.getString('owner') !== userId) return false;
    app.delete(record);
    return true;
  } catch {
    return false;
  }
}

function plain(record) {
  return JSON.parse(JSON.stringify(record));
}

/**
 * A JSON object field of a record. Read through getString, because hidden fields (users.pushy_*)
 * are left out of the record's JSON form that plain() uses.
 */
function jsonMap(record, field) {
  try {
    const raw = record.getString(field);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * Sends one message to one subscription record.
 * Returns { ok, status, gone, error? }. Gone subscriptions (404/410) are deleted.
 */
function sendToSubscription(app, record, payload, vapid, nowMs) {
  const crypto = lib('pushCrypto');
  const sub = plain(record);
  // Subscriptions stored before the host allowlist (or with a since-removed host) are never
  // contacted; they cannot be fixed by retrying, so they are dropped like a gone subscription.
  if (!isAllowedEndpoint(sub.endpoint, allowHttp())) {
    try {
      app.delete(record);
    } catch {
      // already gone
    }
    return { ok: false, status: 0, gone: true, error: 'endpoint not allowed' };
  }
  let request;
  try {
    request = crypto.buildPushRequest(sub, payload, vapid, nowMs, randomBytes);
  } catch (err) {
    return { ok: false, status: 0, gone: false, error: 'encrypt: ' + err };
  }
  let res;
  try {
    res = $http.send({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: new Uint8Array(request.body),
      timeout: 15,
    });
  } catch (err) {
    return { ok: false, status: 0, gone: false, error: 'send: ' + err };
  }
  const status = res.statusCode;
  if (status >= 200 && status < 300) return { ok: true, status: status, gone: false };
  if (GONE_STATUSES.indexOf(status) >= 0) {
    try {
      app.delete(record);
    } catch {
      // already gone
    }
    return { ok: false, status: status, gone: true };
  }
  return { ok: false, status: status, gone: false, error: 'status ' + status };
}

function findAll(app, collection, filter, params, sort) {
  const out = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const batch = app.findRecordsByFilter(
      collection,
      filter,
      sort || 'created',
      pageSize,
      offset,
      params,
    );
    if (!batch || batch.length === 0) break;
    for (const r of batch) out.push(r);
    if (batch.length < pageSize) break;
  }
  return out;
}

/**
 * Numbers for the Monday summary of the week before `mondayDate` (local dates in `tz`).
 * The target is the average of the per-day targets of the logged days, computed like Heute and
 * Fortschritt (ADR-0038): the version valid on each day, training/rest-day targets (NUT-9) and
 * the activity bonus (INT-4).
 */
function weeklyStats(app, owner, mondayDate, tz) {
  const schedule = lib('pushSchedule');
  const share = lib('share');
  const week = schedule.previousWeek(mondayDate);
  const params = { o: owner, from: week.from, to: week.to };
  const entries = findAll(
    app,
    'log_entries',
    'owner = {:o} && date >= {:from} && date <= {:to} && deleted = false',
    params,
  );
  const kcalByDate = {};
  for (const e of entries) {
    const n = plain(e).nutrients || {};
    const date = e.getString('date');
    kcalByDate[date] = (kcalByDate[date] || 0) + (Number(n.kcal) || 0);
  }
  const dates = Object.keys(kcalByDate);
  let total = 0;
  for (const d of dates) total += kcalByDate[d];

  let profile = null;
  try {
    const profiles = app.findRecordsByFilter(
      'profiles',
      'owner = {:o} && deleted = false',
      '-modified_at',
      1,
      0,
      { o: owner },
    );
    if (profiles.length > 0) profile = plain(profiles[0]);
  } catch {
    // keep defaults
  }
  const showNumbers = profile ? !!profile.show_calories && !profile.no_numbers : true;

  let targetKcal = 0;
  if (dates.length > 0) {
    const clock = schedule.makeClock();
    const zone = tz || 'UTC';
    // workout instants pre-filtered with a two-day margin for any time zone offset
    const fromMs = Date.parse(week.from + 'T00:00:00Z') - 2 * 86400000;
    const toMs = Date.parse(week.to + 'T00:00:00Z') + 3 * 86400000;
    const workoutDates = {};
    if (profile && profile.training_days) {
      const workouts = findAll(
        app,
        'workouts',
        'owner = {:o} && deleted = false && start >= {:fromMs} && start <= {:toMs}',
        { o: owner, fromMs: fromMs, toMs: toMs },
      );
      for (const w of workouts) workoutDates[clock(zone, w.getFloat('start')).date] = true;
    }
    const targetsByDate = share.dayTargetsKcal({
      dates: dates,
      targets: findAll(
        app,
        'targets',
        'owner = {:o} && valid_from <= {:to} && deleted = false',
        params,
      ).map(plain),
      profile: profile,
      workoutDates: workoutDates,
      activityDays: findAll(
        app,
        'activity_days',
        'owner = {:o} && date >= {:from} && date <= {:to} && deleted = false',
        params,
      ).map(plain),
    });
    targetKcal = share.averageTargetKcal(dates, targetsByDate);
  }

  return {
    daysLogged: dates.length,
    days: 7,
    avgKcal: dates.length ? total / dates.length : 0,
    targetKcal: targetKcal,
    showNumbers: showNumbers,
  };
}

/**
 * Changes a `last_sent` map (push_subscriptions.last_sent or users.pushy_last_sent) inside a
 * transaction (PocketBase serialises write transactions, so this reads the latest committed
 * value). `mutate(current)` edits the map in place and returns its result. Returns that result,
 * or null when the record is gone.
 */
function updateLastSentField(app, collection, id, field, mutate, today) {
  const schedule = lib('pushSchedule');
  let result = null;
  app.runInTransaction((txApp) => {
    let fresh;
    try {
      fresh = txApp.findRecordById(collection, id);
    } catch {
      return;
    }
    const current = jsonMap(fresh, field);
    result = mutate(current);
    fresh.set(field, schedule.pruneLastSent(current, today, 14));
    txApp.save(fresh);
  });
  return result;
}

/** updateLastSentField for a push subscription. */
function updateLastSent(app, subscriptionId, mutate, today) {
  return updateLastSentField(app, 'push_subscriptions', subscriptionId, 'last_sent', mutate, today);
}

/** Marks the due items as sent for `date` unless another run did; returns the ones claimed. */
function claimDue(due) {
  return (current) => {
    const mine = [];
    for (const item of due) {
      if (current[item.key] === item.date) continue;
      current[item.key] = item.date;
      mine.push(item);
    }
    return mine;
  };
}

/** Undoes claims so the next run retries them. */
function releaseClaims(release) {
  return (current) => {
    for (const item of release) {
      if (current[item.key] === item.date) delete current[item.key];
    }
    return release;
  };
}

/** Server errors / network failures are retried next minute; client errors will not heal. */
function retryable(status) {
  return status === 0 || status >= 500 || status === 429;
}

/** The message (pushMessages.js payload) for one due item. */
function payloadFor(app, owner, item, tz) {
  const messages = lib('pushMessages');
  return item.kind === 'weekly'
    ? messages.weeklySummary(weeklyStats(app, owner, item.date, tz))
    : messages.logReminder(item.label, item.key.replace('reminder:', ''));
}

/** Enabled reminders of a user, cached per run. */
function remindersOf(app, cache, owner) {
  if (!cache[owner]) {
    cache[owner] = findAll(app, 'reminders', 'owner = {:o} && enabled = true && deleted = false', {
      o: owner,
    }).map(plain);
  }
  return cache[owner];
}

/** Web Push part of a schedule run: every subscription in its own time zone. */
function runWebPush(app, nowMs, owner, vapid, clock, remindersCache, report) {
  const schedule = lib('pushSchedule');
  const subs = owner
    ? findAll(app, 'push_subscriptions', 'owner = {:o}', { o: owner })
    : findAll(app, 'push_subscriptions', 'id != ""', {});
  report.subscriptions = subs.length;

  for (const sub of subs) {
    const owner = sub.getString('owner');
    const tz = sub.getString('tz') || 'UTC';
    const due = schedule.dueNotifications({
      nowMs: nowMs,
      tz: tz,
      reminders: remindersOf(app, remindersCache, owner),
      lastSent: plain(sub).last_sent || {},
      clock: clock,
    });
    if (due.length === 0) continue;

    // Claim before sending: concurrent runs (cron + manual trigger) must not send twice.
    const today = clock(tz, nowMs).date;
    const claimed = updateLastSent(app, sub.id, claimDue(due), today);
    if (!claimed) continue; // subscription removed meanwhile

    const release = [];
    for (const item of claimed) {
      const result = sendToSubscription(app, sub, payloadFor(app, owner, item, tz), vapid, nowMs);
      if (result.gone) {
        report.removed++;
        break;
      }
      if (result.ok) {
        report.sent.push({ subscription: sub.id, key: item.key });
        continue;
      }
      report.failed.push({ subscription: sub.id, key: item.key, error: result.error });
      app.logger().warn('Push failed', 'subscription', sub.id, 'error', String(result.error));
      if (retryable(result.status)) release.push(item);
    }
    if (release.length) updateLastSent(app, sub.id, releaseClaims(release), today);
  }
}

/**
 * Pushy part of a schedule run: every user with pushy_enabled, in the time zone stored with the
 * settings. One user's failure (or exception) never stops the others; when Pushy is unreachable,
 * the remaining users are skipped this minute (their reminders stay due for the next run).
 */
function runPushy(app, nowMs, owner, config, clock, remindersCache, report) {
  const schedule = lib('pushSchedule');
  const pushy = lib('pushy');
  const filter = 'pushy_enabled = true && pushy_topic != ""';
  const users = owner
    ? findAll(app, 'users', 'id = {:o} && ' + filter, { o: owner })
    : findAll(app, 'users', filter, {});
  report.pushy.users = users.length;
  const base = pushy.appUrl(app, '');
  let unreachable = false;

  for (const user of users) {
    if (unreachable) break;
    try {
      const tz = user.getString('pushy_tz') || 'UTC';
      const topic = user.getString('pushy_topic');
      if (!pushy.isValidTopic(topic)) continue;
      const due = schedule.dueNotifications({
        nowMs: nowMs,
        tz: tz,
        reminders: remindersOf(app, remindersCache, user.id),
        lastSent: jsonMap(user, 'pushy_last_sent'),
        clock: clock,
      });
      if (due.length === 0) continue;

      const today = clock(tz, nowMs).date;
      const claimed = updateLastSentField(
        app,
        'users',
        user.id,
        'pushy_last_sent',
        claimDue(due),
        today,
      );
      if (!claimed) continue; // user deleted meanwhile

      const release = [];
      for (const item of claimed) {
        if (unreachable) {
          release.push(item);
          continue;
        }
        const payload = payloadFor(app, user.id, item, tz);
        const kind = item.kind === 'weekly' ? 'weekly' : 'reminder';
        const result = pushy.send(config.url, pushy.buildNotification(topic, payload, kind, base));
        if (result.ok) {
          report.pushy.sent.push({ user: user.id, key: item.key });
          continue;
        }
        report.pushy.failed.push({ user: user.id, key: item.key, error: result.error });
        app.logger().warn('Pushy failed', 'user', user.id, 'error', String(result.error));
        if (retryable(result.status)) release.push(item);
        if (result.status === 0) unreachable = true;
      }
      if (release.length) {
        updateLastSentField(
          app,
          'users',
          user.id,
          'pushy_last_sent',
          releaseClaims(release),
          today,
        );
      }
    } catch (err) {
      report.pushy.failed.push({ user: user.id, key: '', error: 'run: ' + err });
      app.logger().warn('Pushy run failed', 'user', user.id, 'error', String(err));
    }
  }
}

/**
 * One schedule run (cron every minute, or the superuser route with a fixed `nowMs`): sends what
 * is due to every enabled channel — Web Push subscriptions (VAPID keys set) and Pushy (PUSHY_URL
 * set, user opted in). `owner` (optional) limits the run to one user (superuser route, tests).
 * Returns a report { enabled, subscriptions, sent: [{ subscription, key }], failed, removed,
 * pushy: { enabled, users, sent: [{ user, key }], failed } }.
 */
function runSchedule(app, nowMs, owner) {
  const schedule = lib('pushSchedule');
  const vapid = vapidConfig();
  const pushyConfig = lib('pushy').pushyConfig();
  const report = {
    subscriptions: 0,
    sent: [],
    failed: [],
    removed: 0,
    enabled: vapid.enabled,
    pushy: { enabled: pushyConfig.enabled, users: 0, sent: [], failed: [] },
  };
  const clock = schedule.makeClock();
  const remindersCache = {};
  if (vapid.enabled) runWebPush(app, nowMs, owner, vapid, clock, remindersCache, report);
  if (pushyConfig.enabled) runPushy(app, nowMs, owner, pushyConfig, clock, remindersCache, report);
  return report;
}

/**
 * Sends the test message to all Web Push subscriptions of a user and, when enabled, to the
 * user's Pushy topic. Returns { sent, failed, pushy: 'sent' | 'failed' | 'off' } (the Pushy
 * message counts in sent/failed too), or { error: 'no_channel' } when no channel exists.
 */
function sendTest(app, userId, nowMs) {
  const vapid = vapidConfig();
  const pushy = lib('pushy');
  const pushyConfig = pushy.pushyConfig();
  if (!vapid.enabled && !pushyConfig.enabled) return { error: 'no_channel' };
  const message = lib('pushMessages').testMessage();
  let sent = 0;
  let failed = 0;
  if (vapid.enabled) {
    const subs = findAll(app, 'push_subscriptions', 'owner = {:o}', { o: userId });
    for (const sub of subs) {
      const result = sendToSubscription(app, sub, message, vapid, nowMs);
      if (result.ok) sent++;
      else failed++;
    }
  }
  let pushyState = 'off';
  if (pushyConfig.enabled) {
    const user = app.findRecordById('users', userId);
    const topic = user.getString('pushy_topic');
    if (user.getBool('pushy_enabled') && pushy.isValidTopic(topic)) {
      const notification = pushy.buildNotification(topic, message, 'test', pushy.appUrl(app, ''));
      const result = pushy.send(pushyConfig.url, notification);
      if (result.ok) {
        sent++;
        pushyState = 'sent';
      } else {
        failed++;
        pushyState = 'failed';
        app.logger().warn('Pushy test failed', 'user', userId, 'error', String(result.error));
      }
    }
  }
  return { sent: sent, failed: failed, pushy: pushyState };
}

module.exports = {
  ERRORS,
  vapidConfig,
  randomBytes,
  PUSH_SERVICE_HOSTS,
  isPushServiceHost,
  isAllowedEndpoint,
  validateSubscription,
  upsertSubscription,
  removeSubscription,
  sendToSubscription,
  weeklyStats,
  runSchedule,
  sendTest,
  updateLastSentField,
  jsonMap,
};
