// Titles and placeholder texts of the T01 skeleton pages. Feature tasks add their own files
// (e.g. de/today.ts) and register them in index.ts.
export const pages = {
  today: { title: 'Heute', placeholder: 'Hier siehst du bald deine Mahlzeiten und Ziele.' },
  recipes: { title: 'Rezepte', placeholder: 'Hier findest du bald deine Rezepte und Mahlzeiten.' },
  progress: {
    title: 'Fortschritt',
    placeholder: 'Hier siehst du bald Gewicht und Wochenrückblick.',
  },
  settings: {
    title: 'Einstellungen',
    placeholder: 'Hier kannst du bald Ziele und Konto verwalten.',
  },
  login: { title: 'Anmelden', placeholder: 'Die Anmeldung folgt in Kürze.' },
  register: { title: 'Registrieren', placeholder: 'Die Registrierung folgt in Kürze.' },
  onboarding: { title: 'Willkommen bei Sumlife', placeholder: 'Die Einrichtung folgt in Kürze.' },
} as const;
