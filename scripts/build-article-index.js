#!/usr/bin/env node
/**
 * Article manifest builder.
 *
 * Reads every markdown source under article/ and writes json/article-index.json:
 * the single index the client-rendered article page, the feed, and the sitemaps
 * use to resolve a slug to a title, date, and source file. No HTML is written
 * to disk, so the repository holds one manifest instead of one page per article.
 *
 * Usage: node scripts/build-article-index.js
 */

const fs = require('fs');
const path = require('path');
const MarkdownUtils = require('../js/markdown.js');

const ROOT = path.join(__dirname, '..');
const SITE_URL = 'https://howdystranger.net';
const INDEX_FILE = path.join(ROOT, 'json/article-index.json');
const JOURNAL_FILE = path.join(ROOT, 'json/journal.json');
const JOURNAL_INITIAL_FILE = path.join(ROOT, 'json/journal-initial.json');
// Days included in journal-initial.json: the journal page renders these
// from the initial payload and loads the full archive lazily (filters,
// Load More, deep links), so first paint does not wait on the whole archive.
const JOURNAL_INITIAL_DAYS = 7;

// article/draft is intentionally excluded: drafts are not published.
const SOURCE_DIRS = ['article', 'article/posts', 'article/docs', 'article/archive/posts'];
const EXCLUDED_DIRS = ['article/draft'];

// All published entries are kept in the same index regardless of length.

const { parseMarkdown, normalizeContent, slugify } = MarkdownUtils;

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{23E9}-\u{23FA}\u{2049}\u{203C}\u{2B50}]/gu;

function stripEmoji(text) {
  return String(text || '').replace(EMOJI_RE, '').replace(/\s{2,}/g, ' ').trim();
}

/** Titles may arrive as HTML or with markdown emphasis; keep them plain. */
function cleanTitle(text) {
  return String(text || '')
    .replace(/<[^>]*>/g, '')
    .replace(/^\s*(\*\*|__)\s*(.*?)\s*\1\s*$/, '$2')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseFrontmatter(raw) {
  const meta = {};
  const match = String(raw || '').match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  if (!match) return { meta, body: String(raw || '').trim() };

  const lines = match[1].split('\n');
  let i = 0;
  while (i < lines.length) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) { i++; continue; }
    const key = kv[1].trim();
    let value = kv[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    // Handle YAML block sequence (key:\n  - item)
    if (value === '') {
      const items = [];
      let j = i + 1;
      while (j < lines.length && /^\s*-\s+/.test(lines[j])) {
        let item = lines[j].replace(/^\s*-\s+/, '').trim();
        if ((item.startsWith('"') && item.endsWith('"')) || (item.startsWith("'") && item.endsWith("'"))) {
          item = item.slice(1, -1);
        }
        items.push(item);
        j++;
      }
      if (items.length) {
        meta[key] = items;
        i = j;
        continue;
      }
    }
    meta[key] = value;
    i++;
  }

  return { meta, body: match[2].trim() };
}

function parseTags(raw) {
  if (Array.isArray(raw)) {
    return raw.map(v => String(v).trim().replace(/^["']|["']$/g, '').trim()).filter(Boolean);
  }
  const text = String(raw || '').trim();
  if (!text) return [];

  const values = text.startsWith('[') && text.endsWith(']')
    ? text.slice(1, -1).split(',')
    : text.split(',');

  return values
    .map(value => value.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
}

function parseDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;

  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));

  m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));

  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    let year = +m[3];
    if (year < 100) year += 2000;
    return new Date(Date.UTC(year, +m[1] - 1, +m[2]));
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isoDate(date) {
  if (!date) return null;
  return date.toISOString().slice(0, 10);
}

function isoDateTime(date) {
  if (!date) return null;
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function formatDate(date) {
  if (!date) return '';
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

function firstHeading(body, level) {
  const match = body.match(new RegExp('^#{' + level + '}\\s+(.+)$', 'm'));
  return match ? match[1].trim() : '';
}

/**
 * Short posts often lead with a bolded title instead of a heading, optionally
 * preceded by a Lucide icon.
 */
function leadingStrongTitle(body) {
  const match = body.match(/^\s*(?:<i\b[^>]*>\s*<\/i>\s*)?(?:<b>|\*\*)\s*([\s\S]*?)\s*(?:<\/b>|\*\*)/i);
  if (!match) return '';
  return match[1].replace(/<[^>]*>/g, '').trim();
}

function plainText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\{\{chart:[^}]*\}\}/gi, ' ')
    .replace(/<span\b(?=[^>]*\bclass=["'][^"']*\bjournal-chart\b)[^>]*>[\s\S]*?<\/span>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/!\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*|]+\s*/gm, ' ')
    .replace(/[*_`~]/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildSummary(meta, body) {
  if (meta.summary) {
    const summary = plainText(meta.summary);
    if (summary) return summary.length > 200 ? summary.slice(0, 197).trimEnd() + '…' : summary;
  }
  const paragraph = body.split(/\n\s*\n/).find(block => block.trim() && !block.trim().startsWith('#') && !block.trim().startsWith('<'));
  const summary = plainText(paragraph || '');
  if (!summary) return '';
  return summary.length > 200 ? summary.slice(0, 197).trimEnd() + '…' : summary;
}

function sourceUrlFromBody(body) {
  const m = String(body).match(/\[Source\]\(([^)]+)\)/);
  return m ? m[1] : null;
}

function collectSources() {
  const files = [];
  SOURCE_DIRS.forEach(dir => {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) return;
    fs.readdirSync(full)
      .filter(name => name.endsWith('.md'))
      .forEach(name => files.push(path.join(dir, name)));
  });

  return files.filter(file => !EXCLUDED_DIRS.some(dir => file.startsWith(dir + '/')));
}

function buildJournalLookup() {
  const lookup = new Map();
  if (!fs.existsSync(JOURNAL_FILE)) return lookup;

  const days = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8'));
  days.forEach(day => {
    (day.entries || []).forEach(entry => {
      if (!entry.file || lookup.has(entry.file)) return;
      lookup.set(entry.file, {
        title: entry.title || '',
        tags: Array.isArray(entry.tags) ? entry.tags : [],
        category: entry.category || '',
        date: day.date || '',
        time: entry.time || ''
      });
    });
  });

  return lookup;
}

function syncJournalTags() {
  if (!fs.existsSync(JOURNAL_FILE)) return { updated: 0, files: 0, tagsByFile: {} };

  const journal = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8'));
  const cache = new Map();
  const tagsByFile = {};
  let updated = 0;

  journal.forEach(day => {
    (day.entries || []).forEach(entry => {
      if (!entry.file) return;

      let tags;
      if (cache.has(entry.file)) {
        tags = cache.get(entry.file);
      } else {
        try {
          const raw = fs.readFileSync(path.join(ROOT, entry.file), 'utf8');
          tags = parseTags(parseFrontmatter(raw).meta.tags);
        } catch (error) {
          console.warn(`Could not read tags from ${entry.file}: ${error.message}`);
          tags = null;
        }
        cache.set(entry.file, tags);
        if (tags !== null) tagsByFile[entry.file] = tags;
      }

      if (tags === null) return;

      // Tags are canonical in markdown frontmatter; embed them in journal.json
      // so the client doesn't need a separate tags manifest request.
      const current = Array.isArray(entry.tags) ? entry.tags : [];
      const same = current.length === tags.length && current.every((v, i) => v === tags[i]);
      if (!same) {
        entry.tags = tags;
        updated++;
      }
    });
  });

  if (updated) {
    fs.writeFileSync(JOURNAL_FILE, JSON.stringify(journal, null, 2) + '\n', 'utf8');
  }

  const legacyTagFile = path.join(ROOT, 'json/journal-tags.json');
  if (fs.existsSync(legacyTagFile)) {
    fs.unlinkSync(legacyTagFile);
  }

  return { updated, files: cache.size, tagsByFile };
}

/** Extract a one-line preview (frontmatter summary or first paragraph) from each
 *  journal entry's markdown and embed it as `entry.preview` in journal.json so
 *  the feed can show a preview without fetching markdown at runtime. */
function syncJournalPreviews() {
  if (!fs.existsSync(JOURNAL_FILE)) return { updated: 0, files: 0 };

  const journal = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8'));
  const cache = new Map();
  let updated = 0;

  journal.forEach(day => {
    (day.entries || []).forEach(entry => {
      if (!entry.file) return;

      let raw;
      if (cache.has(entry.file)) {
        raw = cache.get(entry.file);
      } else {
        try {
          raw = fs.readFileSync(path.join(ROOT, entry.file), 'utf8');
        } catch (error) {
          console.warn(`Could not read ${entry.file}: ${error.message}`);
          return;
        }
        cache.set(entry.file, raw);
      }

      try {
        const { meta, body } = parseFrontmatter(raw);
        // A frontmatter summary is canonical and overrides a stale embedded
        // preview; otherwise keep an existing preview or fall back to the body.
        const preview = buildSummary(meta, body);
        if (preview && (meta.summary ? entry.preview !== preview : !entry.preview)) {
          entry.preview = preview;
          updated++;
        }
        if (entry.preview === 'Source' && !entry.link) {
          const url = sourceUrlFromBody(body);
          if (url) {
            entry.link = url;
            updated++;
          }
        }
      } catch (error) {
        console.warn(`Could not build preview/source for ${entry.file}: ${error.message}`);
      }
    });
  });

  if (updated) {
    fs.writeFileSync(JOURNAL_FILE, JSON.stringify(journal, null, 2) + '\n', 'utf8');
  }

  return { updated, files: cache.size };
}

/** Write json/journal-initial.json: the first JOURNAL_INITIAL_DAYS days of
 *  the (tag/preview-synced) journal plus archive totals, so the journal
 *  page can paint the newest entries from a ~13KB payload instead of
 *  downloading and parsing the full archive on the critical path. */
function writeJournalInitial() {
  if (!fs.existsSync(JOURNAL_FILE)) return { days: 0, entries: 0 };

  const journal = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8'));
  const days = journal.slice(0, JOURNAL_INITIAL_DAYS);
  const totalEntries = journal.reduce((sum, day) => sum + ((day.entries || []).length), 0);
  const payload = { days, totalEntries, totalDays: journal.length };
  fs.writeFileSync(JOURNAL_INITIAL_FILE, JSON.stringify(payload) + '\n', 'utf8');

  return {
    days: days.length,
    entries: days.reduce((sum, day) => sum + ((day.entries || []).length), 0),
  };
}

function buildRecord(relativePath, journalEntry) {
  const absolute = path.join(ROOT, relativePath);
  const raw = fs.readFileSync(absolute, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const slug = path.basename(relativePath, '.md');

  const journalTitle = journalEntry ? cleanTitle(stripEmoji(journalEntry.title)) : '';
  const frontmatterTitle = meta.title ? cleanTitle(stripEmoji(meta.title)) : '';
  const bodyTitle = cleanTitle(stripEmoji(firstHeading(body, 1)))
    || cleanTitle(stripEmoji(firstHeading(body, 2)))
    || cleanTitle(stripEmoji(firstHeading(body, 3)))
    || cleanTitle(stripEmoji(leadingStrongTitle(body)));

  const title = frontmatterTitle || journalTitle || bodyTitle || slug.replace(/[-_]+/g, ' ');

  // Matches the slug the journal feed assigns to the same entry, so links that
  // fall back to /#<slug> land on the right card.
  const journalSlug = journalEntry && journalEntry.title ? slugify(journalEntry.title) : slugify(title);

  const dates = [meta.date, journalEntry ? journalEntry.date : '', ''].map(parseDate).filter(Boolean);
  const date = dates.length ? dates[0] : parseDate(fs.statSync(absolute).mtime.toISOString());

  const category = meta.category || (journalEntry && journalEntry.category) || 'journal';
  const summary = buildSummary(meta, body);
  const url = '/article.html?slug=' + encodeURIComponent(slug);

  const html = normalizeContent(parseMarkdown(raw));
  const wordCount = plainText(body).split(/\s+/).filter(Boolean).length;

  return {
    slug,
    url,
    source: relativePath,
    title,
    journalSlug,
    date: isoDate(date),
    dateTime: isoDateTime(date),
    category,
    summary,
    tags: meta.tags !== undefined
      ? parseTags(meta.tags)
      : (journalEntry ? journalEntry.tags : []),
    wordCount,
    readingMinutes: Math.max(1, Math.round(wordCount / 220)),
    html
  };
}

function main() {
  const synced = syncJournalTags();
  if (synced.updated) {
    console.log(`Embedded tags into ${synced.updated} journal entries.`);
  }
  const previewed = syncJournalPreviews();
  if (previewed.updated) {
    console.log(`Embedded previews into ${previewed.updated} journal entries.`);
  }
  const initial = writeJournalInitial();
  console.log(`Wrote journal-initial.json (${initial.days} days, ${initial.entries} entries)`);

  const journalLookup = buildJournalLookup();
  const sources = collectSources();

  const records = [];
  const slugs = new Map();

  sources.forEach(relativePath => {
    const record = buildRecord(relativePath, journalLookup.get(relativePath));

    if (slugs.has(record.slug)) {
      console.warn(`Duplicate slug "${record.slug}": ${slugs.get(record.slug)} and ${relativePath}`);
      return;
    }
    slugs.set(record.slug, relativePath);

    records.push(record);
  });

  records.sort((a, b) => (a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0));

  const index = records.map(record => ({
    id: record.slug,
    url: record.url,
    source: record.source,
    title: record.title,
    date: record.date,
    dateTime: record.dateTime,
    category: record.category,
    tags: record.tags,
    wordCount: record.wordCount,
    readingMinutes: record.readingMinutes,
    journalSlug: record.journalSlug
  }));

  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + '\n', 'utf8');

  console.log(`Indexed ${records.length} articles in ${path.relative(ROOT, INDEX_FILE)}`);
  console.log(`Embedded tags for ${Object.keys(synced.tagsByFile || {}).length} journal sources in ${path.relative(ROOT, JOURNAL_FILE)}`);
}

module.exports = {
  SITE_URL,
  INDEX_FILE,
  JOURNAL_FILE,
  JOURNAL_INITIAL_FILE,
  JOURNAL_INITIAL_DAYS,
  writeJournalInitial,
  buildJournalLookup,
  collectSources,
  buildRecord,
  parseFrontmatter,
  parseTags,
  plainText,
  syncJournalTags
};

if (require.main === module) main();
