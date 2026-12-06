// Runtime configuration read from environment variables.
// Load inside handlers with: const config = require(`${__hooks}/lib/config.js`);

/** Gemini runs against fixtures when GEMINI_MOCK=1 or no API key is configured (ADR-0005). */
function geminiMockEnabled() {
  return $os.getenv('GEMINI_MOCK') === '1' || !$os.getenv('GEMINI_API_KEY');
}

/** Directory with Gemini mock fixtures (server/pb_hooks/fixtures/ai). */
function aiFixturesDir() {
  return __hooks + '/fixtures/ai';
}

module.exports = { geminiMockEnabled, aiFixturesDir };
