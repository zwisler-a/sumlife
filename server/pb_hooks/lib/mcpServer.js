// PocketBase side of the built-in MCP server (ADR-0087): access tokens, the data adapter the
// tools in lib/mcp.js work on, and the route handlers used by mcp.pb.js.
//
// Load inside handlers with: const server = require(`${__hooks}/lib/mcpServer.js`);

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const DEFAULT_TZ = 'Europe/Berlin';
/** Fields PocketBase manages itself; never copied onto a record. */
const SYSTEM_FIELDS = { id: 1, created: 1, updated: 1, collectionId: 1, collectionName: 1 };

/** Loads a sibling lib in the JSVM (__hooks) and in Node tests (relative path). */
function lib(name) {
  if (typeof __hooks !== 'undefined') return require(`${__hooks}/lib/${name}`);
  return require('./' + name);
}

function plain(record) {
  return JSON.parse(JSON.stringify(record));
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function pbDateToMs(value) {
  const ms = Date.parse(String(value || '').replace(' ', 'T'));
  return isFinite(ms) ? ms : 0;
}

// ---------------------------------------------------------------- tokens

function hashToken(token) {
  return $security.sha256(token);
}

/** The token record for an Authorization header, or null (missing, malformed, unknown, revoked). */
function authenticate(app, header) {
  const mcp = lib('mcp.js');
  const token = mcp.bearerToken(header);
  if (!mcp.isTokenFormat(token)) return null;
  const hash = hashToken(token);
  let record = null;
  try {
    record = app.findFirstRecordByData('api_tokens', 'token_hash', hash);
  } catch {
    return null;
  }
  // the lookup goes through an index; compare once more in constant time
  if (!record || !$security.equal(record.getString('token_hash'), hash)) return null;
  try {
    app.findRecordById('users', record.getString('user'));
  } catch {
    return null;
  }
  return record;
}

function tokenJson(r) {
  return {
    id: r.id,
    name: r.getString('name'),
    prefix: r.getString('prefix'),
    scope: r.getString('scope'),
    created: r.getString('created'),
    last_used: r.getString('last_used'),
  };
}

function listTokens(app, userId) {
  return app
    .findRecordsByFilter('api_tokens', 'user = {:u}', '-created', 100, 0, { u: userId })
    .map(tokenJson);
}

/** Creates a token; returns `{ ok, value }` with the plaintext token (shown once) or an error. */
function createToken(app, userId, body) {
  const mcp = lib('mcp.js');
  const checked = mcp.validateTokenCreate(body);
  if (!checked.ok) return checked;
  const existing = app.findRecordsByFilter('api_tokens', 'user = {:u}', '', 0, 0, { u: userId });
  if (existing.length >= mcp.MAX_TOKENS_PER_USER) {
    return { ok: false, field: 'name', code: 'too_many' };
  }
  const schedule = lib('pushSchedule.js');
  const token = mcp.newToken((n, alphabet) => $security.randomStringWithAlphabet(n, alphabet));
  const r = new Record(app.findCollectionByNameOrId('api_tokens'));
  r.set('user', userId);
  r.set('name', checked.value.name);
  r.set('token_hash', hashToken(token));
  r.set('prefix', mcp.tokenDisplayPrefix(token));
  r.set('scope', checked.value.scope);
  r.set('tz', schedule.isValidTimeZone(checked.value.tz) ? checked.value.tz : '');
  app.save(r);
  return { ok: true, value: Object.assign(tokenJson(r), { token: token }) };
}

/** Deletes one of the user's tokens; false when it does not exist or belongs to someone else. */
function revokeToken(app, userId, id) {
  let r;
  try {
    r = app.findRecordById('api_tokens', id);
  } catch {
    return false;
  }
  if (r.getString('user') !== userId) return false;
  app.delete(r);
  return true;
}

// ---------------------------------------------------------------- data adapter

function newId() {
  return $security.randomStringWithAlphabet(15, ID_ALPHABET);
}

/** Creates or updates a record from a plain object (system fields are left to PocketBase). */
function saveRecord(app, collection, obj) {
  let record = null;
  try {
    record = app.findRecordById(collection, obj.id);
  } catch {
    record = new Record(app.findCollectionByNameOrId(collection));
    record.set('id', obj.id);
  }
  for (const key of Object.keys(obj)) {
    if (!SYSTEM_FIELDS[key]) record.set(key, obj[key]);
  }
  app.save(record);
  return plain(record);
}

function writer(app) {
  return {
    saveEntry: (obj) => saveRecord(app, 'log_entries', obj),
    saveFood: (obj) => saveRecord(app, 'foods', obj),
    saveWeight: (obj) => saveRecord(app, 'weight_entries', obj),
    saveTarget: (obj) => saveRecord(app, 'targets', obj),
    saveProfile: (obj) => saveRecord(app, 'profiles', obj),
  };
}

/** Loaders for the tools: the chat assistant's plus what the MCP tools need on top. */
function loaders(app, userId) {
  const chat = lib('chat.js');
  const foods = lib('foods.js');
  const own = (collection, id) => {
    try {
      const r = app.findRecordById(collection, id);
      return r.getString('owner') === userId ? plain(r) : null;
    } catch {
      return null;
    }
  };
  return Object.assign(chat.pocketbaseLoaders(app, userId), {
    entryById: (id) => own('log_entries', id),
    foodById: (id) => {
      try {
        const r = app.findRecordById('foods', id);
        const owner = r.getString('owner');
        return owner === '' || owner === userId ? plain(r) : null;
      } catch {
        return null;
      }
    },
    searchFoods: (q, limit) => foods.searchFoods(app, userId, q, limit).map(plain),
    templates: () =>
      app
        .findRecordsByFilter('meal_templates', 'owner = {:o} && deleted = false', 'name', 200, 0, {
          o: userId,
        })
        .map(plain),
    ownAiFoods: () =>
      app
        .findRecordsByFilter(
          'foods',
          "owner = {:o} && deleted = false && source = 'ai'",
          '',
          0,
          0,
          { o: userId },
        )
        .map(plain),
  });
}

/** Tool context for one request (today, clock and time zone of the token). */
function toolContext(app, tokenRecord, nowMs) {
  const mcp = lib('mcp.js');
  const schedule = lib('pushSchedule.js');
  const userId = tokenRecord.getString('user');
  const scope = tokenRecord.getString('scope');
  const savedTz = tokenRecord.getString('tz');
  const tz = schedule.isValidTimeZone(savedTz) ? savedTz : DEFAULT_TZ;
  const clock = schedule.makeClock();
  const now = clock(tz, nowMs);
  const hhmm = (minutes) => pad2(Math.floor(minutes / 60)) + ':' + pad2(minutes % 60);
  return {
    userId: userId,
    scope: scope,
    tz: tz,
    today: now.date,
    time: hhmm(now.minutes),
    nowMs: nowMs,
    proposals: [],
    matchItems: (items) => items,
    localDate: (ms) => clock(tz, ms).date,
    localTime: (ms) => hhmm(clock(tz, ms).minutes),
    toMs: (date, time) => mcp.localToMs(date, time, tz, clock),
    newId: newId,
    load: loaders(app, userId),
    // Mealie recipes (ADR-0088): search_recipes, get_recipe, log_recipe
    mealie: lib('mealie.js').mcpAdapter(app, userId),
    transaction: (fn) => {
      let result;
      app.runInTransaction((tx) => {
        result = fn(writer(tx));
      });
      return result;
    },
  };
}

// ---------------------------------------------------------------- HTTP

function allowedOrigins(e, app) {
  const list = [];
  const appUrl = app.settings().meta.appURL;
  if (appUrl) list.push(appUrl);
  // the request's own host, behind a TLS proxy or not
  const forwarded = (e.request.header.get('X-Forwarded-Proto') || '').split(',')[0].trim();
  if (forwarded) list.push(forwarded + '://' + e.request.host);
  list.push('http://' + e.request.host, 'https://' + e.request.host);
  const extra = $os.getenv('MCP_ALLOWED_ORIGINS') || '';
  for (const o of extra.split(',')) if (o.trim()) list.push(o.trim());
  return list;
}

function sendRpcError(e, status, code, message, headers) {
  const mcp = lib('mcp.js');
  if (headers) for (const k of Object.keys(headers)) e.response.header().set(k, String(headers[k]));
  return e.json(status, mcp.rpcError(null, code, message));
}

/** POST /api/sumlife/mcp — one JSON-RPC message, answered with one JSON response. */
function handleMcpPost(e) {
  const mcp = lib('mcp.js');
  e.response.header().set('Cache-Control', 'no-store');
  if (!mcp.isAllowedOrigin(e.request.header.get('Origin'), allowedOrigins(e, $app))) {
    return sendRpcError(e, 403, -32000, 'Forbidden: origin not allowed');
  }
  const version = e.request.header.get('MCP-Protocol-Version');
  if (version && mcp.PROTOCOL_VERSIONS.indexOf(version) < 0) {
    return sendRpcError(e, 400, -32000, 'Unsupported MCP-Protocol-Version: ' + version);
  }
  const token = authenticate($app, e.request.header.get('Authorization'));
  if (!token) {
    return sendRpcError(
      e,
      401,
      mcp.UNAUTHORIZED,
      'Unauthorized: send a Sumlife access token as "Authorization: Bearer sl_pat_…"',
      { 'WWW-Authenticate': 'Bearer realm="Sumlife MCP"' },
    );
  }
  const nowMs = Date.now();
  const gemini = lib('gemini.js');
  const limit =
    Number($os.getenv('MCP_RATE_LIMIT_PER_MINUTE')) || mcp.DEFAULT_RATE_LIMIT_PER_MINUTE;
  const storeKey = 'sumlife_mcp_rate_' + token.id;
  const step = gemini.rateLimitStep($app.store().get(storeKey) || '', nowMs, limit, 60000);
  if (!step.allowed) {
    return sendRpcError(e, 429, mcp.RATE_LIMITED, 'Too many requests', {
      'Retry-After': step.retryAfterSeconds,
    });
  }
  $app.store().set(storeKey, step.state);
  if (mcp.shouldTouch(pbDateToMs(token.getString('last_used')), nowMs)) {
    token.set('last_used', new Date(nowMs).toISOString().replace('T', ' '));
    try {
      $app.save(token);
    } catch (err) {
      $app.logger().warn('MCP: last_used not saved', 'error', String(err));
    }
  }

  let raw = '';
  try {
    raw = toString(e.request.body);
  } catch {
    raw = '';
  }
  let ctx = null;
  const session = {
    scope: token.getString('scope'),
    features: { mealie: lib('mealie.js').mealieSettings().enabled },
    context: () => {
      if (!ctx) ctx = toolContext($app, token, nowMs);
      return ctx;
    },
    log: (tool, err) =>
      $app
        .logger()
        .error('MCP tool failed', 'tool', tool, 'error', String((err && err.message) || err)),
  };
  const out = mcp.handleBody(raw, session);
  if (out.body === null) return e.noContent(202);
  return e.json(out.status, out.body);
}

module.exports = {
  DEFAULT_TZ,
  hashToken,
  authenticate,
  listTokens,
  createToken,
  revokeToken,
  loaders,
  toolContext,
  handleMcpPost,
};
