// Single sign-on via a generic OIDC provider (e.g. Authelia) and SSO-only servers
// (PASSWORD_LOGIN=false). {name} is the provider label from OIDC_DISPLAY_NAME.
export const sso = {
  login: 'Mit {name} anmelden',
  register: 'Mit {name} registrieren',
  failed: 'Die Anmeldung mit {name} hat nicht geklappt. Bitte versuche es erneut.',
  loginIntro: 'Melde dich über die zentrale Anmeldung an.',
  registerIntro:
    'Auf diesem Server legst du dein Konto über die zentrale Anmeldung an. Melde dich dort mit deinem Konto an.',
} as const;
