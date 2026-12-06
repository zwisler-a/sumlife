/// <reference path="../pb_data/types.d.ts" />
// Integrator fix (auth brute force, ADR-0041): PocketBase ships with rate limiting switched off,
// so the login endpoints of every auth collection (users and _superusers, which the /_/
// dashboard uses) could be brute-forced without limit. Share links (ACC-10) make the server
// reachable by outsiders, so turn the limiter on for the endpoints that guard access.
// Limits are per client IP and label; behind a reverse proxy PocketBase only sees the real
// client IP when Settings > Application > "User IP proxy headers" (trustedProxy) is set
// (docs/operations.md).

const RULES = [
  // auth-with-password / -oauth2 / -otp of all auth collections (users, _superusers)
  { label: '*:auth', maxRequests: 10, duration: 60, audience: '' },
  { label: '*:requestPasswordReset', maxRequests: 5, duration: 60, audience: '' },
  { label: '*:requestVerification', maxRequests: 5, duration: 60, audience: '' },
  { label: '*:requestOTP', maxRequests: 5, duration: 60, audience: '' },
  // registration with invite codes (ACC-1): guessing codes
  { label: '/api/sumlife/register', maxRequests: 10, duration: 60, audience: '' },
  // public share links (ACC-10): guessing tokens
  { label: '/api/sumlife/share/', maxRequests: 30, duration: 60, audience: '' },
];

// PocketBase pre-fills (disabled) default rules, among them "/api/" (300 per 10 s), "*:create"
// (20 per 5 s) and "/api/batch" (3 per 1 s). They are not taken over: a first sync can push far
// more records than that, and the first matching rule in list order wins, so "/api/" would
// shadow the narrower share rule. If an operator already enabled rate limiting, their rules are
// kept after ours.
migrate(
  (app) => {
    const settings = app.settings();
    const own = (rule) => RULES.some((r) => r.label === rule.label);
    const kept = settings.rateLimits.enabled
      ? (settings.rateLimits.rules || []).filter((rule) => !own(rule))
      : [];
    settings.rateLimits.enabled = true;
    settings.rateLimits.rules = [...RULES, ...kept];
    app.save(settings);
  },
  (app) => {
    const settings = app.settings();
    settings.rateLimits.rules = (settings.rateLimits.rules || []).filter(
      (rule) => !RULES.some((own) => own.label === rule.label),
    );
    settings.rateLimits.enabled = false;
    app.save(settings);
  },
);
