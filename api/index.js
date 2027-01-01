// Vercel function: every request is rewritten here (vercel.json) and served by the Nest app
// compiled into dist/ by the build command. Settings come from the environment, or, when
// the project has none, from Supabase through the request's Vercel OIDC token.
const { loadConfig } = require('../scripts/vercel-config.cjs');

let boot = null;

module.exports = async function handler(req, res) {
  boot ??= loadConfig(req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN).catch((e) => {
    boot = null; // retried on the next request
    throw e;
  });
  try {
    await boot;
  } catch (e) {
    console.error(`navbat: settings unavailable: ${e.message}`);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ statusCode: 503, message: 'Server settings unavailable' }));
    return;
  }
  // Loaded after the settings: Nest reads and validates the environment on import.
  return require('../dist/serverless.js').default(req, res);
};
