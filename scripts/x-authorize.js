#!/usr/bin/env node
/**
 * One-time OAuth 2.0 authorization for scripts/post-to-x.js.
 *
 * New X apps must use OAuth 2.0 (OAuth 1.0a is disabled for newly created
 * apps). This helper runs the Authorization Code + PKCE flow once, as the
 * X account owner, to mint the refresh token the poster rotates from.
 *
 *   1. Add http://127.0.0.1:8080/callback as a Callback URI on the
 *      X Developer Console app (User authentication settings), if absent.
 *   2. X_CLIENT_ID=<from console> node scripts/x-authorize.js --url
 *      Open the printed URL, sign in as the posting account, approve.
 *      The browser lands on the redirect URI with ?code=... in the
 *      address bar (connection-refused page is expected and fine).
 *   3. Quickly (codes live ~30s), in the SAME terminal:
 *      X_CLIENT_ID=... X_CLIENT_SECRET=... \
 *        node scripts/x-authorize.js --code <paste-code> --set-github-secrets
 *      --set-github-secrets stores X_CLIENT_ID, X_CLIENT_SECRET and
 *      X_REFRESH_TOKEN as GitHub repo secrets via the `gh` CLI (values go
 *      through stdin, never argv or logs). Without it, tokens are written
 *      to gitignored x-oauth-tokens.json (mode 0600) instead.
 *
 * Preferred (--listen): runs a local callback server on the redirect URI,
 * prints the authorize URL, and completes the exchange automatically when
 * the browser lands back - no code copying, no 30s race. The client secret
 * (and optional GH_PAT) can be supplied via macOS Keychain entries named
 * by X_CLIENT_SECRET_KEYCHAIN / GH_PAT_KEYCHAIN (service names); entries
 * are deleted after successful use. With --set-github-secrets it also
 * stores GH_PAT when present.
 *
 * Treat the code and the tokens like passwords: run this in your own
 * terminal only - never paste them into chat, code, or commits.
 * State (PKCE verifier) is kept in gitignored x-oauth-state.json.
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const { spawnSync } = require('child_process');

const AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
const TOKEN_ENDPOINT = 'https://api.x.com/2/oauth2/token';
const STATE_FILE = 'x-oauth-state.json';
const TOKENS_FILE = 'x-oauth-tokens.json';
const DEFAULT_REDIRECT_URI = 'http://127.0.0.1:8080/callback';
const SCOPES = 'tweet.write offline.access';

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

function pkceChallenge(verifier) {
  return base64url(crypto.createHash('sha256').update(verifier).digest());
}

function generatePkce() {
  const verifier = base64url(crypto.randomBytes(32));
  return { verifier: verifier, challenge: pkceChallenge(verifier) };
}

function buildAuthorizeUrl(options) {
  return AUTHORIZE_URL
    + '?response_type=code'
    + '&client_id=' + encodeURIComponent(options.clientId)
    + '&redirect_uri=' + encodeURIComponent(options.redirectUri)
    + '&scope=' + SCOPES.split(' ').map(encodeURIComponent).join('%20')
    + '&state=' + encodeURIComponent(options.state)
    + '&code_challenge=' + encodeURIComponent(options.challenge)
    + '&code_challenge_method=S256';
}

/** Accept a bare code or a full redirect URL; verify state when present. */
function extractCode(input, expectedState) {
  const value = String(input || '').trim();
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    const state = url.searchParams.get('state');
    if (expectedState && state && state !== expectedState) {
      throw new Error('State mismatch: the URL is not from the current --url run. Start over with --url.');
    }
    const code = url.searchParams.get('code');
    if (!code) throw new Error('No code= parameter found in that URL.');
    return code;
  }
  return value;
}

async function exchangeCode(credentials, fetchImpl = fetch) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: credentials.code,
    redirect_uri: credentials.redirectUri,
    client_id: credentials.clientId,
    code_verifier: credentials.verifier
  }).toString();
  const response = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(credentials.clientId + ':' + credentials.clientSecret).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: body
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(`Code exchange failed (${response.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data;
}

function setGithubSecret(name, value) {
  const result = spawnSync('gh', ['secret', 'set', name], { input: value, encoding: 'utf8' });
  if (result.error) throw new Error(`Could not run gh: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`gh secret set ${name} failed: ${(result.stderr || '').trim()}`);
  console.log('Stored GitHub secret ' + name + '.');
}

function readKeychainSecret(service) {
  const result = spawnSync('security', ['find-generic-password', '-ws', service], { encoding: 'utf8' });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

function deleteKeychainSecret(service, account) {
  spawnSync('security', ['delete-generic-password', '-s', service, '-a', account], { encoding: 'utf8' });
}

/**
 * Local callback server flow: prints the authorize URL, waits for the
 * browser to land on the redirect URI, exchanges the code immediately,
 * optionally stores GitHub secrets, clears any keychain sources, then
 * exits (0 success, 1 failed exchange, 2 timeout/listen error).
 */
async function listenFlow(options, exchangeImpl = exchangeCode) {
  const pkce = generatePkce();
  const state = base64url(crypto.randomBytes(16));
  const redirect = new URL(options.redirectUri);
  const port = Number(redirect.port || 80);

  console.log('Open this URL signed in as the posting account, then Approve:');
  console.log(buildAuthorizeUrl({ clientId: options.clientId, redirectUri: options.redirectUri, state: state, challenge: pkce.challenge }));
  console.log('Waiting for the browser to return to ' + options.redirectUri + ' (timeout 5 min, Ctrl-C to cancel)...');

  const finish = (code) => process.exit(code);
  const server = http.createServer(async (req, res) => {
    const respond = (status, body, type) => {
      res.writeHead(status, { 'Content-Type': type || 'text/plain' });
      res.end(body);
    };
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname !== redirect.pathname) {
        respond(404, 'Not found');
        return;
      }
      const oauthError = url.searchParams.get('error');
      if (oauthError) throw new Error('X returned error: ' + oauthError + ' ' + (url.searchParams.get('error_description') || ''));
      const code = url.searchParams.get('code');
      if (!code) throw new Error('No code parameter in callback.');
      if (url.searchParams.get('state') !== state) throw new Error('State mismatch - restart the flow.');

      const tokens = await exchangeImpl({
        clientId: options.clientId,
        clientSecret: options.clientSecret,
        code: code,
        verifier: pkce.verifier,
        redirectUri: options.redirectUri
      });
      if (!tokens.refresh_token) throw new Error('Exchange returned no refresh_token (offline.access required).');

      if (options.setGithubSecrets) {
        setGithubSecret('X_CLIENT_ID', options.clientId);
        setGithubSecret('X_CLIENT_SECRET', options.clientSecret);
        setGithubSecret('X_REFRESH_TOKEN', tokens.refresh_token);
        if (options.ghPat) setGithubSecret('GH_PAT', options.ghPat);
      } else {
        fs.writeFileSync(TOKENS_FILE, JSON.stringify({
          client_id: options.clientId,
          refresh_token: tokens.refresh_token,
          expires_in: tokens.expires_in,
          scope: tokens.scope
        }, null, 2) + '\n', { mode: 0o600 });
        console.log('Tokens written to gitignored ' + TOKENS_FILE + ' (mode 0600).');
      }

      for (const entry of options.clearKeychain || []) {
        deleteKeychainSecret(entry.service, entry.account);
        console.log('Cleared keychain entry ' + entry.service + '.');
      }

      console.log('Authorization complete.');
      respond(200, '<html><body style="font-family:system-ui">Authorization complete. You can close this tab and return to the terminal.</body></html>', 'text/html');
      server.close(() => finish(0));
      setTimeout(() => finish(0), 500).unref();
    } catch (error) {
      console.error(error.message || error);
      respond(500, 'Authorization failed: ' + (error.message || error) + ' (see terminal)');
      server.close(() => finish(1));
      setTimeout(() => finish(1), 500).unref();
    }
  });

  server.on('error', (error) => {
    console.error('Could not listen on ' + options.redirectUri + ': ' + error.message);
    console.error('Pick a free port, register it as the Callback URI, and pass --redirect-uri http://127.0.0.1:<port>/callback.');
    finish(2);
  });
  server.listen(port, '127.0.0.1');
  setTimeout(() => {
    console.error('Timed out waiting for browser approval.');
    server.close(() => finish(2));
  }, 5 * 60 * 1000).unref();
}

function parseArgs(argv) {
  const args = { url: false, listen: false, code: '', clientId: '', redirectUri: '', setGithubSecrets: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url') args.url = true;
    else if (arg === '--listen') args.listen = true;
    else if (arg === '--code') args.code = argv[++i] || '';
    else if (arg === '--client-id') args.clientId = argv[++i] || '';
    else if (arg === '--redirect-uri') args.redirectUri = argv[++i] || '';
    else if (arg === '--set-github-secrets') args.setGithubSecrets = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const redirectUri = args.redirectUri || process.env.X_REDIRECT_URI || DEFAULT_REDIRECT_URI;
  const clientId = args.clientId || process.env.X_CLIENT_ID || '';

  if (args.help || (!args.url && !args.code && !args.listen)) {
    console.log('Usage:');
    console.log('  X_CLIENT_ID=<id> node scripts/x-authorize.js --url');
    console.log('  X_CLIENT_ID=<id> X_CLIENT_SECRET=<secret> node scripts/x-authorize.js --code <code-or-url> [--set-github-secrets]');
    console.log('  X_CLIENT_ID=<id> node scripts/x-authorize.js --listen [--set-github-secrets]');
    console.log('    (--listen reads X_CLIENT_SECRET / GH_PAT from env or the keychain');
    console.log('     services named by X_CLIENT_SECRET_KEYCHAIN / GH_PAT_KEYCHAIN)');
    console.log('Redirect URI used: ' + redirectUri + ' (register it first if needed; override with --redirect-uri)');
    return;
  }

  if (args.listen) {
    if (!clientId) {
      console.error('Set X_CLIENT_ID (console Keys and tokens page) and re-run with --listen.');
      process.exit(2);
    }
    const account = process.env.USER || '';
    const clearKeychain = [];
    let clientSecret = process.env.X_CLIENT_SECRET || '';
    if (!clientSecret && process.env.X_CLIENT_SECRET_KEYCHAIN) {
      clientSecret = readKeychainSecret(process.env.X_CLIENT_SECRET_KEYCHAIN);
      if (clientSecret) clearKeychain.push({ service: process.env.X_CLIENT_SECRET_KEYCHAIN, account: account });
    }
    let ghPat = '';
    if (process.env.GH_PAT_KEYCHAIN) {
      ghPat = readKeychainSecret(process.env.GH_PAT_KEYCHAIN);
      if (ghPat) clearKeychain.push({ service: process.env.GH_PAT_KEYCHAIN, account: account });
    }
    if (!clientSecret) {
      console.error('No client secret available: set X_CLIENT_SECRET, or stash it in the macOS Keychain and name the service via X_CLIENT_SECRET_KEYCHAIN.');
      process.exit(2);
    }
    await listenFlow({
      clientId: clientId,
      clientSecret: clientSecret,
      ghPat: ghPat,
      redirectUri: redirectUri,
      setGithubSecrets: args.setGithubSecrets,
      clearKeychain: clearKeychain
    });
    return;
  }

  if (args.code) {
    const clientSecret = process.env.X_CLIENT_SECRET || '';
    if (!clientId || !clientSecret) {
      console.error('Set X_CLIENT_ID and X_CLIENT_SECRET in the environment first (from the console Keys and tokens page).');
      process.exit(2);
    }
    if (!fs.existsSync(STATE_FILE)) {
      console.error('No saved PKCE state (' + STATE_FILE + '). Run the --url step first, in this same directory.');
      process.exit(2);
    }
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const code = extractCode(args.code, saved.state);
    const tokens = await exchangeCode({
      clientId: clientId,
      clientSecret: clientSecret,
      code: code,
      verifier: saved.verifier,
      redirectUri: saved.redirectUri
    });
    fs.unlinkSync(STATE_FILE);

    if (!tokens.refresh_token) {
      console.error('Exchange succeeded but returned no refresh_token - offline.access must be in scope. Start over with --url.');
      process.exit(1);
    }

    if (args.setGithubSecrets) {
      setGithubSecret('X_CLIENT_ID', clientId);
      setGithubSecret('X_CLIENT_SECRET', clientSecret);
      setGithubSecret('X_REFRESH_TOKEN', tokens.refresh_token);
      console.log('Done. The poster is fully configured; nothing sensitive was printed.');
    } else {
      fs.writeFileSync(TOKENS_FILE, JSON.stringify({
        client_id: clientId,
        refresh_token: tokens.refresh_token,
        expires_in: tokens.expires_in,
        scope: tokens.scope
      }, null, 2) + '\n', { mode: 0o600 });
      console.log('Tokens written to gitignored ' + TOKENS_FILE + ' (mode 0600).');
      console.log('Store the refresh token as the X_REFRESH_TOKEN GitHub secret, e.g.:');
      console.log('  gh secret set X_REFRESH_TOKEN --body "$(jq -r .refresh_token ' + TOKENS_FILE + ')"');
      console.log('  gh secret set X_CLIENT_ID --body "' + clientId + '"');
      console.log('  gh secret set X_CLIENT_SECRET   # prompted securely');
    }
    return;
  }

  if (!clientId) {
    console.error('Set X_CLIENT_ID (console Keys and tokens page) and re-run with --url.');
    process.exit(2);
  }
  const pkce = generatePkce();
  const state = base64url(crypto.randomBytes(16));
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    verifier: pkce.verifier,
    state: state,
    redirectUri: redirectUri,
    createdAt: Date.now()
  }, null, 2) + '\n', { mode: 0o600 });

  console.log('Open this URL signed in as the posting account, then Approve:');
  console.log(buildAuthorizeUrl({ clientId: clientId, redirectUri: redirectUri, state: state, challenge: pkce.challenge }));
  console.log('');
  console.log('After approval the browser lands on ' + redirectUri + ' with ?code=... in the address bar');
  console.log('(a connection-refused page there is expected - the code is in the URL).');
  console.log('Codes expire in about 30 seconds, so immediately run, in this terminal:');
  console.log('  X_CLIENT_ID=<id> X_CLIENT_SECRET=<secret> node scripts/x-authorize.js --code <paste-code-or-full-url> --set-github-secrets');
}

module.exports = {
  AUTHORIZE_URL,
  TOKEN_ENDPOINT,
  DEFAULT_REDIRECT_URI,
  SCOPES,
  pkceChallenge,
  generatePkce,
  buildAuthorizeUrl,
  extractCode,
  exchangeCode,
  readKeychainSecret,
  deleteKeychainSecret,
  listenFlow
};

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}
