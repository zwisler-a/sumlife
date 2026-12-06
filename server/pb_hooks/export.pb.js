/// <reference path="../pb_data/types.d.ts" />
// Data export (T10, ACC-5): GET /api/sumlife/export?format=json|csv
// json → one document with everything the user owns; csv → ZIP with one CSV per collection.

routerAdd(
  'GET',
  '/api/sumlife/export',
  (e) => {
    const account = require(`${__hooks}/lib/account.js`);
    const format = e.request.url.query().get('format') || 'json';
    if (format !== 'json' && format !== 'csv') {
      throw new BadRequestError(account.ERRORS.invalid_format, {
        format: new ValidationError('invalid_format', account.ERRORS.invalid_format),
      });
    }
    const now = new Date();
    const data = account.collectExport($app, e.auth, now);
    const filename = account.exportFilename(now, format === 'json' ? 'json' : 'zip');
    e.response.header().set('Content-Disposition', 'attachment; filename="' + filename + '"');
    e.response.header().set('Cache-Control', 'no-store');
    if (format === 'json') {
      return e.blob(200, 'application/json; charset=utf-8', JSON.stringify(data.doc, null, 2));
    }
    const files = account.buildCsvFiles(data.doc, data.fields);
    return e.blob(200, 'application/zip', account.buildZip(files, now));
  },
  $apis.requireAuth('users'),
);
