#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const failures = [];
const warnings = [];

const JOURNAL_DATE_RE = /^\d{2}\/\d{2}\/\d{2}$/;
const JOURNAL_TIME_RE = /^\d{1,2}:\d{2}(?:\s*[AP]M)?$/;
const JOURNAL_CATEGORIES = ['economy', 'policy', 'trade', 'society', 'dispatches'];

function parseJournalDate(value) {
  const match = JOURNAL_DATE_RE.exec(String(value || ''));
  if (!match) return null;
  const year = 2000 + Number(match[3]);
  return Date.UTC(year, Number(match[1]) - 1, Number(match[2]));
}

const VIDEO_ID_RE = /(?:youtube\.com\/(?:embed|watch\?v=|shorts)\/|youtu\.be\/|music\.youtube\.com\/watch\?v=)([A-Za-z0-9_-]+)/g;

function extractVideoIds(text) {
  if (!text) return [];
  VIDEO_ID_RE.lastIndex = 0;
  const ids = new Set();
  let match;
  while ((match = VIDEO_ID_RE.exec(text)) !== null) {
    ids.add(match[1]);
  }
  return [...ids];
}

function validateVideoIds(label, text, seenIds, seenLocations) {
  const ids = extractVideoIds(text);
  ids.forEach(id => {
    if (seenIds.has(id)) {
      warn(`json/journal.json duplicate video ${id} (also at ${seenLocations.get(id)}); ${label}`);
    } else {
      seenIds.add(id);
      seenLocations.set(id, label);
    }
  });
}

function parseTagList(value) {
  const text = String(value || '').trim();
  if (!text) return [];
  const values = text.startsWith('[') && text.endsWith(']')
    ? text.slice(1, -1).split(',')
    : text.split(',');
  return values
    .map(item => item.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
}

function frontmatterTags(relativePath) {
  try {
    const raw = read(path.join(ROOT, relativePath));
    const match = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n/);
    if (!match) return [];
    const line = match[1].match(/^tags\s*:\s*(.*)$/m);
    return line ? parseTagList(line[1]) : [];
  } catch (error) {
    return null;
  }
}

function rel(filePath) {
  return path.relative(ROOT, filePath);
}

function fail(message) {
  failures.push(message);
}

function warn(message) {
  warnings.push(message);
}

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function exists(relativePath) {
  return fs.existsSync(path.join(ROOT, relativePath));
}

function listFiles(dir, predicate = () => true) {
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) return [];

  const results = [];
  const stack = [base];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', '.git', '.venv', '__pycache__', 'lighthouse-report'].includes(entry.name)) stack.push(fullPath);
      } else if (predicate(fullPath)) {
        results.push(fullPath);
      }
    }
  }
  return results.sort();
}

function validateJson() {
  const jsonFiles = listFiles('.', filePath => {
    const relative = rel(filePath);
    return relative.endsWith('.json') || relative.endsWith('.webmanifest');
  });

  jsonFiles.forEach(filePath => {
    try {
      JSON.parse(read(filePath));
    } catch (error) {
      fail(`${rel(filePath)} is invalid JSON: ${error.message}`);
    }
  });
}

function validateContentIndexes() {
  const journalPath = path.join(ROOT, 'json/journal.json');

  if (fs.existsSync(journalPath)) {
    const journal = JSON.parse(read(journalPath));
    if (!Array.isArray(journal)) {
      fail('json/journal.json must be an array');
    } else {
      const seenDates = new Set();
      const titleDates = new Map();
      let previousDate = null;
      const seenVideoIds = new Set();
      const seenVideoLocations = new Map();

      const tagPath = path.join(ROOT, 'json/journal-tags.json');
      if (fs.existsSync(tagPath)) {
        fail('json/journal-tags.json should not exist; tags are embedded in json/journal.json (run: npm run generate:content)');
      }

      journal.forEach((day, dayIndex) => {
        const label = day.date || `day ${dayIndex}`;
        if (!day.date) {
          fail(`json/journal.json day ${dayIndex} is missing date`);
        } else {
          if (!JOURNAL_DATE_RE.test(day.date)) {
            fail(`json/journal.json ${day.date} must use MM/DD/YY format`);
          }
          if (seenDates.has(day.date)) {
            fail(`json/journal.json has duplicate date block: ${day.date}`);
          }
          seenDates.add(day.date);

          const current = parseJournalDate(day.date);
          if (current !== null && previousDate !== null && current > previousDate) {
            fail(`json/journal.json date blocks are not newest-first: ${day.date}`);
          }
          if (current !== null) previousDate = current;
        }

        if (!Array.isArray(day.entries)) {
          fail(`json/journal.json ${label} is missing entries array`);
          return;
        }

        const dayTitles = new Set();
        day.entries.forEach((entry, entryIndex) => {
          const entryLabel = `${label} entry ${entryIndex}`;
          if (!entry.title) {
            fail(`json/journal.json ${entryLabel} is missing title`);
          } else {
            if (dayTitles.has(entry.title)) {
              warn(`json/journal.json ${label} repeats title: ${entry.title}`);
            }
            dayTitles.add(entry.title);

            const firstDate = titleDates.get(entry.title);
            if (firstDate) {
              warn(`json/journal.json repeats title "${entry.title}" (${firstDate}, ${day.date})`);
            } else {
              titleDates.set(entry.title, day.date);
            }
          }

          if (entry.file && !exists(entry.file)) {
            fail(`json/journal.json references missing file: ${entry.file}`);
          }
          if (!entry.file && !entry.content && !entry.link) {
            warn(`json/journal.json ${entryLabel} has no file, content, or link`);
          }
          if (entry.category && !JOURNAL_CATEGORIES.includes(entry.category)) {
            fail(`json/journal.json ${entryLabel} has non-canonical category "${entry.category}"`);
          }
          if (entry.time && !JOURNAL_TIME_RE.test(entry.time)) {
            fail(`json/journal.json ${entryLabel} has invalid time "${entry.time}"`);
          }
          if (entry.file) {
            if (!Array.isArray(entry.tags)) {
              fail(`json/journal.json ${entryLabel} is missing tags; run npm run generate:content`);
            }
            const mdTags = frontmatterTags(entry.file);
            if (mdTags !== null && Array.isArray(entry.tags) && mdTags.join('|') !== entry.tags.join('|')) {
              fail(`json/journal.json ${entryLabel} tags do not match ${entry.file}; run npm run generate:content`);
            }
          } else if (entry.tags !== undefined) {
            if (!Array.isArray(entry.tags) || entry.tags.some(tag => typeof tag !== 'string')) {
              fail(`json/journal.json ${entryLabel} tags must be an array of strings`);
            } else if (entry.tags.length > 5) {
              warn(`json/journal.json ${entryLabel} has ${entry.tags.length} tags (max 5)`);
            }
          }
          validateVideoIds(entryLabel, entry.content, seenVideoIds, seenVideoLocations);
          if (entry.link) {
            validateVideoIds(entryLabel, entry.link, seenVideoIds, seenVideoLocations);
          }
        });
      });

      // journal-initial.json is the journal page's first-paint payload: it
      // must be a prefix of journal.json (run: npm run generate:content).
      const initialPath = path.join(ROOT, 'json/journal-initial.json');
      if (!fs.existsSync(initialPath)) {
        fail('json/journal-initial.json is missing; run: npm run generate:content');
      } else {
        try {
          const initial = JSON.parse(read(initialPath));
          const initialDays = Array.isArray(initial) ? initial : initial.days;
          if (!Array.isArray(initialDays) || initialDays.length === 0) {
            fail('json/journal-initial.json must contain a non-empty days array');
          } else {
            if (JSON.stringify(initialDays) !== JSON.stringify(journal.slice(0, initialDays.length))) {
              fail('json/journal-initial.json days do not match the first days of json/journal.json; run: npm run generate:content');
            }
            const totalEntries = journal.reduce((sum, day) => sum + ((day.entries || []).length), 0);
            if (!Array.isArray(initial) && initial.totalEntries !== totalEntries) {
              fail('json/journal-initial.json totalEntries does not match json/journal.json; run: npm run generate:content');
            }
          }
        } catch (error) {
          fail(`json/journal-initial.json is invalid JSON: ${error.message}`);
        }
      }
    }
  }

}

// Shape checks for data files written by fetchers. JSON validity is
// covered by validateJson(); these catch top-level shape drift (renamed
// keys, wrong types) that would otherwise ship silently to rendering.
function validateDataFileShapes() {
  const readJson = (relativePath) => {
    const filePath = path.join(ROOT, relativePath);
    if (!fs.existsSync(filePath)) {
      fail(`${relativePath} is missing`);
      return null;
    }
    try {
      return JSON.parse(read(filePath));
    } catch {
      return null; // invalid JSON already reported by validateJson
    }
  };

  const earnings = readJson('json/earnings.json');
  if (earnings && !Array.isArray(earnings.earnings)) {
    fail('json/earnings.json: expected top-level "earnings" array');
  }

  const fec = readJson('json/fec-data.json');
  if (fec && !Array.isArray(fec.races)) {
    fail('json/fec-data.json: expected top-level "races" array');
  }

  const worldCup = readJson('json/world-cup.json');
  if (worldCup && !Array.isArray(worldCup.matches)) {
    fail('json/world-cup.json: expected top-level "matches" array');
  }

  const holdings13f = readJson('json/13f-holdings.json');
  if (holdings13f) {
    if (!Array.isArray(holdings13f.firms)) fail('json/13f-holdings.json: expected top-level "firms" array');
    if (!Array.isArray(holdings13f.holdings)) fail('json/13f-holdings.json: expected top-level "holdings" array');
  }

  const searchIndex = readJson('json/journal-search.json');
  if (searchIndex) {
    if (typeof searchIndex !== 'object' || Array.isArray(searchIndex)) {
      fail('json/journal-search.json: expected top-level object keyed by entry file');
    } else if (!Object.values(searchIndex).every(value => typeof value === 'string')) {
      fail('json/journal-search.json: all values must be strings');
    }
  }

  const media = readJson('json/media.json');
  if (media && !Array.isArray(media)) {
    fail('json/media.json: expected top-level array');
  }

  ['json/financials-data.json', 'json/financials-prediction-markets.json'].forEach((relativePath) => {
    const data = readJson(relativePath);
    if (!data) return;
    if (typeof data !== 'object' || Array.isArray(data)) {
      fail(`${relativePath}: expected top-level object`);
      return;
    }
    if (!Array.isArray(data.indices)) {
      fail(`${relativePath}: expected top-level "indices" array`);
      return;
    }

    const seenNames = new Set();
    data.indices.forEach((indicator, index) => {
      const label = `${relativePath} indices[${index}]`;
      if (!indicator || typeof indicator !== 'object' || Array.isArray(indicator)) {
        fail(`${label}: expected object`);
        return;
      }
      if (!indicator.name || typeof indicator.name !== 'string') {
        fail(`${label}: missing string "name"`);
        return;
      }
      if (!indicator.category || typeof indicator.category !== 'string') {
        warn(`${label} (${indicator.name}): missing string "category"`);
      }
      const normalizedName = indicator.name.trim().toLowerCase();
      if (seenNames.has(normalizedName)) {
        fail(`${relativePath}: duplicate indicator name "${indicator.name}"`);
      }
      seenNames.add(normalizedName);
    });
  });
}

function validateArticleIndex() {
  const indexPath = path.join(ROOT, 'json/article-index.json');
  if (!fs.existsSync(indexPath)) {
    fail('json/article-index.json is missing (run: npm run generate:content)');
    return;
  }

  const index = JSON.parse(read(indexPath));
  const ids = new Set();

  index.forEach((entry, index_) => {
    if (!entry.id) {
      fail(`json/article-index.json entry ${index_} is missing id`);
      return;
    }
    if (ids.has(entry.id)) fail(`json/article-index.json has a duplicate id: ${entry.id}`);
    ids.add(entry.id);
    if (entry.source && !exists(entry.source)) {
      fail(`json/article-index.json entry ${entry.id} references missing file: ${entry.source}`);
    }
    if (entry.url !== `/article.html?slug=${encodeURIComponent(entry.id)}`) {
      fail(`json/article-index.json entry ${entry.id} has an unexpected url: ${entry.url}`);
    }
  });

  // Every article URL in the feed and sitemaps must exist in the index, or the
  // published link lands on a page that renders "Article not found".
  ['news-feed.xml', 'news-sitemap.xml', 'sitemap.xml'].forEach(fileName => {
    const filePath = path.join(ROOT, fileName);
    if (!fs.existsSync(filePath)) return;
    const text = read(filePath);
    const pattern = /article\.html\?slug=([^<&"']+)/g;
    let match;
    while ((match = pattern.exec(text))) {
      const slug = decodeURIComponent(match[1]);
      if (!ids.has(slug)) fail(`${fileName} links to an article missing from the index: ${slug}`);
    }
  });
}

function validateMediaCatalog() {
  const mediaPath = path.join(ROOT, 'json/media.json');
  if (!fs.existsSync(mediaPath)) return;
  const media = JSON.parse(read(mediaPath));
  if (!Array.isArray(media)) return;
  const seenVideoIds = new Set();
  const seenVideoLocations = new Map();
  media.forEach((entry, index) => {
    const label = `json/media.json entry ${index} (${entry.title || 'untitled'})`;
    const text = JSON.stringify(entry);
    const ids = extractVideoIds(text);
    ids.forEach(id => {
      if (seenVideoIds.has(id)) {
        warn(`json/media.json duplicate video ${id} (also at ${seenVideoLocations.get(id)}); ${label}`);
      } else {
        seenVideoIds.add(id);
        seenVideoLocations.set(id, label);
      }
    });
  });
}

function validateChartEmbeds() {
  // The journal chart renderer (js/chart-renderer.js) resolves {{chart:Name}}
  // and {{badge:Name}} against financials-data.json plus
  // financials-prediction-markets.json. An unknown name renders
  // "Chart unavailable", so fail validation instead of shipping it.
  const indicatorNames = new Set();
  ['json/financials-data.json', 'json/financials-prediction-markets.json'].forEach(file => {
    const filePath = path.join(ROOT, file);
    if (!fs.existsSync(filePath)) return;
    try {
      const data = JSON.parse(read(filePath));
      (data.indices || []).forEach(indicator => {
        if (indicator.name) indicatorNames.add(indicator.name.trim().toLowerCase());
      });
    } catch (error) {
      fail(`${file} is invalid JSON: ${error.message}`);
    }
  });
  if (!indicatorNames.size) return;

  const embedPattern = /\{\{(chart|badge):([^}]+)\}\}/g;
  const reported = new Set();
  listFiles('article', filePath => filePath.endsWith('.md')).forEach(filePath => {
    const relative = rel(filePath);
    if (relative.startsWith(`article${path.sep}draft${path.sep}`)) return;
    const text = read(filePath);
    embedPattern.lastIndex = 0;
    let match;
    while ((match = embedPattern.exec(text)) !== null) {
      const kind = match[1];
      const name = match[2].split('|')[0].trim();
      if (!name || indicatorNames.has(name.toLowerCase())) continue;
      const key = `${relative}|${kind}|${name.toLowerCase()}`;
      if (reported.has(key)) continue;
      reported.add(key);
      fail(`${relative} ${kind} embed references unknown indicator "${name}" (renders "Chart unavailable")`);
    }
  });
}

function validateLocalReferences() {
  const sourceFiles = listFiles('.', filePath => /\.(html|css|webmanifest)$/.test(filePath));
  const attrPattern = /\b(?:href|src)=["']([^"']+)["']/g;
  const cssUrlPattern = /url\(["']?([^"')]+)["']?\)/g;

  sourceFiles.forEach(filePath => {
    const relativeFile = rel(filePath);
    // Skip validation for files inside the .kilo directory (generated artifacts)
    if (relativeFile.startsWith('.kilo' + path.sep)) {
      return;
    }
    const text = read(filePath);
    const references = [];
    let match;

    while ((match = attrPattern.exec(text))) references.push(match[1]);
    while ((match = cssUrlPattern.exec(text))) references.push(match[1]);

    references.forEach(reference => {
      if (
        reference.startsWith('http') ||
        reference.startsWith('data:') ||
        reference.startsWith('mailto:') ||
        reference.startsWith('#') ||
        reference.startsWith('/_vercel/')
      ) {
        return;
      }

      const cleaned = reference.split(/[?#]/)[0];
      if (!cleaned || cleaned.includes(':')) return;

      const baseDir = relativeFile.startsWith(`components${path.sep}`) ? ROOT : path.dirname(filePath);
      const target = cleaned.startsWith('/')
        ? path.join(ROOT, cleaned)
        : path.resolve(baseDir, cleaned);

      if (!fs.existsSync(target)) {
        fail(`${relativeFile} references missing local file: ${reference}`);
      }
    });
  });
}

function validateSitemaps() {
  if (!exists('sitemap.xml')) fail('sitemap.xml is missing');
  if (!exists('news-sitemap.xml')) fail('news-sitemap.xml is missing but robots.txt advertises it');
  if (!exists('news-feed.xml')) fail('news-feed.xml is missing');
}

function validatePageShells() {
  const requiredScripts = [
    { pattern: /\/js\/register-sw\.js(?:\?[^"']*)?/, label: 'register-sw.js' },
  ];
  const requiredSnippets = [
    { pattern: /class="skip-to-content"/, label: 'skip-to-content link' },
    { pattern: /id="main-content"/, label: 'main-content landmark' },
  ];

  ['index.html', 'financials.html', 'media.html', 'article.html', 'one-pager.html'].forEach((relativePath) => {
    const filePath = path.join(ROOT, relativePath);
    if (!fs.existsSync(filePath)) return;
    const text = read(filePath);
    requiredScripts.forEach(({ pattern, label }) => {
      if (!pattern.test(text)) fail(`${relativePath} is missing required script: ${label}`);
    });
    requiredSnippets.forEach(({ pattern, label }) => {
      if (!pattern.test(text)) fail(`${relativePath} is missing required shell element: ${label}`);
    });

    if (text.includes('id="darkModeToggle"') && !/\/js\/dark-mode-toggle\.js(?:\?[^"']*)?/.test(text)) {
      fail(`${relativePath} has dark mode toggle button but is missing dark-mode-toggle.js`);
    }
  });
}

function validateAssetVersionConsistency() {
  const htmlFiles = ['index.html', 'financials.html', 'media.html', 'article.html', 'one-pager.html'];
  const versionsByAsset = new Map();

  htmlFiles.forEach((relativePath) => {
    const filePath = path.join(ROOT, relativePath);
    if (!fs.existsSync(filePath)) return;
    const text = read(filePath);
    const pattern = /\b(?:src|href)=["']([^"']+\.(?:js|css))(?:\?([^"']*))?["']/g;
    let match;
    while ((match = pattern.exec(text))) {
      const asset = match[1];
      const query = match[2] || '';
      const versionMatch = query.match(/(?:^|&)v=([^&]+)/);
      if (!versionMatch) continue;
      if (!versionsByAsset.has(asset)) versionsByAsset.set(asset, new Map());
      versionsByAsset.get(asset).set(relativePath, versionMatch[1]);
    }
  });

  versionsByAsset.forEach((byPage, asset) => {
    const uniqueVersions = [...new Set(byPage.values())];
    if (uniqueVersions.length <= 1) return;
    const details = [...byPage.entries()].map(([page, version]) => `${page}=${version}`).join(', ');
    warn(`Inconsistent version for ${asset}: ${details}`);
  });
}

function main() {
  const watchMode = process.argv.includes('--watch');
  
  if (watchMode) {
    console.log('Watching for changes... Press Ctrl+C to stop.\n');
    runValidation();
    
    let timeout;
    const debounce = () => {
      clearTimeout(timeout);
      timeout = setTimeout(runValidation, 500);
    };
    
    fs.watch(ROOT, { recursive: true }, debounce);
    process.on('SIGINT', () => {
      console.log('\nStopping watcher.');
      process.exit(0);
    });
  } else {
    runValidation();
  }
}

function runValidation() {
  failures.length = 0;
  warnings.length = 0;
  
  validateJson();
  validateDataFileShapes();
  validateContentIndexes();
  validateArticleIndex();
  validateMediaCatalog();
  validateChartEmbeds();
  validateLocalReferences();
  validateSitemaps();
  validatePageShells();
  validateAssetVersionConsistency();
  
  warnings.forEach(message => console.warn(`Warning: ${message}`));
  
  if (failures.length) {
    failures.forEach(message => console.error(`Error: ${message}`));
    console.error(`\nValidation failed with ${failures.length} error(s).`);
    if (!process.argv.includes('--watch')) process.exit(1);
  } else {
    console.log(`[${new Date().toLocaleTimeString()}] Site validation passed.`);
  }
}

main();
