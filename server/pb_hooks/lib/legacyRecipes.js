// Answers for clients that still sync the removed `recipes` collection (ADR-0086). Plain
// CommonJS without PocketBase globals, so it runs in Node unit tests too.
// Load inside handlers with: const legacy = require(`${__hooks}/lib/legacyRecipes.js`);

const MAX_PER_PAGE = 1000;

/** An empty list page in PocketBase's shape (the client asked with skipTotal). */
function emptyPage(perPageParam) {
  const parsed = parseInt(String(perPageParam || ''), 10);
  const perPage = parsed > 0 ? Math.min(parsed, MAX_PER_PAGE) : 30;
  return { page: 1, perPage: perPage, totalItems: -1, totalPages: -1, items: [] };
}

/** Formats a JS Date as a PocketBase datetime string ("2006-01-02 15:04:05.000Z"). */
function pbDate(date) {
  return date.toISOString().replace('T', ' ');
}

/**
 * The record an old client pushed, echoed back as if it had been saved (nothing is stored). The
 * owner is always the caller; the id comes from the URL (update) or the body (create).
 */
function discardedRecord(body, id, userId, now) {
  const record = Object.assign({}, body && typeof body === 'object' ? body : {});
  const stamp = pbDate(now);
  record.id = String(id || record.id || '');
  record.owner = String(userId);
  record.collectionName = 'recipes';
  record.created = typeof record.created === 'string' && record.created ? record.created : stamp;
  record.updated = stamp;
  return record;
}

module.exports = { MAX_PER_PAGE, emptyPage, discardedRecord };
