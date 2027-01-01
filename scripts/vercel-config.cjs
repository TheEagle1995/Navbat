// Fetches the API's settings on Vercel from the Supabase function navbat-config.
// Vercel gives every build and function an OIDC token that names this project; the
// function checks it and answers with the settings kept in Supabase Vault. Values
// already present in the environment win, so Vercel env vars still override.
'use strict';

const CONFIG_URL = 'https://cqqhbmtifkoxxhcvvlhz.supabase.co/functions/v1/navbat-config';

async function loadConfig(token) {
  if (process.env.DATABASE_URL) return; // configured the ordinary way
  if (!token) throw new Error('No DATABASE_URL and no Vercel OIDC token to fetch the settings with');
  const res = await fetch(CONFIG_URL, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`navbat-config answered ${res.status}`);
  const config = await res.json();
  for (const [k, v] of Object.entries(config)) {
    if (process.env[k] === undefined && typeof v === 'string') process.env[k] = v;
  }
}

/** Shell lines for the build: `export K='v'`, single-quoted. */
function shellExports(keys) {
  return keys
    .filter((k) => process.env[k] !== undefined)
    .map((k) => `export ${k}='${String(process.env[k]).replace(/'/g, `'\\''`)}'`)
    .join('\n');
}

module.exports = { loadConfig };

// Build step: `node scripts/vercel-config.cjs <file>` writes what prisma needs.
if (require.main === module) {
  const out = process.argv[2];
  loadConfig(process.env.VERCEL_OIDC_TOKEN)
    .then(() => {
      require('node:fs').writeFileSync(out, shellExports(['DATABASE_URL', 'DIRECT_URL']) + '\n', { mode: 0o600 });
      if (!process.env.DIRECT_URL) throw new Error('DIRECT_URL is missing from the settings');
      console.log('navbat: settings loaded for the build');
    })
    .catch((e) => {
      console.error(`navbat: ${e.message}`);
      process.exit(1);
    });
}
