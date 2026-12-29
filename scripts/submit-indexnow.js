#!/usr/bin/env node
/**
 * IndexNow submission (Bing, Yandex, Naver, …) for changed URLs.
 *
 * The key is a public-by-design token: a 32-char hex file "<key>.txt" at the
 * repo root, served at https://howdystranger.net/<key>.txt so participating
 * engines can verify ownership. Create it once with --generate-key; commit
 * the file (it is not a secret).
 *
 * Usage:
 *   node scripts/submit-indexnow.js [--slug <slug>] [--limit 50] [--dry-run]
 *   node scripts/submit-indexnow.js --generate-key
 *
 * Default submits the latest --limit article canonical URLs plus the main
 * pages. Run after deploying so the URLs resolve.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pages = require('./build-article-pages.js');

const SITE_URL = pages.SITE_URL;
const ROOT = path.join(__dirname, '..');
const HOST = 'howdystranger.net';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const KEY_FILE_RE = /^([a-f0-9]{32})\.txt$/;

function findKey() {
  if (process.env.INDEXNOW_KEY) return process.env.INDEXNOW_KEY;
  const hit = fs.readdirSync(ROOT).map(name => name.match(KEY_FILE_RE)).find(Boolean);
  return hit ? hit[1] : '';
}

function generateKey() {
  const existing = findKey();
  if (existing) {
    console.log('IndexNow key already exists: ' + existing + '.txt');
    return existing;
  }
  const key = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(ROOT, key + '.txt'), key + '\n', 'utf8');
  console.log('Wrote IndexNow key file: ' + key + '.txt (commit it; the key is public by design)');
  return key;
}

/** Slugs in journal publication order; see marketing-pack.js for why
 *  date-sorted order is not trusted (mtime fallback in fresh checkouts). */
function journalSlugOrder() {
  try {
    const days = JSON.parse(fs.readFileSync(path.join(ROOT, 'json/journal.json'), 'utf8'));
    const slugs = [];
    const seen = new Set();
    for (const day of days) {
      for (const entry of day.entries || []) {
        if (!entry.file) continue;
        const slug = path.basename(entry.file, '.md');
        if (!seen.has(slug)) {
          seen.add(slug);
          slugs.push(slug);
        }
      }
    }
    return slugs;
  } catch {
    return [];
  }
}

function collectUrls(options) {
  const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'json/article-index.json'), 'utf8'));
  if (options.slug) {
    const entry = index.find(item => item.id === options.slug);
    if (!entry) {
      console.error('No article with slug "' + options.slug + '" in json/article-index.json.');
      process.exit(1);
    }
    return [SITE_URL + entry.url, pages.shareUrl(entry.id)];
  }
  const byId = new Map(index.map(entry => [entry.id, entry]));
  const journalSlugs = journalSlugOrder();
  const journalSet = new Set(journalSlugs);
  const ordered = journalSlugs
    .map(slug => byId.get(slug))
    .filter(Boolean)
    .concat(index.filter(entry => !journalSet.has(entry.id)));
  const articles = ordered.slice(0, options.limit).map(entry => SITE_URL + entry.url);
  const staticPages = [SITE_URL + '/', SITE_URL + '/financials.html', SITE_URL + '/media.html', SITE_URL + '/one-pager.html'];
  return [...new Set([...articles, ...staticPages])];
}

function parseArgs(argv) {
  const args = { slug: '', limit: 50, dryRun: false, generateKey: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--slug') args.slug = argv[++i] || '';
    else if (arg === '--limit') args.limit = Math.max(1, parseInt(argv[++i], 10) || 50);
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--generate-key') args.generateKey = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/submit-indexnow.js [--slug <slug>] [--limit 50] [--dry-run] | --generate-key');
    return;
  }

  if (args.generateKey) {
    generateKey();
    return;
  }

  const key = findKey();
  if (!key) {
    console.error('No IndexNow key found. Run: node scripts/submit-indexnow.js --generate-key (then commit the .txt file and deploy).');
    process.exit(1);
  }

  const payload = {
    host: HOST,
    key: key,
    keyLocation: SITE_URL + '/' + key + '.txt',
    urlList: collectUrls(args)
  };

  if (args.dryRun) {
    console.log('DRY RUN — no request sent. ' + payload.urlList.length + ' URL(s):');
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload)
  });
  const body = await response.text();
  console.log('IndexNow responded ' + response.status + ' for ' + payload.urlList.length + ' URL(s). ' + body.slice(0, 300));
  if (response.status !== 200 && response.status !== 202) process.exit(1);
}

module.exports = { findKey, generateKey, collectUrls };

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}
