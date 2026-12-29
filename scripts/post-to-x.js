#!/usr/bin/env node
/**
 * Post via the X API v2 (OAuth 2.0 user context).
 *
 * New X apps cannot use OAuth 1.0a (disabled for newly created apps), so
 * this poster refreshes a short-lived access token from the stored refresh
 * token, then POSTs https://api.x.com/2/tweets as the authorized user.
 *
 * Refresh tokens are SINGLE-USE and rotate on every refresh (about a
 * 6-month lifetime). The new refresh token is written to --refresh-out
 * (default x-refresh-token.txt, gitignored) BEFORE posting and MUST be
 * persisted back to the X_REFRESH_TOKEN secret or the next run breaks.
 * The Marketing workflow does this with `gh secret set` (GH_PAT); a local
 * run must update the secret itself. Refresh from one place at a time -
 * local and workflow runs consume the same rotation chain.
 *
 * Required env (never commit these):
 *   X_CLIENT_ID, X_CLIENT_SECRET, X_REFRESH_TOKEN
 * Mint them once with scripts/x-authorize.js (npm run x:authorize).
 *
 * Self-serve (pay-per-use) API Posts are limited to 1 cashtag ($TICKER);
 * that limit is guarded before any request is sent.
 *
 * Text sources (first match wins): --text "...", the x-post block in a
 * marketing pack (--file marketing/<slug>.md), or stdin.
 * --dry-run performs length/cashtag checks only: no network, no refresh.
 */

const fs = require('fs');

const ENDPOINT = 'https://api.x.com/2/tweets';
const TOKEN_ENDPOINT = 'https://api.x.com/2/oauth2/token';
const DEFAULT_REFRESH_OUT = 'x-refresh-token.txt';

function weightedLength(text) {
  return [...String(text || '').replace(/https?:\/\/\S+/g, 'x'.repeat(23))].length;
}

/** Cashtags ($AAPL-style) in text; API-created Posts allow at most 1. */
function cashtagsIn(text) {
  return String(text || '').match(/\$[A-Za-z]{1,6}\b/g) || [];
}

function textFromPack(markdown) {
  const match = String(markdown || '').match(/<!-- x-post-start -->\s*([\s\S]*?)\s*<!-- x-post-end -->/);
  return match ? match[1].trim() : '';
}

function basicAuthHeader(clientId, clientSecret) {
  return 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
}

async function refreshAccessToken(credentials, fetchImpl = fetch) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: credentials.refreshToken
  }).toString();
  const response = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(credentials.clientId, credentials.clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: body
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(`Token refresh failed (${response.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresIn: data.expires_in || 0,
    scope: data.scope || ''
  };
}

async function createPost(accessToken, text, fetchImpl = fetch) {
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ text: text })
  });
  return { status: response.status, ok: response.ok, body: await response.text() };
}

function parseArgs(argv) {
  const args = { text: '', file: '', dryRun: false, refreshOut: DEFAULT_REFRESH_OUT };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--text') args.text = argv[++i] || '';
    else if (arg === '--file') args.file = argv[++i] || '';
    else if (arg === '--refresh-out') args.refreshOut = argv[++i] || DEFAULT_REFRESH_OUT;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/post-to-x.js (--text "…" | --file marketing/<slug>.md) [--refresh-out file] [--dry-run]');
    return;
  }

  let text = args.text.trim();
  if (!text && args.file) {
    text = textFromPack(fs.readFileSync(args.file, 'utf8'));
    if (!text) {
      console.error(`No <!-- x-post-start --> block found in ${args.file}. Generate one with: npm run marketing:pack`);
      process.exit(1);
    }
  }
  if (!text && !process.stdin.isTTY) {
    text = fs.readFileSync(0, 'utf8').trim();
  }
  if (!text) {
    console.error('No post text supplied (--text, --file, or stdin).');
    process.exit(1);
  }

  const weight = weightedLength(text);
  if (weight > 280) {
    console.error(`Post is ${weight} weighted chars (max 280). Shorten it and retry.`);
    process.exit(1);
  }

  const cashtags = cashtagsIn(text);
  if (cashtags.length > 1) {
    console.error(`Post contains ${cashtags.length} cashtags (${cashtags.join(', ')}); API-created posts are limited to 1 cashtag. Shorten it and retry.`);
    process.exit(1);
  }

  const credentials = {
    clientId: process.env.X_CLIENT_ID || '',
    clientSecret: process.env.X_CLIENT_SECRET || '',
    refreshToken: process.env.X_REFRESH_TOKEN || ''
  };
  const missing = [
    ['X_CLIENT_ID', credentials.clientId],
    ['X_CLIENT_SECRET', credentials.clientSecret],
    ['X_REFRESH_TOKEN', credentials.refreshToken]
  ].filter(([, value]) => !value).map(([name]) => name);

  if (args.dryRun) {
    console.log('DRY RUN — no request sent, no token refreshed.');
    console.log('Flow: POST ' + TOKEN_ENDPOINT + ' (grant_type=refresh_token) → POST ' + ENDPOINT + ' (Bearer)');
    console.log('Weighted length: ' + weight + ' / 280; cashtags: ' + cashtags.length + ' / 1');
    console.log('Rotated refresh token would be written to: ' + args.refreshOut);
    if (missing.length) console.log('Missing env (tolerated in dry-run): ' + missing.join(', '));
    return;
  }

  if (missing.length) {
    console.error('Missing required environment variables: ' + missing.join(', '));
    console.error('Mint them once with: npm run x:authorize (see scripts/x-authorize.js). Nothing was posted.');
    process.exit(2);
  }

  const refreshed = await refreshAccessToken(credentials);
  console.log('Access token scopes: ' + (refreshed.scope || '(none reported)'));

  // Persist-before-post: the old refresh token is now invalid whatever
  // happens next, so the new one must survive even if posting fails.
  if (refreshed.refreshToken) {
    fs.writeFileSync(args.refreshOut, refreshed.refreshToken + '\n', { mode: 0o600 });
    console.log(`Rotated refresh token written to ${args.refreshOut} - persist it to the X_REFRESH_TOKEN secret before the next run.`);
  } else {
    console.error('WARNING: token endpoint returned no new refresh token; the rotation chain is broken. Re-authorize with npm run x:authorize.');
  }

  const result = await createPost(refreshed.accessToken, text);
  console.log('X API responded ' + result.status + ': ' + result.body.slice(0, 500));
  if (!result.ok) process.exit(1);
}

module.exports = {
  ENDPOINT,
  TOKEN_ENDPOINT,
  weightedLength,
  cashtagsIn,
  textFromPack,
  basicAuthHeader,
  refreshAccessToken,
  createPost
};

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}
