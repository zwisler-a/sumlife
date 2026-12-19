// Pushy: reminders delivered through the owner's Pushy server (next to Web Push).
export const pushy = {
  title: 'Pushy',
  hint: 'Erinnerungen und Wochenrückblick zusätzlich über Pushy senden. Abonniere dafür das Thema in der Pushy-App.',
  toggle: 'Über Pushy senden',
  topic: 'Pushy-Thema',
  topicHint:
    'Beginnt mit „/“, z. B. {example}. Erlaubt sind Buchstaben, Ziffern, „-“, „_“, „.“ und „/“.',
  topicInvalid:
    'Ungültiges Thema. Es muss mit „/“ beginnen und darf nur Buchstaben, Ziffern, „-“, „_“, „.“ und „/“ enthalten (höchstens 255 Zeichen).',
  saveTopic: 'Thema speichern',
  resetTopic: 'Standardthema verwenden',
  enabled: 'Erinnerungen kommen jetzt auch über Pushy.',
  disabled: 'Pushy ist aus.',
  saved: 'Pushy-Thema gespeichert.',
  error: 'Die Pushy-Einstellungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
  test: 'Testmitteilung über Pushy senden',
  testSent: 'Testmitteilung über Pushy gesendet.',
  testFailed: 'Pushy hat die Testmitteilung nicht angenommen.',
  deviceNotConfigured:
    'Browser-Mitteilungen sind auf diesem Server nicht eingerichtet. Erinnerungen kannst du über Pushy erhalten.',
} as const;
