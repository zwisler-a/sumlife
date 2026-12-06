/// <reference path="../pb_data/types.d.ts" />
// Recipe import from a URL (T16, DB-6). Logic in lib/recipeImport.js.
// POST /api/sumlife/import/recipe-url { url } → { name, yield_servings, ingredients, source_url,
// image_url }. 400 invalid/blocked URL, 502 page not loadable, 422 no schema.org Recipe found.

routerAdd(
  'POST',
  '/api/sumlife/import/recipe-url',
  (e) => {
    const lib = require(`${__hooks}/lib/recipeImport.js`);
    const body = e.requestInfo().body || {};
    const checked = lib.checkUrl(body.url, lib.allowPrivateHosts());
    if (!checked.ok) {
      const message = lib.ERRORS[checked.code];
      throw new BadRequestError(message, { url: new ValidationError(checked.code, message) });
    }
    let page;
    try {
      page = lib.fetchPage(checked.url);
    } catch (err) {
      $app.logger().warn('Recipe import fetch failed', 'detail', String(err));
      page = null;
    }
    if (!page || page.status < 200 || page.status >= 300) {
      throw new ApiError(502, lib.ERRORS.fetch_failed, {
        code: new ValidationError('fetch_failed', lib.ERRORS.fetch_failed),
      });
    }
    const draft = lib.recipeFromHtml(page.html, checked.url);
    if (!draft || draft.ingredients.length === 0) {
      throw new ApiError(422, lib.ERRORS.no_recipe, {
        code: new ValidationError('no_recipe', lib.ERRORS.no_recipe),
      });
    }
    return e.json(200, draft);
  },
  $apis.requireAuth('users'),
);
