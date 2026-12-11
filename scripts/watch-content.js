#!/usr/bin/env node
/**
 * Watch markdown sources and regenerate the generated indexes
 * (json/journal-tags.json, json/article-index.json, RSS/sitemaps)
 * whenever a frontmatter field such as `tags` changes.
 *
 * journal.html renders tags from json/journal-tags.json, not from the
 * .md files directly, so editing frontmatter without regenerating leaves
 * stale tags in the preview. Run this alongside the local static server:
 *   npm run watch:content
 *   python3 -m http.server 8000
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WATCH_DIRS = [path.join(ROOT, 'article')];
const WATCH_FILES = [path.join(ROOT, 'json/journal.json')];

let timer = null;
let running = false;
let queued = false;

function fileHash(file) {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch (error) {
    return null;
  }
}

let lastJournalHash = WATCH_FILES.length ? fileHash(WATCH_FILES[0]) : null;

function regenerate(reason) {
  if (running) {
    queued = true;
    return;
  }
  running = true;
  try {
    console.log(`\n[watch-content] ${reason}; regenerating...`);
    execFileSync(process.execPath, [path.join(__dirname, 'build-article-index.js')], { cwd: ROOT, stdio: 'inherit' });
    execFileSync(process.execPath, [path.join(__dirname, 'generate-rss.js')], { cwd: ROOT, stdio: 'inherit' });
    console.log('[watch-content] done.');
  } catch (error) {
    console.error(`[watch-content] regeneration failed: ${error.message}`);
  } finally {
    running = false;
    if (WATCH_FILES.length) lastJournalHash = fileHash(WATCH_FILES[0]);
    if (queued) {
      queued = false;
      schedule('change during regeneration');
    }
  }
}

function schedule(reason) {
  clearTimeout(timer);
  timer = setTimeout(() => regenerate(reason), 250);
}

WATCH_DIRS.forEach(dir => {
  if (!fs.existsSync(dir)) return;
  fs.watch(dir, { recursive: true }, (_event, filename) => {
    if (filename && !filename.endsWith('.md')) return;
    schedule(`changed ${filename || dir}`);
  });
});

WATCH_FILES.forEach(file => {
  if (!fs.existsSync(file)) return;
  fs.watch(file, () => {
    const hash = fileHash(file);
    if (hash === lastJournalHash) return;
    schedule(`changed ${path.relative(ROOT, file)}`);
  });
});

console.log('[watch-content] watching article/ and json/journal.json for changes (Ctrl-C to stop).');

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
