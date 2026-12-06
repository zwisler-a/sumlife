/// <reference path="../pb_data/types.d.ts" />
// Share links (T16, ACC-10). Logic in lib/share.js.
// - POST /api/sumlife/share-links { from_date, to_date, days_valid, tz? } (auth)
//   → { url, id, token, expires_at, from_date, to_date }
// - GET /api/sumlife/share/{token} (no auth) → read-only report JSON; 404 unknown/revoked,
//   410 expired.
// Listing and revoking use the collection API (share_links: list/view/delete = owner).

routerAdd(
  'POST',
  '/api/sumlife/share-links',
  (e) => {
    const share = require(`${__hooks}/lib/share.js`);
    const auth = require(`${__hooks}/lib/auth.js`);
    const checked = share.validateCreate(e.requestInfo().body);
    if (!checked.ok) {
      const message = share.ERRORS[checked.code];
      throw new BadRequestError(message, {
        [checked.field]: new ValidationError(checked.code, message),
      });
    }
    const v = checked.value;
    const collection = $app.findCollectionByNameOrId('share_links');
    let record = null;
    for (let attempt = 0; attempt < 3 && !record; attempt++) {
      const token = $security.randomStringWithAlphabet(share.TOKEN_LENGTH, share.TOKEN_ALPHABET);
      try {
        $app.findFirstRecordByData('share_links', 'token', token);
        continue; // taken (practically impossible)
      } catch {
        // free
      }
      const r = new Record(collection);
      r.set('owner', e.auth.id);
      r.set('token', token);
      r.set('expires_at', share.expiresAt(Date.now(), v.days_valid));
      r.set('from_date', v.from_date);
      r.set('to_date', v.to_date);
      r.set('tz', v.tz);
      $app.save(r);
      record = r;
    }
    if (!record) throw new ApiError(500, 'Der Link konnte nicht erstellt werden.');
    const token = record.getString('token');
    return e.json(200, {
      url: share.shareUrl(auth.appBaseUrl(e, $app), token),
      id: record.id,
      token: token,
      expires_at: record.getString('expires_at'),
      from_date: record.getString('from_date'),
      to_date: record.getString('to_date'),
    });
  },
  $apis.requireAuth('users'),
);

routerAdd('GET', '/api/sumlife/share/{token}', (e) => {
  const share = require(`${__hooks}/lib/share.js`);
  const token = String(e.request.pathValue('token') || '');
  e.response.header().set('Cache-Control', 'no-store');
  e.response.header().set('X-Robots-Tag', 'noindex, nofollow');
  let link = null;
  if (/^[A-Za-z0-9]{16,128}$/.test(token)) {
    try {
      link = $app.findFirstRecordByData('share_links', 'token', token);
    } catch {
      link = null;
    }
  }
  if (!link) {
    throw new NotFoundError(share.ERRORS.not_found, {
      code: new ValidationError('not_found', share.ERRORS.not_found),
    });
  }
  const now = Date.now();
  if (share.isExpired(link.getString('expires_at'), now)) {
    throw new ApiError(410, share.ERRORS.expired, {
      code: new ValidationError('expired', share.ERRORS.expired),
    });
  }
  return e.json(200, share.reportForLink($app, link, now));
});
