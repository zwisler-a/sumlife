/// <reference path="../pb_data/types.d.ts" />
// T04: Open Food Facts routes (DB-1). Products are cached into the global catalog (owner empty,
// source "off") after the first lookup and served from there afterwards without network.
// Header X-Sumlife-Cache: hit | miss tells clients (and tests) where a product came from.

// GET /api/sumlife/off/barcode/:code → Food or 404
routerAdd(
  'GET',
  '/api/sumlife/off/barcode/{code}',
  (e) => {
    const off = require(`${__hooks}/lib/off.js`);
    const code = String(e.request.pathValue('code') || '');
    if (!/^\d{8,14}$/.test(code)) {
      throw new BadRequestError('Ungültiger Barcode (8–14 Ziffern erwartet).');
    }
    const cached =
      off.findOwnByBarcode($app, e.auth.id, code) || off.findCachedByBarcode($app, code);
    if (cached) {
      e.response.header().set('X-Sumlife-Cache', 'hit');
      return e.json(200, cached);
    }
    const mapped = off.mapProduct(off.fetchProduct(code), code);
    if (!mapped) {
      throw new NotFoundError('Produkt nicht gefunden.');
    }
    const record = off.cacheProduct($app, mapped);
    e.response.header().set('X-Sumlife-Cache', 'miss');
    return e.json(200, record);
  },
  $apis.requireAuth(),
);

// GET /api/sumlife/off/search?q=haferdrink → Food[] (German OFF search, results cached)
routerAdd(
  'GET',
  '/api/sumlife/off/search',
  (e) => {
    const off = require(`${__hooks}/lib/off.js`);
    const q = String(e.request.url.query().get('q') || '')
      .trim()
      .slice(0, 100);
    if (!q) throw new BadRequestError('Bitte einen Suchbegriff eingeben.');
    const out = [];
    const seen = {};
    for (const product of off.searchProducts(q, 24)) {
      const mapped = off.mapProduct(product, product.code);
      if (!mapped || !/^\d{8,14}$/.test(mapped.barcode) || seen[mapped.barcode]) continue;
      seen[mapped.barcode] = true;
      out.push(off.findCachedByBarcode($app, mapped.barcode) || off.cacheProduct($app, mapped));
      if (out.length >= 20) break;
    }
    return e.json(200, out);
  },
  $apis.requireAuth(),
);
