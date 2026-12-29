#!/usr/bin/env node
// Bakes the latest Numbers timestamp into financials.html at build time
// so the #lastUpdated LCP element paints real text on first render
// instead of "Loading...". Client JS still refreshes it with the precise
// local-time value once financials-data.json (and the prediction-markets
// file) loads, so a stale bake is always corrected within a second. Runs
// on every Vercel deploy via vercel.json buildCommand; never fails the
// build.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const dataPath = path.join(root, 'json', 'financials-data.json');
const predPath = path.join(root, 'json', 'financials-prediction-markets.json');
const htmlPath = path.join(root, 'financials.html');

const LAST_UPDATED_RE = /(<div id="lastUpdated" class="last-updated" role="status">)[\s\S]*?(<\/div>)/;

try {
    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

    // Mirror getLatestFinancialUpdate() in js/financials.js: newest
    // lastUpdated across both Numbers datasets (indicators and prediction
    // markets, which refresh on their own cadence) and every indicator.
    const datasets = [data];
    try {
        datasets.push(JSON.parse(fs.readFileSync(predPath, 'utf8')));
    } catch (err) {
        // Prediction-markets file is optional for the bake.
    }
    const updates = datasets.flatMap(dataset => [
        dataset.lastUpdated,
        ...(Array.isArray(dataset.indices) ? dataset.indices.map(ind => ind.lastUpdated) : [])
    ]);
    let latest = null;
    for (const value of updates) {
        if (typeof value !== 'string') continue;
        const timestamp = Date.parse(value);
        if (Number.isFinite(timestamp) && (!latest || timestamp > latest.timestamp)) {
            latest = { value, timestamp };
        }
    }
    const raw = latest ? latest.value : data.lastUpdated;
    if (typeof raw !== 'string' || !raw) process.exit(0);

    // Mirror HtmlUtils.formatDate(value, 'full').
    const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
        ? new Date(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)) - 1, Number(raw.slice(8, 10)))
        : new Date(raw);
    if (Number.isNaN(date.getTime())) process.exit(0);
    const text = date.toLocaleDateString('en-US', {
        year: 'numeric', month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit'
    });

    const html = fs.readFileSync(htmlPath, 'utf8');
    const next = html.replace(LAST_UPDATED_RE, `$1Last Updated: ${text}$2`);
    if (next !== html) {
        fs.writeFileSync(htmlPath, next);
        console.log(`bake-last-updated: set #lastUpdated to "${text}"`);
    }
} catch (err) {
    // A bake failure must never break the site build; JS fills the value anyway.
    console.error('bake-last-updated:', err.message);
}
process.exit(0);
