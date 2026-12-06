/// <reference path="../pb_data/types.d.ts" />
// T17: the PWA manifest is served with its registered media type. PocketBase's static file
// handler falls back to text/plain for `.webmanifest` (no entry in the Alpine image's MIME
// table); browsers accept that today, but audits flag it. The static handler keeps a
// Content-Type that is already set.

routerUse((e) => {
  const read = e.request.method === 'GET' || e.request.method === 'HEAD';
  if (read && e.request.url.path.endsWith('.webmanifest')) {
    e.response.header().set('Content-Type', 'application/manifest+json');
  }
  return e.next();
});
