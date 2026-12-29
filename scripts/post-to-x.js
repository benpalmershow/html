#!/usr/bin/env node
/**
 * Post a tweet via the X API v2 (OAuth 1.0a user context).
 *
 * Text sources (first match wins): --text "...", the x-post block in a
 * marketing pack (--file marketing/<slug>.md), or stdin.
 *
 * Required env (never commit these):
 *   X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET
 * from an X developer app with Read and Write permissions.
 *
 * Endpoint per current X API docs: POST https://api.x.com/2/tweets
 * (OAuth 1.0a user context; JSON body is excluded from the signature).
 * Self-serve (pay-per-use) API Posts are limited to 1 cashtag ($TICKER);
 * that limit is guarded before any request is sent.
 *
 * Usage:
 *   node scripts/post-to-x.js --file marketing/latest.md [--dry-run]
 *   node scripts/post-to-x.js --text "…" [--dry-run]
 * --dry-run prints the request details and never touches the network;
 * missing secrets are tolerated (placeholders used) so the signing and
 * length checks can be verified locally.
 */

const crypto = require('crypto');
const fs = require('fs');

const ENDPOINT = 'https://api.x.com/2/tweets';

function percentEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, ch =>
    '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

function signatureBaseString(method, url, params) {
  const normalized = Object.keys(params)
    .sort()
    .map(key => percentEncode(key) + '=' + percentEncode(params[key]))
    .join('&');
  return [method.toUpperCase(), percentEncode(url), percentEncode(normalized)].join('&');
}

function signRequest(method, url, params, consumerSecret, tokenSecret) {
  const key = percentEncode(consumerSecret) + '&' + percentEncode(tokenSecret);
  const base = signatureBaseString(method, url, params);
  return crypto.createHmac('sha1', key).update(base).digest('base64');
}

function buildAuthHeader(options) {
  const params = {
    oauth_consumer_key: options.consumerKey,
    oauth_nonce: options.nonce || crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: options.timestamp || String(Math.floor(Date.now() / 1000)),
    oauth_token: options.token,
    oauth_version: '1.0'
  };
  params.oauth_signature = signRequest(
    options.method || 'POST',
    options.url || ENDPOINT,
    params,
    options.consumerSecret,
    options.tokenSecret
  );
  const header = 'OAuth ' + Object.keys(params)
    .sort()
    .map(key => percentEncode(key) + '="' + percentEncode(params[key]) + '"')
    .join(', ');
  return { header, signature: params.oauth_signature, params };
}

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

function parseArgs(argv) {
  const args = { text: '', file: '', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--text') args.text = argv[++i] || '';
    else if (arg === '--file') args.file = argv[++i] || '';
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/post-to-x.js (--text "…" | --file marketing/<slug>.md) [--dry-run]');
    return;
  }

  let text = args.text.trim();
  if (!text && args.file) {
    text = textFromPack(fs.readFileSync(args.file, 'utf8'));
    if (!text) {
      console.error(`No <!-- x-post-start --> block found in ${args.file}.Generate one with: npm run marketing:pack`);
      process.exit(1);
    }
  }
  if (!text && !process.stdin.isTTY) {
    text = fs.readFileSync(0, 'utf8').trim();
  }
  if (!text) {
    console.error('No tweet text supplied (--text, --file, or stdin).');
    process.exit(1);
  }

  const weight = weightedLength(text);
  if (weight > 280) {
    console.error(`Tweet is ${weight} weighted chars (max 280). Shorten it and retry.`);
    process.exit(1);
  }

  const cashtags = cashtagsIn(text);
  if (cashtags.length > 1) {
    console.error(`Post contains ${cashtags.length} cashtags (${cashtags.join(', ')}); API-created posts are limited to 1 cashtag. Shorten it and retry.`);
    process.exit(1);
  }

  const env = {
    consumerKey: process.env.X_API_KEY || '',
    consumerSecret: process.env.X_API_SECRET || '',
    token: process.env.X_ACCESS_TOKEN || '',
    tokenSecret: process.env.X_ACCESS_TOKEN_SECRET || ''
  };
  const missing = [
    ['X_API_KEY', env.consumerKey],
    ['X_API_SECRET', env.consumerSecret],
    ['X_ACCESS_TOKEN', env.token],
    ['X_ACCESS_TOKEN_SECRET', env.tokenSecret]
  ].filter(([, value]) => !value).map(([name]) => name);

  if (missing.length && !args.dryRun) {
    console.error('Missing required environment variables: ' + missing.join(', '));
    console.error('Create an X developer app with Read and Write permissions and set them as workflow secrets. Nothing was posted.');
    process.exit(2);
  }

  const auth = buildAuthHeader({
    consumerKey: env.consumerKey || 'dry-run-consumer-key',
    consumerSecret: env.consumerSecret || 'dry-run-consumer-secret',
    token: env.token || 'dry-run-access-token',
    tokenSecret: env.tokenSecret || 'dry-run-token-secret'
  });

  if (args.dryRun) {
    console.log('DRY RUN — no request sent.');
    console.log('Endpoint: POST ' + ENDPOINT);
    console.log('Weighted length: ' + weight + ' / 280');
    if (missing.length) console.log('Missing secrets (placeholders used): ' + missing.join(', '));
    console.log('Authorization: ' + auth.header);
    console.log('Body: ' + JSON.stringify({ text }));
    return;
  }

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: auth.header,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ text })
  });
  const body = await response.text();
  console.log('X API responded ' + response.status + ': ' + body.slice(0, 500));
  if (!response.ok) process.exit(1);
}

module.exports = { percentEncode, signatureBaseString, signRequest, buildAuthHeader, weightedLength, cashtagsIn, textFromPack };

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}
