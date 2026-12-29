#!/usr/bin/env node
/**
 * Distribution pack generator.
 *
 * Builds ready-to-post copy for an article: an X post (weighted to 280
 * chars, URL counted as 23), a Bluesky/LinkedIn variant, a paste-ready
 * Substack draft (Substack has no posting API), UTM-tagged share/canonical
 * links, and Numbers deep links for any {{chart:…}} embeds in the source.
 *
 * Usage:
 *   node scripts/marketing-pack.js [--slug <slug>] [--count N]
 *                                  [--out marketing] [--stdout]
 * Defaults to the latest article. Writes marketing/<slug>.md per article
 * plus marketing/latest.md for the newest. Output dir is gitignored.
 */

const fs = require('fs');
const path = require('path');
const pages = require('./build-article-pages.js');

const SITE_URL = pages.SITE_URL;
const ROOT = path.join(__dirname, '..');
const SUBSTACK_SUBSCRIBE = 'https://benpalmershow.substack.com/subscribe';

function cpLength(text) {
  return [...String(text || '')].length;
}

function cpSlice(text, max) {
  const chars = [...String(text || '')];
  return chars.length > max ? chars.slice(0, max).join('') : String(text || '');
}

/** X counts every URL as 23 characters regardless of length. */
function weightedLength(text) {
  return cpLength(String(text || '').replace(/https?:\/\/\S+/g, 'x'.repeat(23)));
}

function utm(base, source, medium, content) {
  const sep = base.includes('?') ? '&' : '?';
  return base + sep
    + 'utm_source=' + encodeURIComponent(source)
    + '&utm_medium=' + encodeURIComponent(medium)
    + '&utm_campaign=article-share'
    + '&utm_content=' + encodeURIComponent(content);
}

function hashtags(tags) {
  const out = [];
  for (const tag of tags || []) {
    const cleaned = String(tag).replace(/[^A-Za-z0-9]/g, '');
    if (!cleaned || /^[0-9]/.test(cleaned)) continue;
    out.push('#' + cleaned.toLowerCase());
    if (out.length >= 2) break;
  }
  return out.join(' ');
}

function buildXPost(record, shareLink) {
  const title = String(record.title || record.slug).replace(/\s+/g, ' ').trim();
  let summary = String(record.summary || '').replace(/\s+/g, ' ').trim();
  const tags = hashtags(record.tags);
  const suffix = tags ? '\n\n' + tags : '';

  // Budget: fixed text (title, separators, hashtags, URL-as-23) vs summary.
  let budget = 280 - (cpLength(title) + 4 + cpLength(tags) + 23);
  if (budget < 20 && tags) {
    budget = 280 - (cpLength(title) + 4 + 23);
  }
  if (budget < 10) {
    const shortTitle = cpSlice(title, 280 - 23 - 4 - 1).trimEnd() + '…';
    return shortTitle + '\n\n' + shareLink;
  }
  if (cpLength(summary) > budget) {
    summary = cpSlice(summary, budget - 1).trimEnd() + '…';
  }
  const tagBlock = budget >= 20 ? suffix : '';
  return title + '\n\n' + summary + tagBlock + '\n\n' + shareLink;
}

function chartIndicators(record) {
  let raw = '';
  try {
    raw = fs.readFileSync(path.join(ROOT, record.source), 'utf8');
  } catch {
    return [];
  }
  const names = [];
  const pattern = /\{\{(?:chart|badge):([^}|]+)\}\}/gi;
  let match;
  while ((match = pattern.exec(raw))) {
    const name = match[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function packFor(record) {
  const share = pages.shareUrl(record.slug);
  const canonical = SITE_URL + record.url;
  const xLink = utm(share, 'x', 'social', record.slug);
  const substackLink = utm(canonical, 'substack', 'newsletter', record.slug);
  const subscribeLink = SUBSTACK_SUBSCRIBE
    + '?utm_source=howdystranger&utm_medium=newsletter&utm_campaign=article-share&utm_content='
    + encodeURIComponent(record.slug);
  const xText = buildXPost(record, xLink);
  const summary = String(record.summary || record.title || '').trim();
  const charts = chartIndicators(record);

  const chartSection = charts.length
    ? '\n## Numbers deep links\n\n'
      + charts.map(name => '- ' + name + ': ' + SITE_URL + '/financials.html?indicator=' + encodeURIComponent(name)).join('\n')
      + '\n'
    : '';

  const checklist = [
    '- [ ] Post to X (manually, or run the Marketing workflow with "Post to X" after deploy)',
    '- [ ] Paste the Substack draft if this is a major piece'
  ];
  if (charts.length) {
    checklist.push('- [ ] Attach a Numbers chart screenshot for the deep links above');
  }

  return `# Marketing pack — ${record.title}

- Published: ${record.date || '—'} · ${record.category || '—'} · ${record.readingMinutes || '—'} min read
- Canonical: ${canonical}
- Share URL: ${share}
- Tags: ${(record.tags || []).join(', ') || '—'}

## X post

<!-- x-post-start -->
${xText}
<!-- x-post-end -->
(${weightedLength(xText)} / 280 weighted chars)

## Bluesky / LinkedIn

${xText}

## Substack draft

Subject: ${record.title}
Preview: ${summary}

${summary}

Read the full entry: ${substackLink}

—
Get the weekly briefing by email: ${subscribeLink}
${chartSection}
## Checklist

${checklist.join('\n')}
`;
}

/**
 * Slugs in journal publication order (newest day first). Articles without a
 * frontmatter/journal date get their file mtime as date in buildRecord,
 * which makes date-sorted "latest" nondeterministic in fresh checkouts
 * (CI stamps every file "now"). Journal order does not have that problem.
 */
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

function selectRecords(records, args) {
  if (args.slug) {
    const record = records.find(entry => entry.slug === args.slug);
    if (!record) return null;
    return [record];
  }
  const bySlug = new Map(records.map(record => [record.slug, record]));
  const journalSlugs = journalSlugOrder();
  const journalSet = new Set(journalSlugs);
  const ordered = journalSlugs
    .map(slug => bySlug.get(slug))
    .filter(Boolean)
    .concat(records.filter(record => !journalSet.has(record.slug)));
  return ordered.slice(0, args.count);
}

function parseArgs(argv) {
  const args = { slug: '', count: 1, out: 'marketing', stdout: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--slug') args.slug = argv[++i] || '';
    else if (arg === '--count') args.count = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (arg === '--out') args.out = argv[++i] || 'marketing';
    else if (arg === '--stdout') args.stdout = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/marketing-pack.js [--slug <slug>] [--count N] [--out marketing] [--stdout]');
    return;
  }

  const records = pages.buildRecords();
  const selected = selectRecords(records, args);
  if (!selected) {
    console.error(`No article with slug "${args.slug}".`);
    process.exit(1);
  }

  const outDir = path.join(ROOT, args.out);
  fs.mkdirSync(outDir, { recursive: true });

  selected.forEach((record, index) => {
    const pack = packFor(record);
    fs.writeFileSync(path.join(outDir, record.slug + '.md'), pack, 'utf8');
    if (index === 0) {
      fs.writeFileSync(path.join(outDir, 'latest.md'), pack, 'utf8');
    }
    if (args.stdout) {
      process.stdout.write(pack + '\n');
    }
  });

  console.log(`Marketing pack written for ${selected.map(record => record.slug).join(', ')} in ${args.out}/`);
}

module.exports = { packFor, buildXPost, weightedLength, utm, hashtags, chartIndicators, journalSlugOrder, selectRecords };

if (require.main === module) main();
