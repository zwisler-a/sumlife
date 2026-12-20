// Vorlagen (saved food sets, T08/DB-5, ADR-0070). They live in the add sheet only (ADR-0089):
// saved on Heute, logged and managed in the sheet's Zuletzt tab.
export const templates = {
  list: {
    howTo: 'Wähle auf „Heute“ Einträge aus und tippe auf „Als Vorlage speichern“.',
    summary: '{count} Lebensmittel · {kcal} kcal',
    summaryNoNumbers: '{count} Lebensmittel',
    logged: '{name} eingetragen.',
    saveTitle: 'Als Vorlage speichern',
    name: 'Name',
    defaultName: 'Vorlage vom {date}',
    entries: 'Enthaltene Einträge',
    noEntries: 'Keine Einträge ausgewählt.',
    save: 'Vorlage speichern',
    saved: 'Vorlage gespeichert.',
    nameRequired: 'Bitte gib einen Namen ein.',
  },
  // section and edit step in the add sheet (ADR-0089)
  sheet: {
    title: 'Vorlagen',
    logLabel: 'Vorlage {name} eintragen',
    editLabel: 'Vorlage {name} bearbeiten',
    editTitle: 'Vorlage bearbeiten',
    items: 'Enthaltene Lebensmittel',
    save: 'Speichern',
    renamed: 'Vorlage umbenannt.',
    delete: 'Vorlage löschen',
    deleted: 'Vorlage gelöscht.',
    notFound: 'Diese Vorlage gibt es nicht mehr.',
  },
  entry: '{name} · {kcal} kcal',
} as const;
