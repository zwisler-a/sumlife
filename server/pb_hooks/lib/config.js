// Runtime configuration read from environment variables.
// Load inside handlers with: const config = require(`${__hooks}/lib/config.js`);

const PROVIDERS = ['gemini', 'hermes'];

/** Loads a sibling lib in the JSVM (__hooks) and in Node tests (relative path). */
function lib(name) {
  if (typeof __hooks !== 'undefined') return require(`${__hooks}/lib/${name}`);
  return require('./' + name);
}

/**
 * AI provider settings from the environment (pending ADR "hermes-ai-provider"). Pure: `getenv`
 * is passed in, so Node tests can call it.
 * - AI_PROVIDER: gemini (default; also for unknown values, flagged as invalidProvider) | hermes
 * - mock: AI_MOCK=1 or GEMINI_MOCK=1, or the selected provider is not configured
 *   (gemini: no GEMINI_API_KEY; hermes: no HERMES_API_URL or HERMES_API_KEY) (ADR-0005)
 */
function resolveAiSettings(getenv) {
  const env = function (name) {
    const v = getenv(name);
    return typeof v === 'string' ? v.trim() : '';
  };
  const raw = env('AI_PROVIDER').toLowerCase();
  const provider = raw === 'hermes' ? 'hermes' : 'gemini';
  const forcedMock = env('AI_MOCK') === '1' || env('GEMINI_MOCK') === '1';
  const settings = {
    provider: provider,
    invalidProvider: raw !== '' && PROVIDERS.indexOf(raw) < 0 ? raw : '',
    mock: forcedMock,
  };
  if (provider === 'hermes') {
    const hermes = lib('hermes.js');
    const timeout = Number(env('HERMES_TIMEOUT_SECONDS'));
    settings.apiUrl = env('HERMES_API_URL');
    settings.apiKey = env('HERMES_API_KEY');
    settings.model = env('HERMES_MODEL') || hermes.DEFAULT_HERMES_MODEL;
    settings.timeoutSeconds =
      isFinite(timeout) && timeout > 0 ? timeout : hermes.DEFAULT_HERMES_TIMEOUT_SECONDS;
    settings.mock = forcedMock || !settings.apiUrl || !settings.apiKey;
  } else {
    settings.mock = forcedMock || !env('GEMINI_API_KEY');
  }
  return settings;
}

/** Settings of the configured AI provider (JSVM only). */
function aiSettings() {
  return resolveAiSettings(function (name) {
    return $os.getenv(name);
  });
}

/** AI runs against fixtures when mocked (see resolveAiSettings). Name kept for older callers. */
function geminiMockEnabled() {
  return aiSettings().mock;
}

/** Directory with AI mock fixtures (server/pb_hooks/fixtures/ai). */
function aiFixturesDir() {
  return __hooks + '/fixtures/ai';
}

module.exports = {
  PROVIDERS,
  resolveAiSettings,
  aiSettings,
  geminiMockEnabled,
  aiMockEnabled: geminiMockEnabled,
  aiFixturesDir,
};
