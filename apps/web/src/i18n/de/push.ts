// T13: Web Push — reminders at chosen times, weekly summary, device subscription.
export const push = {
  settingsLink: 'Erinnerungen',
  settingsLinkHint: 'Erinnerungen zum Erfassen und Wochenrückblick',
  title: 'Erinnerungen',
  device: {
    title: 'Mitteilungen auf diesem Gerät',
    on: 'Mitteilungen sind auf diesem Gerät aktiv.',
    off: 'Mitteilungen sind auf diesem Gerät aus.',
    enable: 'Mitteilungen aktivieren',
    disable: 'Mitteilungen deaktivieren',
    test: 'Testmitteilung senden',
    testSent: 'Testmitteilung gesendet.',
    testFailed: 'Die Testmitteilung konnte nicht zugestellt werden.',
    enabled: 'Mitteilungen aktiviert.',
    disabled: 'Mitteilungen deaktiviert.',
    loading: 'Status wird geprüft …',
    unsupported: 'Dieser Browser unterstützt keine Push-Mitteilungen.',
    notConfigured:
      'Mitteilungen sind auf diesem Server noch nicht eingerichtet. Die Administration muss VAPID-Schlüssel hinterlegen.',
    denied:
      'Mitteilungen wurden für Sumlife blockiert. Erlaube sie in den Browser- oder Systemeinstellungen und versuche es erneut.',
    offline: 'Keine Verbindung zum Server. Bitte versuche es später erneut.',
    error: 'Das hat nicht geklappt. Bitte versuche es erneut.',
    otherDevices:
      'Erinnerungen gelten für alle Geräte, auf denen Mitteilungen aktiviert sind. Die Uhrzeit richtet sich nach der Zeitzone des Geräts.',
  },
  ios: {
    title: 'Hinweis für iPhone und iPad',
    text: 'Mitteilungen funktionieren auf iPhone und iPad nur, wenn Sumlife zum Home-Bildschirm hinzugefügt wurde: In Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“. Öffne Sumlife danach über das neue Symbol.',
  },
  reminders: {
    title: 'Erinnerungen zum Erfassen',
    hint: 'Wähle Uhrzeiten, zu denen Sumlife dich ans Erfassen erinnert. Eine Bezeichnung ist optional.',
    empty: 'Noch keine Erinnerungen.',
    add: 'Erinnerung hinzufügen',
    unnamed: 'Erinnerung {index}',
    time: 'Uhrzeit für {name}',
    label: 'Bezeichnung für {name}',
    labelPlaceholder: 'Bezeichnung (optional)',
    enabledLabel: '{name} aktiv',
    remove: '{name} löschen',
  },
  weekly: {
    title: 'Wochenrückblick',
    text: 'Jeden Montag um 8:00 Uhr kommt „Deine Woche“: Durchschnitt, Ziel und erfasste Tage der Vorwoche.',
  },
} as const;
