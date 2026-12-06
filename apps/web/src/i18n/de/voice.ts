// T16: voice logging (LOG-12).
export const voice = {
  start: 'Spracheingabe starten',
  stop: 'Spracheingabe beenden',
  listening: 'Ich höre zu … sag z. B. „zwei Eier und ein Brötchen“.',
  heard: 'Erkannt: „{text}“',
  hint: 'Tippe auf das Mikrofon und sprich, was du gegessen hast. Du kannst den Text danach noch ändern.',
  errors: {
    denied:
      'Kein Zugriff auf das Mikrofon. Bitte erlaube den Zugriff in den Browser-Einstellungen.',
    noSpeech: 'Nichts verstanden – bitte versuche es noch einmal.',
    network: 'Die Spracherkennung braucht eine Internetverbindung. Du kannst den Text auch tippen.',
    generic: 'Die Spracheingabe hat nicht funktioniert. Du kannst den Text auch tippen.',
  },
} as const;
