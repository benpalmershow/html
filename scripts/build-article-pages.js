#!/usr/bin/env node
/**
 * Static per-article share pages (a/<slug>.html).
 *
 * article.html is a single JavaScript-rendered shell, so social scrapers and
 * link-preview crawlers (which do not run JS) only ever saw the generic
 * site-wide title/description. This writes one lightweight, server-rendered
 * page per article carrying the correct Open Graph/Twitter tags and JSON-LD,
 * canonicalizing to the real article page (article.html?slug=<slug>) and
 * redirecting human visitors straight there. Share/copy-link affordances and
 * the marketing pack point at these URLs; in-site navigation keeps using the
 * canonical article URLs.
 *
 * Generated outputs (a/) are gitignored: `npm run generate:content` rebuilds
 * them locally and the Vercel buildCommand rebuilds them on every deploy via
 * the same command. Stale files for removed articles are deleted.
 *
 * Usage: node scripts/build-article-pages.js
 */

const fs = require('fs');
const path = require('path');
const exporter = require('./build-article-index.js');

const SITE_URL = exporter.SITE_URL;
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'a');
const SAFE_SLUG = /^[A-Za-z0-9._-]+$/;
const IMAGE_URL = SITE_URL + '/images/logo-1200x630.webp?v=1';
const LOGO_URL = SITE_URL + '/images/logo-120x120.webp';

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncate(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value;
}

function shareUrl(slug) {
  return SITE_URL + '/a/' + encodeURIComponent(slug);
}

function buildRecords() {
  const journalLookup = exporter.buildJournalLookup();
  return exporter.collectSources()
    .map(relativePath => exporter.buildRecord(relativePath, journalLookup.get(relativePath)))
    .filter((record, index, all) => all.findIndex(other => other.slug === record.slug) === index)
    .sort((a, b) => (a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0));
}

function buildPage(record) {
  const title = record.title || record.slug;
  const description = truncate(record.summary || title, 200);
  const canonical = SITE_URL + record.url;
  const published = record.dateTime || '';
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: title,
    description: description,
    url: canonical,
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    datePublished: published,
    dateModified: published,
    articleSection: record.category || '',
    keywords: (record.tags || []).join(', '),
    author: { '@type': 'Organization', name: 'Howdy, Stranger' },
    publisher: {
      '@type': 'Organization',
      name: 'Howdy, Stranger',
      logo: { '@type': 'ImageObject', url: LOGO_URL }
    },
    image: IMAGE_URL
  }).replace(/</g, '\\u003c');

  const metaLine = [record.date, record.category, record.readingMinutes ? record.readingMinutes + ' min read' : '']
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');
  const subscribeUrl = 'https://benpalmershow.substack.com/subscribe?utm_source=howdystranger&utm_medium=site&utm_campaign=subscribe-cta&utm_content=share-page';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <meta name="robots" content="index, follow">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${escapeHtml(title)} - Howdy, Stranger</title>
  <meta http-equiv="refresh" content="0; url=${escapeHtml(canonical)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:site_name" content="Howdy, Stranger">
  <meta property="og:image" content="${IMAGE_URL}">
  <meta property="og:image:alt" content="${escapeHtml(title)}">
  <meta property="article:published_time" content="${escapeHtml(published)}">
  <meta property="article:section" content="${escapeHtml(record.category || '')}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@DocRiter">
  <meta name="twitter:creator" content="@DocRiter">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${IMAGE_URL}">
  <link rel="icon" type="image/x-icon" href="/favicon.ico">
  <link rel="icon" type="image/webp" sizes="32x32" href="/images/favicon-32x32.webp">
  <link rel="apple-touch-icon" sizes="180x180" href="/images/apple-touch-icon.webp">
  <script type="application/ld+json">${jsonLd}</script>
  <style>body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#fafaf7;color:#171917}main{max-width:40rem;margin:10vh auto;padding:0 1.25rem}.brand{font-size:.85rem;letter-spacing:.08em;text-transform:uppercase;color:#525753}h1{line-height:1.25}.summary{color:#3d423d;line-height:1.6}.meta{color:#525753;font-size:.9rem}a{color:#95540d}.btn{display:inline-block;margin-top:1rem;padding:.6rem 1.2rem;border-radius:8px;background:#95540d;color:#fff;text-decoration:none;font-weight:600}</style>
</head>
<body>
  <main>
    <p class="brand">Howdy, Stranger</p>
    <h1>${escapeHtml(title)}</h1>
    <p class="meta">${metaLine}</p>
    <p class="summary">${escapeHtml(description)}</p>
    <p><a class="btn" href="${escapeHtml(canonical)}">Read the full article</a></p>
    <p>Redirecting&hellip; · <a href="/">Journal</a> · <a href="/financials.html">Numbers</a> · <a href="/news-feed.xml">RSS</a> · <a href="${subscribeUrl}">Subscribe by email</a></p>
  </main>
</body>
</html>
`;
}

function main() {
  const records = buildRecords();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const expected = new Set();
  let written = 0;
  let skipped = 0;

  records.forEach(record => {
    if (!SAFE_SLUG.test(record.slug)) {
      console.warn(`Skipping share page for unsafe slug: ${record.slug}`);
      skipped++;
      return;
    }
    const fileName = record.slug + '.html';
    expected.add(fileName);
    fs.writeFileSync(path.join(OUT_DIR, fileName), buildPage(record), 'utf8');
    written++;
  });

  let removed = 0;
  fs.readdirSync(OUT_DIR)
    .filter(name => name.endsWith('.html') && !expected.has(name))
    .forEach(name => {
      fs.unlinkSync(path.join(OUT_DIR, name));
      removed++;
    });

  console.log(`Share pages generated: ${written} in a/ (${skipped} skipped, ${removed} stale removed)`);
}

module.exports = { buildPage, buildRecords, shareUrl, OUT_DIR, SITE_URL };

if (require.main === module) main();
