// German push notification texts (T13). Pure functions, unit tested in
// server/tests/push-schedule.test.ts. Payload shape (read by apps/web/public/push-sw.js):
//   { title, body, url, tag }
// Load inside handlers with: const messages = require(`${__hooks}/lib/pushMessages.js`);

const MEAL_TITLES = {
  breakfast: 'Zeit fürs Frühstück',
  lunch: 'Zeit fürs Mittagessen',
  dinner: 'Zeit fürs Abendessen',
  snacks: 'Snack erfassen?',
};
const MEAL_BODIES = {
  breakfast: 'Tippe hier, um dein Frühstück zu erfassen.',
  lunch: 'Tippe hier, um dein Mittagessen zu erfassen.',
  dinner: 'Tippe hier, um dein Abendessen zu erfassen.',
  snacks: 'Tippe hier, um deine Snacks zu erfassen.',
};

/** Where a click on a notification leads (paths of apps/web/src/app/routes.tsx). */
const URLS = { today: '/', progress: '/fortschritt', settings: '/einstellungen/erinnerungen' };

/** German integer formatting with '.' as thousands separator (the JSVM has no Intl). */
function formatInt(value) {
  const n = Math.round(Math.abs(value));
  const s = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return value < 0 && n !== 0 ? '-' + s : s;
}

function mealReminder(meal) {
  return {
    title: MEAL_TITLES[meal] || 'Mahlzeit erfassen',
    body: MEAL_BODIES[meal] || 'Tippe hier, um deine Mahlzeit zu erfassen.',
    url: URLS.today,
    tag: 'reminder-' + meal,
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

module.exports = { URLS, formatInt, mealReminder, weeklySummary, testMessage };
