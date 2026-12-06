/* Sumlife Web Push handlers (T13). Loaded into the Workbox service worker with importScripts
 * (vite.config.ts → workbox.importScripts). Payload sent by the server (pb_hooks/lib/push.js):
 *   { "title": "...", "body": "...", "url": "/fortschritt", "tag": "weekly-summary" }
 * A click on a notification focuses an open Sumlife window and navigates it to `url`, or opens a
 * new window. Only same-origin paths are followed.
 */
/* global self, URL */
(function (sw) {
  'use strict';

  var DEFAULT_TITLE = 'Sumlife';
  var DEFAULT_URL = '/';

  /** Same-origin path from a payload URL; anything else falls back to the start page. */
  function safePath(url) {
    if (typeof url !== 'string' || url.charAt(0) !== '/' || url.charAt(1) === '/') {
      return DEFAULT_URL;
    }
    if (url.charAt(1) === '\\') return DEFAULT_URL;
    return url;
  }

  /** Reads the push payload (JSON, or plain text as body). */
  function parsePayload(data) {
    var payload = {};
    if (data) {
      try {
        payload = data.json() || {};
      } catch {
        try {
          payload = { body: data.text() };
        } catch {
          payload = {};
        }
      }
    }
    return {
      title: typeof payload.title === 'string' && payload.title ? payload.title : DEFAULT_TITLE,
      body: typeof payload.body === 'string' ? payload.body : '',
      url: safePath(payload.url),
      tag: typeof payload.tag === 'string' && payload.tag ? payload.tag : undefined,
    };
  }

  function showNotification(payload) {
    var options = {
      body: payload.body,
      icon: '/pwa-192.png',
      badge: '/pwa-192.png',
      lang: 'de',
      data: { url: payload.url },
    };
    if (payload.tag) {
      options.tag = payload.tag;
      options.renotify = true;
    }
    return sw.registration.showNotification(payload.title, options);
  }

  /** Focuses/navigates an open window of this app or opens a new one. */
  function openUrl(url) {
    var target = new URL(safePath(url), sw.location.origin).href;
    return sw.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clients) {
        var client = null;
        for (var i = 0; i < clients.length; i++) {
          if (new URL(clients[i].url).origin === sw.location.origin) {
            client = clients[i];
            break;
          }
        }
        if (!client) return sw.clients.openWindow(target);
        var navigated =
          client.url === target
            ? Promise.resolve(client)
            : Promise.resolve()
                .then(function () {
                  return client.navigate(target);
                })
                .then(
                  function (c) {
                    return c || client;
                  },
                  function () {
                    return client;
                  },
                );
        return navigated.then(function (c) {
          return Promise.resolve()
            .then(function () {
              return c.focus();
            })
            .catch(function () {
              // focus() needs a user gesture; the window is still navigated
              return c;
            });
        });
      });
  }

  /** Keeps the worker alive for `promise`; synthetic (untrusted) events cannot be extended. */
  function extend(event, promise) {
    try {
      event.waitUntil(promise);
    } catch {
      promise.catch(function () {});
    }
  }

  sw.addEventListener('push', function (event) {
    extend(event, showNotification(parsePayload(event.data)));
  });

  sw.addEventListener('notificationclick', function (event) {
    var data = event.notification && event.notification.data;
    if (event.notification) event.notification.close();
    extend(event, openUrl(data && data.url));
  });

  sw.sumlifePush = { safePath: safePath, parsePayload: parsePayload, openUrl: openUrl };
})(self);
