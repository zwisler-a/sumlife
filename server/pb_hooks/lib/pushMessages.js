// German push notification texts (T13). Pure functions, unit tested in
// server/tests/push-schedule.test.ts. Payload shape (read by apps/web/public/push-sw.js):
//   { title, body, url, tag }
// Load inside handlers with: const messages = require(`${__hooks}/lib/pushMessages.js`);

/** Where a click on a notification leads (paths of apps/web/src/app/routes.tsx). */
const URLS = { today: '/', progress: '/fortschritt', settings: '/einstellungen/erinnerungen' };

/** German integer formatting with '.' as thousands separator (the JSVM has no Intl). */
function formatInt(value) {
  const n = Math.round(Math.abs(value));
  const s = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return value < 0 && n !== 0 ? '-' + s : s;
}

/**
 * A logging reminder at a user-chosen time. The optional label (e.g. "Nach dem Training") is the
 * title; without one a neutral title is used. `key` makes the tag unique per reminder.
 */
function logReminder(label, key) {
  const title = String(label || '').trim();
  return {
    title: title || 'Zeit zum Erfassen',
    body: 'Tippe hier, um dein Essen zu erfassen.',
    url: URLS.today,
    tag: 'reminder-' + String(key || ''),
  };
}

/**
 * Weekly summary push ("Deine Woche").
 * stats: { daysLogged, days (normally 7), avgKcal, targetKcal, showNumbers }
 */
function weeklySummary(stats) {
  const title = 'Deine Woche';
  let body;
  if (!stats || !stats.daysLogged) {
    body = 'Letzte Woche wurde nichts erfasst. Ein guter Moment, neu zu starten!';
  } else {
    const days =
      stats.daysLogged === 1
        ? 'An 1 von ' + stats.days + ' Tagen erfasst.'
        : 'An ' + stats.daysLogged + ' von ' + stats.days + ' Tagen erfasst.';
    if (stats.showNumbers && stats.avgKcal > 0) {
      const target = stats.targetKcal > 0 ? ' (Ziel ' + formatInt(stats.targetKcal) + ')' : '';
      body = 'Ø ' + formatInt(stats.avgKcal) + ' kcal pro Tag' + target + '. ' + days;
    } else {
      body = days + ' Schau dir deinen Wochenrückblick an.';
    }
  }
  return { title, body, url: URLS.progress, tag: 'weekly-summary' };
}

function testMessage() {
  return {
    title: 'Sumlife',
    body: 'Mitteilungen funktionieren auf diesem Gerät.',
    url: URLS.settings,
    tag: 'test',
  };
}

module.exports = { URLS, formatInt, logReminder, weeklySummary, testMessage };
