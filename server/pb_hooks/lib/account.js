// Account data: export, account deletion and household member management (T10, ACC-5, ACC-7).
//
// The formatting helpers (CSV, UTF-8, CRC-32, ZIP) are plain CommonJS without PocketBase globals,
// so they run in Node unit tests too. Functions taking `app` use the PocketBase JSVM API.
// Load inside handlers with: const account = require(`${__hooks}/lib/account.js`);

/** Version of the JSON export document. Bump when the shape changes. */
const EXPORT_VERSION = 1;

/**
 * Collections that belong to one user, with the field that points at the owner. Order matters
 * for deletion: records that reference others (log entries → foods/recipes) go first.
 */
const OWNED_COLLECTIONS = [
  { name: 'log_entries', field: 'owner' },
  { name: 'meal_templates', field: 'owner' },
  { name: 'recipes', field: 'owner' },
  { name: 'foods', field: 'owner' },
  { name: 'profiles', field: 'owner' },
  { name: 'targets', field: 'owner' },
  { name: 'weight_entries', field: 'owner' },
  { name: 'water_entries', field: 'owner' },
  { name: 'reminders', field: 'owner' },
  { name: 'activity_days', field: 'owner' },
  { name: 'workouts', field: 'owner' },
  { name: 'push_subscriptions', field: 'owner' },
  { name: 'share_links', field: 'owner' },
  { name: 'invites', field: 'created_by' },
];

/** Fields that never leave the server in an export (secrets of push subscriptions, tokens). */
const EXPORT_OMIT = {
  push_subscriptions: ['keys'],
  share_links: ['token'],
};

/** Alphabet for temporary passwords (no 0/O, 1/l/I to avoid misreading). */
const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const TEMP_PASSWORD_LENGTH = 12;

const ERRORS = {
  password_required: 'Bitte gib dein Passwort ein.',
  invalid_password: 'Das Passwort ist falsch.',
  not_admin: 'Nur Administratoren können Mitglieder verwalten.',
  not_found: 'Dieses Mitglied wurde nicht gefunden.',
  self: 'Du kannst dich hier nicht selbst verwalten. Nutze dafür „Konto löschen“.',
  invalid_format: 'Unbekanntes Exportformat. Erlaubt sind json und csv.',
};

// ---------------------------------------------------------------- CSV

/** Formats one CSV cell (RFC 4180): objects as JSON, null/undefined empty, quotes doubled. */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s;
  if (typeof value === 'object') s = JSON.stringify(value);
  else if (typeof value === 'boolean') s = value ? 'true' : 'false';
  else s = String(value);
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** Builds a CSV document (header + one line per row, CRLF line ends, no BOM). */
function toCsv(columns, rows) {
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => csvCell(row[c])).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** Column order: id first, then the given field names, then any extra keys found in rows. */
function csvColumns(fieldNames, rows) {
  const seen = {};
  const columns = [];
  const add = (c) => {
    if (!seen[c]) {
      seen[c] = true;
      columns.push(c);
    }
  };
  add('id');
  for (const f of fieldNames || []) add(f);
  for (const row of rows) for (const key of Object.keys(row)) add(key);
  return columns;
}

// ---------------------------------------------------------------- bytes, CRC-32, ZIP

/** Encodes a JS string as UTF-8 (array of byte values). Works without TextEncoder. */
function utf8Encode(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd; // lone surrogate
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return out;
}

let crcTable = null;

/** CRC-32 (IEEE 802.3) of a byte array, as unsigned 32-bit number. */
function crc32(bytes) {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable.push(c >>> 0);
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pushU16(out, v) {
  out.push(v & 0xff, (v >>> 8) & 0xff);
}
function pushU32(out, v) {
  out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
}
function pushAll(out, bytes) {
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
}

/** MS-DOS time/date of a JS Date (local fields of UTC, ZIP has no time zone). */
function dosDateTime(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const time =
    (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  return { time: time, date: day };
}

/**
 * Builds a ZIP archive with uncompressed ("stored") entries. `files` = [{ name, data }] where
 * data is a byte array. File names are UTF-8 (flag bit 11). Returns a byte array.
 */
function buildZip(files, when) {
  const stamp = dosDateTime(when || new Date());
  const out = [];
  const central = [];
  for (const file of files) {
    const name = utf8Encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const offset = out.length;
    // local file header
    pushU32(out, 0x04034b50);
    pushU16(out, 20); // version needed
    pushU16(out, 0x0800); // UTF-8 names
    pushU16(out, 0); // stored
    pushU16(out, stamp.time);
    pushU16(out, stamp.date);
    pushU32(out, crc);
    pushU32(out, data.length);
    pushU32(out, data.length);
    pushU16(out, name.length);
    pushU16(out, 0);
    pushAll(out, name);
    pushAll(out, data);
    // central directory entry
    pushU32(central, 0x02014b50);
    pushU16(central, 20); // version made by
    pushU16(central, 20);
    pushU16(central, 0x0800);
    pushU16(central, 0);
    pushU16(central, stamp.time);
    pushU16(central, stamp.date);
    pushU32(central, crc);
    pushU32(central, data.length);
    pushU32(central, data.length);
    pushU16(central, name.length);
    pushU16(central, 0); // extra
    pushU16(central, 0); // comment
    pushU16(central, 0); // disk
    pushU16(central, 0); // internal attrs
    pushU32(central, 0); // external attrs
    pushU32(central, offset);
    pushAll(central, name);
  }
  const centralOffset = out.length;
  pushAll(out, central);
  // end of central directory
  pushU32(out, 0x06054b50);
  pushU16(out, 0);
  pushU16(out, 0);
  pushU16(out, files.length);
  pushU16(out, files.length);
  pushU32(out, central.length);
  pushU32(out, centralOffset);
  pushU16(out, 0);
  return out;
}

// ---------------------------------------------------------------- export document

/** `sumlife-export-2026-12-06.json` (date in UTC). */
function exportFilename(date, ext) {
  return 'sumlife-export-' + date.toISOString().slice(0, 10) + '.' + ext;
}

/** Removes server-only fields from an exported row. */
function cleanRow(collection, row) {
  const omit = EXPORT_OMIT[collection] || [];
  const out = {};
  for (const key of Object.keys(row)) {
    if (key === 'collectionId' || key === 'collectionName' || key === 'expand') continue;
    if (omit.indexOf(key) >= 0) continue;
    out[key] = row[key];
  }
  return out;
}

/**
 * Builds the JSON export document from already loaded data:
 * `{ format, version, exported_at, user, collections: { name: rows[] } }`.
 */
function buildExportDocument(user, collections, now) {
  const out = {};
  for (const name of Object.keys(collections)) {
    out[name] = collections[name].map((row) => cleanRow(name, row));
  }
  return {
    format: 'sumlife-export',
    version: EXPORT_VERSION,
    exported_at: now.toISOString(),
    user: user,
    collections: out,
  };
}

/** CSV files (one per collection + account.csv) for the ZIP export. */
function buildCsvFiles(doc, fieldNamesByCollection) {
  const files = [];
  files.push({
    name: 'account.csv',
    data: utf8Encode(toCsv(csvColumns(Object.keys(doc.user), [doc.user]), [doc.user])),
  });
  for (const name of Object.keys(doc.collections)) {
    const rows = doc.collections[name];
    const omit = EXPORT_OMIT[name] || [];
    const fields = (fieldNamesByCollection[name] || []).filter((f) => omit.indexOf(f) < 0);
    files.push({ name: name + '.csv', data: utf8Encode(toCsv(csvColumns(fields, rows), rows)) });
  }
  return files;
}

// ---------------------------------------------------------------- temporary passwords

/**
 * Random temporary password. `randomString(length, alphabet)` is injected
 * (`$security.randomStringWithAlphabet` in PocketBase, a stub in tests).
 */
function generateTempPassword(randomString) {
  let s = randomString(TEMP_PASSWORD_LENGTH, TEMP_PASSWORD_ALPHABET);
  // guarantee at least one digit, so the password always mixes letters and digits
  if (!/[0-9]/.test(s)) s = s.slice(0, -1) + randomString(1, '23456789');
  return s;
}

// ---------------------------------------------------------------- PocketBase operations

/** Plain JSON of a record as the API would return it (hidden fields stay out). */
function recordJson(record) {
  return JSON.parse(JSON.stringify(record));
}

/** Visible (non-hidden) field names of a collection, without id/password-like system fields. */
function fieldNames(app, name) {
  const collection = app.findCollectionByNameOrId(name);
  const names = [];
  for (const field of collection.fields) {
    if (field.hidden) continue;
    names.push(field.name);
  }
  return names;
}

/** All records of `collection` where `field = userId` (excluding soft-deleted ones if asked). */
function ownedRecords(app, collection, field, userId, skipDeleted) {
  const filter = field + ' = {:u}' + (skipDeleted ? ' && deleted != true' : '');
  const out = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const batch = app.findRecordsByFilter(collection, filter, 'created', pageSize, offset, {
      u: userId,
    });
    for (const r of batch) out.push(r);
    if (batch.length < pageSize) break;
  }
  return out;
}

function hasDeletedField(app, name) {
  return !!app.findCollectionByNameOrId(name).fields.getByName('deleted');
}

/** Account summary placed at the top of every export. */
function userSummary(user) {
  return {
    id: user.id,
    email: user.email(),
    name: user.getString('name'),
    role: user.getString('role') || 'member',
    created: user.getString('created'),
  };
}

/** Loads everything a user owns (soft-deleted records are left out) for the export. */
function collectExport(app, user, now) {
  const collections = {};
  const fields = {};
  for (const c of OWNED_COLLECTIONS) {
    const records = ownedRecords(app, c.name, c.field, user.id, hasDeletedField(app, c.name));
    collections[c.name] = records.map(recordJson);
    fields[c.name] = fieldNames(app, c.name);
  }
  return { doc: buildExportDocument(userSummary(user), collections, now), fields: fields };
}

/**
 * Deletes a user and everything they own, in one transaction. When the user was the household
 * admin and other members remain, the longest-standing member becomes admin; a household without
 * members is deleted. Returns `{ removed: { collection: count }, promoted: userId | null }`.
 */
function deleteUserAndData(app, userId) {
  const result = { removed: {}, promoted: null };
  app.runInTransaction((txApp) => {
    const user = txApp.findRecordById('users', userId);
    const householdId = user.getString('household');
    const wasAdmin = user.getString('role') === 'admin';
    for (const c of OWNED_COLLECTIONS) {
      const records = ownedRecords(txApp, c.name, c.field, userId, false);
      for (const r of records) txApp.delete(r);
      result.removed[c.name] = records.length;
    }
    txApp.delete(user);
    if (householdId) {
      const rest = txApp.findRecordsByFilter('users', 'household = {:h}', 'created', 500, 0, {
        h: householdId,
      });
      if (rest.length === 0) {
        try {
          txApp.delete(txApp.findRecordById('households', householdId));
        } catch {
          // household already gone
        }
      } else if (wasAdmin && !rest.some((m) => m.getString('role') === 'admin')) {
        const next = rest[0];
        next.set('role', 'admin');
        txApp.save(next);
        result.promoted = next.id;
      }
    }
  });
  return result;
}

/**
 * Finds a member the admin may manage: same household, not the admin themself.
 * Returns `{ member }` or `{ error: code, status }`.
 */
function findManagedMember(app, admin, memberId) {
  if (admin.getString('role') !== 'admin') return { error: 'not_admin', status: 403 };
  if (memberId === admin.id) return { error: 'self', status: 400 };
  let member = null;
  try {
    member = app.findRecordById('users', memberId);
  } catch {
    member = null;
  }
  const household = admin.getString('household');
  if (!member || !household || member.getString('household') !== household) {
    return { error: 'not_found', status: 404 };
  }
  return { member: member };
}

module.exports = {
  EXPORT_VERSION,
  OWNED_COLLECTIONS,
  EXPORT_OMIT,
  TEMP_PASSWORD_ALPHABET,
  TEMP_PASSWORD_LENGTH,
  ERRORS,
  csvCell,
  toCsv,
  csvColumns,
  utf8Encode,
  crc32,
  buildZip,
  exportFilename,
  cleanRow,
  buildExportDocument,
  buildCsvFiles,
  generateTempPassword,
  collectExport,
  deleteUserAndData,
  findManagedMember,
  userSummary,
};
