// T12: "Keine Zahlen" mode (NUT-8) and the Ernährung settings page.
export const quality = {
  dayTitle: 'Dein Tag',
  weekTitle: 'Deine Woche',
  empty: 'Trage etwas ein, dann bekommst du hier eine Rückmeldung zu deiner Auswahl.',
  levels: {
    good: 'gut',
    ok: 'okay',
    improve: 'ausbaufähig',
  },
  items: {
    veg: {
      good: 'Viel Gemüse und Obst – super!',
      ok: 'Etwas Gemüse oder Obst dabei. Eine Portion mehr tut gut.',
      improve: 'Noch kaum Gemüse oder Obst. Wie wäre es mit einer Portion?',
    },
    protein: {
      good: 'Eiweiß gut abgedeckt.',
      ok: 'Eiweiß okay – ein eiweißreiches Lebensmittel mehr hilft.',
      improve: 'Wenig Eiweiß. Quark, Hülsenfrüchte, Eier oder Fisch helfen.',
    },
    fibre: {
      good: 'Reich an Ballaststoffen.',
      ok: 'Ballaststoffe okay – Vollkorn oder Gemüse ergänzen.',
      improve: 'Wenig Ballaststoffe. Vollkorn, Hülsenfrüchte und Gemüse helfen.',
    },
    sugar: {
      good: 'Zucker im Rahmen.',
      ok: 'Schon einiges an Zucker.',
      improve: 'Viel Zucker. Süßes und süße Getränke etwas reduzieren.',
    },
    salt: {
      good: 'Salz im Rahmen.',
      ok: 'Schon einiges an Salz.',
      improve: 'Viel Salz. Fertigprodukte und Wurst etwas reduzieren.',
    },
  },
  topFoodItem: '{count}×',
  settings: {
    link: 'Ernährung',
    linkHint: 'Keine Zahlen, Wasser-Ziel, Ernährungsweise und Allergene',
    title: 'Ernährung',
    noNumbers: 'Keine Zahlen',
    noNumbersHint:
      'Blendet Kalorien und Makros überall aus und zeigt stattdessen Rückmeldungen zur Lebensmittelqualität.',
    waterTitle: 'Wasser',
    dietTitle: 'Ernährungsweise',
    dietHint: 'Lebensmittel, die nicht dazu passen, werden in der Suche markiert.',
    allergensTitle: 'Allergene meiden',
    allergensHint:
      'Lebensmittel mit diesen Allergenen werden markiert (wenn die Angabe bekannt ist).',
    saved: 'Gespeichert',
    error: 'Konnte nicht gespeichert werden.',
    noProfile: 'Dein Profil wird noch geladen …',
  },
} as const;
