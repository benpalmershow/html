#!/usr/bin/env node
/**
 * Builds a lightweight latest snapshot for the financials page first paint.
 * Source of truth remains json/financials-data.json.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = path.join(ROOT, 'json/financials-data.json');
const out = path.join(ROOT, 'json/financials-latest.json');

const data = JSON.parse(fs.readFileSync(src, 'utf8'));
const indices = Array.isArray(data.indices) ? data.indices : [];
const filtered = indices.filter(ind => !(ind.category === 'Prediction Markets' && ind.game_time_iso) && ind.category !== 'Earnings');
filtered.sort((a, b) => {
  const da = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
  const db = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
  return db - da;
});
const snapshot = {
  lastUpdated: data.lastUpdated,
  indices: filtered.slice(0, 12),
  isLatestSnapshot: true
};
fs.writeFileSync(out, JSON.stringify(snapshot) + '\n');
console.log(`Wrote ${path.relative(ROOT, out)} (${snapshot.indices.length} indicators)`);
