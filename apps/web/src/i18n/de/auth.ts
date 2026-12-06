// T02: sign-in, registration, session.
export const auth = {
  login: {
    title: 'Anmelden',
    intro: 'Melde dich mit deiner E-Mail-Adresse an.',
    submit: 'Anmelden',
    noAccount: 'Noch kein Konto?',
    toRegister: 'Registrieren',
  },
  register: {
    title: 'Registrieren',
    intro: 'Lege dein persönliches Konto an. Deine Daten sieht niemand außer dir.',
    introInvite: 'Du wurdest eingeladen. Lege jetzt dein persönliches Konto an.',
    submit: 'Konto erstellen',
    haveAccount: 'Schon ein Konto?',
    toLogin: 'Anmelden',
  },
  fields: {
    name: 'Name',
    email: 'E-Mail-Adresse',
    password: 'Passwort',
    passwordHint: 'Mindestens 8 Zeichen.',
    inviteCode: 'Einladungscode',
    inviteCodeHint: 'Nur nötig, wenn es schon ein Konto auf diesem Server gibt.',
  },
  errors: {
    nameRequired: 'Bitte gib deinen Namen ein.',
    emailRequired: 'Bitte gib deine E-Mail-Adresse ein.',
    emailInvalid: 'Bitte gib eine gültige E-Mail-Adresse ein.',
    passwordRequired: 'Bitte gib dein Passwort ein.',
    passwordShort: 'Das Passwort muss mindestens 8 Zeichen lang sein.',
    invalidCredentials: 'E-Mail-Adresse oder Passwort ist falsch.',
    network: 'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung.',
    tooManyRequests: 'Zu viele Versuche. Bitte warte kurz und versuche es erneut.',
    generic: 'Etwas ist schiefgelaufen. Bitte versuche es erneut.',
  },
  google: {
    login: 'Mit Google anmelden',
    register: 'Mit Google registrieren',
    or: 'oder',
    registerHint: 'Gib vorher deinen Einladungscode ein, falls du einen hast.',
    failed: 'Die Anmeldung mit Google hat nicht geklappt. Bitte versuche es erneut.',
  },
  logout: 'Abmelden',
  sessionExpired:
    'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an. Noch nicht synchronisierte Einträge bleiben auf diesem Gerät gespeichert und werden danach hochgeladen.',
  logoutConfirm: {
    title: 'Trotzdem abmelden?',
    body: 'Auf diesem Gerät gibt es {count} Änderungen, die noch nicht synchronisiert sind. Beim Abmelden werden sie gelöscht.',
    bodyOne:
      'Auf diesem Gerät gibt es eine Änderung, die noch nicht synchronisiert ist. Beim Abmelden wird sie gelöscht.',
    cancel: 'Abbrechen',
    confirm: 'Abmelden und löschen',
  },
  checking: 'Anmeldung wird geprüft …',
} as const;
