#!/usr/bin/env node
/**
 * Journal full-text search index.
 *
 * Reads json/journal.json, strips each file-backed entry's markdown down to
 * plain text, and writes json/journal-search.json keyed by entry.file. The
 * journal page fetches this lazily on the first text search so title/preview
 * matching stays instant and full-body matching doesn't bloat the critical
 * path.
 *
 * Usage: node scripts/build-journal-search-index.js
 */

const fs = require('fs');
const path = require('path');
const MarkdownUtils = require('../js/markdown.js');

const ROOT = path.join(__dirname, '..');
const JOURNAL_FILE = path.join(ROOT, 'json/journal.json');
const OUT_FILE = path.join(ROOT, 'json/journal-search.json');

const { parseMarkdown } = MarkdownUtils;

const MAX_CHARS_PER_ENTRY = 200000;

function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function markdownToText(markdown) {
  // parseMarkdown handles frontmatter, markdown syntax, and raw HTML blocks;
  // converting its output to text keeps the index consistent with what
  // readers actually see.
  try {
    return htmlToText(parseMarkdown(markdown));
  } catch (e) {
    // Fall back to a naive strip if the renderer rejects a file.
    return htmlToText(String(markdown || '').replace(/^---[\s\S]*?---/, ''));
  }
}

function main() {
  const journal = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8'));
  const days = Array.isArray(journal) ? journal : (journal.days || journal.entries || []);

  const index = {};
  let count = 0;

  for (const day of days) {
    for (const entry of (day.entries || [])) {
      if (!entry.file || index[entry.file]) continue;
      const filePath = path.join(ROOT, entry.file);
      if (!fs.existsSync(filePath)) continue;
      const text = markdownToText(fs.readFileSync(filePath, 'utf8')).slice(0, MAX_CHARS_PER_ENTRY);
      if (text) {
        index[entry.file] = text;
        count++;
      }
    }
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(index));
  console.log(`journal-search.json: ${count} entries indexed (${(fs.statSync(OUT_FILE).size / 1024 / 1024).toFixed(2)} MB)`);
}

main();
