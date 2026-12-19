#!/usr/bin/env node
/*
 * Regression test: financials.html?indicator=<name> deep links must land on
 * the specific card (Sports games in their own week), not on Latest Updates.
 *
 * Serves the repo locally, drives headless Chromium over CDP (no Playwright
 * dependency), and checks a sample of bare and filter=Sports links.
 * Chrome discovery: $CHROME_BIN, then Playwright browser caches, then
 * chromium/google-chrome on PATH.
 *
 * Usage: npm run test:deep-links
 */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.xml': 'text/xml', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function findChrome() {
  const candidates = [];
  if (process.env.CHROME_BIN) candidates.push(process.env.CHROME_BIN);
  const home = os.homedir();
  const cacheDirs = [
    path.join(home, 'Library/Caches/ms-playwright'),
    path.join(home, '.cache/ms-playwright')
  ];
  for (const cache of cacheDirs) {
    if (!fs.existsSync(cache)) continue;
    for (const entry of fs.readdirSync(cache).sort().reverse()) {
      if (entry.startsWith('chromium_headless_shell')) {
        candidates.push(
          path.join(cache, entry, 'chrome-headless-shell-mac-x64/chrome-headless-shell'),
          path.join(cache, entry, 'chrome-headless-shell-linux64/chrome-headless-shell')
        );
      }
    }
  }
  candidates.push('chromium', 'google-chrome', 'google-chrome-stable');
  return candidates.find(c => {
    if (c.includes('/')) return fs.existsSync(c);
    return true; // rely on PATH lookup at spawn time
  });
}

function loadCases() {
  const pred = JSON.parse(fs.readFileSync(path.join(ROOT, 'json/financials-prediction-markets.json'), 'utf8'));
  const games = pred.indices.filter(i => i.game_time_iso && i.week);
  const maxWeek = Math.max(...games.map(i => Number(i.week)));
  const upcoming = games
    .filter(i => Number(i.week) === maxWeek && !i.winner)
    .sort((a, b) => a.game_time_iso.localeCompare(b.game_time_iso));
  const completed = games
    .filter(i => Number(i.week) === maxWeek - 1 && i.winner)
    .sort((a, b) => a.game_time_iso.localeCompare(b.game_time_iso));
  const cases = [];
  if (upcoming[0]) cases.push({ indicator: upcoming[0].name, week: String(maxWeek), filter: null });
  if (upcoming[1]) cases.push({ indicator: upcoming[1].name, week: String(maxWeek), filter: 'Sports' });
  if (completed[0]) cases.push({ indicator: completed[0].name, week: String(maxWeek - 1), filter: null });
  cases.push({ indicator: 'Consumer Sentiment', week: null, filter: null });
  return cases;
}

async function main() {
  const chromeBin = findChrome();
  const { server, port } = await startServer();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'deeplink-test-'));
  const cdpPort = 19000 + Math.floor(Math.random() * 2000);
  const chrome = spawn(chromeBin, [
    `--remote-debugging-port=${cdpPort}`, '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: 'ignore' });

  let failures = 0;
  try {
    let targets = null;
    for (let i = 0; i < 50 && !targets; i++) {
      try { targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json(); } catch { await sleep(200); }
    }
    if (!targets) throw new Error(`could not reach Chrome DevTools at port ${cdpPort} (chrome: ${chromeBin})`);
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise(res => {
      const mid = ++id; pending.set(mid, res);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    const evaluate = async expression => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result?.result?.value;
    };

    for (const testCase of loadCases()) {
      const query = `indicator=${encodeURIComponent(testCase.indicator)}` + (testCase.filter ? `&filter=${testCase.filter}` : '');
      const url = `http://127.0.0.1:${port}/financials.html?${query}`;
      await send('Page.navigate', { url });
      let state = null;
      for (let i = 0; i < 60; i++) {
        state = await evaluate(`(() => {
          const wanted = ${JSON.stringify(testCase.indicator)}.trim().toLowerCase();
          const cards = [...document.querySelectorAll('.indicator')];
          const card = cards.find(c => (c.getAttribute('data-indicator-name') || '').trim().toLowerCase() === wanted);
          return {
            activeFilter: document.getElementById('categories')?.dataset.filter || null,
            selectedWeek: document.querySelector('.game-week-filter.is-selected')?.dataset.week || null,
            cardPresent: !!card
          };
        })()`).catch(() => null);
        const weekOk = !testCase.week || state?.selectedWeek === testCase.week;
        if (state?.cardPresent && weekOk) break;
        await sleep(300);
      }
      const weekOk = !testCase.week || state?.selectedWeek === testCase.week;
      const filterOk = !testCase.week || state?.activeFilter === 'Sports';
      const pass = state?.cardPresent && weekOk && filterOk;
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${testCase.indicator} (filter=${testCase.filter || 'none'}${testCase.week ? `, week ${testCase.week}` : ''})` +
        `  activeFilter=${state?.activeFilter} selectedWeek=${state?.selectedWeek} cardPresent=${state?.cardPresent}`);
      if (!pass) failures++;
    }
    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  if (failures) {
    console.error(`\n${failures} deep-link case(s) failed`);
    process.exit(1);
  }
  console.log('\nAll deep-link cases passed.');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
