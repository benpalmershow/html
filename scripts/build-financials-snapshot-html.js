#!/usr/bin/env node
/**
 * Pre-renders the initial 12 "Latest Updates" cards into financials.html
 * for fast LCP. JS replaces the container on load.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SNAP = path.join(ROOT, 'json/financials-latest.json');
const HTML = path.join(ROOT, 'financials.html');

const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const MONTH_LABELS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function escapeHtml(str) {
  return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function htmlAttr(str) { return escapeHtml(str).replace(/"/g,'&quot;'); }
function isValidData(v){ return v !== null && v !== undefined && v !== '' && v !== '—' && !/^TBD/i.test(String(v)); }
function extractNumericValue(value){ if (typeof value === 'number') return value; const n = parseFloat(String(value).replace(/[$,%\s,]/g,'')); return Number.isFinite(n)?n:null; }
function formatUpdatedDate(dateStr){ try { const d=new Date(dateStr); if(isNaN(d)) return dateStr; return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}); } catch { return dateStr; } }
function formatIndicatorDisplayName(name) {
  return escapeHtml(name).replace(/\(([^)]+)\)/g, '<span class="indicator-name-detail">($1)</span>');
}
function getLatestDataDisplay(indicator) {
  let latestValue=null, latestYear=0, latestMonth='';
  const years = Object.keys(indicator).filter(k=>/^\d{4}$/.test(k)).map(Number).sort((a,b)=>b-a);
  for (const year of years) {
    for (let i=MONTHS.length-1;i>=0;i--) {
      const m=MONTHS[i];
      const v=indicator[year] && indicator[year][m];
      if (isValidData(v)) { latestValue=v; latestYear=year; latestMonth=MONTH_LABELS[i]; break; }
    }
    if (latestValue!==null) break;
  }
  // non-standard fallbacks
  if (latestValue===null) {
    if (isValidData(indicator.March)) { latestValue=indicator.March; latestMonth='Mar'; latestYear=2026; }
    else if (isValidData(indicator.currentValue)) { latestValue=indicator.currentValue; latestMonth='Now'; latestYear=''; }
    else if (isValidData(indicator.value)) { latestValue=indicator.value; }
  }
  if (latestValue===null) return { html:'', monthTag:'' };
  const unit = indicator.unit || '';
  const isNegative = typeof latestValue === 'number' ? latestValue < 0 : String(latestValue).trim().startsWith('-');
  const abs = typeof latestValue === 'number' ? Math.abs(latestValue) : String(latestValue).replace(/^[-−]/,'').trim();
  let display;
  if (unit === '$') display = `${isNegative?'-':''}${unit}${abs}${latestYear?` <span class="data-period">${latestMonth} ${String(latestYear).slice(-2)}</span>`:''}`;
  else display = `${isNegative?'-':''}${abs}${unit}${latestYear?` <span class="data-period">${latestMonth} ${String(latestYear).slice(-2)}</span>`:''}`;
  const text = display.replace(/<[^>]*>/g,'');
  const longClass = text.length > 17 ? ' long-value' : '';
  return { html:`<div class="latest-data-row${longClass}">${display}</div>`, monthTag: latestMonth };
}

function buildCard(indicator) {
  const url = indicator.url || '#';
  const explanation = indicator.explanation || '';
  const indicatorNameAttr = htmlAttr(indicator.name);
  const badgeUrl = `financials.html?indicator=${encodeURIComponent(indicator.name)}`;
  const domainLabel = (u) => { try { const p=new URL(u).hostname.split('.'); return p.slice(-2).join('.'); } catch { return 'Source'; } };
  const sourceLinks = [
    `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${/fred\.stlouisfed\.org/i.test(url) ? 'FRED' : escapeHtml(indicator.agency||'Source')}</a>`,
    indicator.source_url ? `<a href="${escapeHtml(indicator.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(domainLabel(indicator.source_url))}</a>` : ''
  ].filter(Boolean).join(' &middot; ');
  const whyHtml = explanation ? `<div class="indicator-explanation-header">Why this matters</div><div class="indicator-explanation-body">${escapeHtml(explanation)}${sourceLinks ? ` <span class="quick-action-sep">·</span> ${sourceLinks}` : ''}</div>` : '';
  const explanationHtml = explanation ? `<div class="indicator-explanation">${whyHtml}</div>` : '';
  const updatedHtml = indicator.lastUpdated ? `Updated <span class="indicator-date">${escapeHtml(formatUpdatedDate(indicator.lastUpdated))}</span>` : '';
  const {html: latestHtml, monthTag} = getLatestDataDisplay(indicator);
  const nameTitle = String(indicator.company || indicator.name || '').replace(/"/g,'&quot;');
  const formattedTitle = formatIndicatorDisplayName(indicator.name || '');
  const latestMonthBadge = monthTag ? `<a href="${badgeUrl}" class="badge-link latest-month-badge" data-indicator-name="${indicatorNameAttr}" data-sort-key="month" data-sort-value="${htmlAttr(monthTag)}">${escapeHtml(monthTag)}</a>` : '';
  const indicatorMetaHtml = updatedHtml ? `<div class="indicator-agency">${updatedHtml}</div>` : '';
  return `<div class="indicator" data-indicator-name="${indicatorNameAttr}"><div class="indicator-header"><div class="indicator-name" title="${nameTitle}">${formattedTitle}${latestMonthBadge}</div><div class="indicator-actions">${explanation ? `<button class="info-btn" aria-label="Toggle explanation" title="Why this matters"><svg class="info-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg></button>` : ''}<button class="chart-btn" title="View Interactive Chart" aria-label="View chart"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"></path><path d="M18 17V9"></path><path d="M13 17V5"></path><path d="M8 17v-3"></path></svg></button></div></div>${indicatorMetaHtml}<div class="indicator-content">${latestHtml}${explanationHtml}</div></div>`;
}

const snap = JSON.parse(fs.readFileSync(SNAP,'utf8'));
const indicators = (snap.indices || []).slice(0,12);
const cards = indicators.map(buildCard).join('');
const htmlOut = `<div class="category" data-category="latest-updates">
  <h2 class="category-title">
    <span class="category-icon"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg></span>
    <button type="button" class="category-name latest-updates-sort-btn" title="Sort by last updated">Latest Updates</button>
  </h2>
  <div class="indicators-grid" id="latestIndicatorsGrid">
    ${cards}
  </div>
  <div class="latest-more-wrap"><button type="button" class="load-more" id="loadMoreIndicators">Show more</button></div>
</div>`;

let html = fs.readFileSync(HTML,'utf8');
const start = html.indexOf('<div id="indicator-categories"');
const end = html.indexOf('<noscript>', start);
if (start === -1 || end === -1) throw new Error('Could not find snapshot markers');
const before = html.slice(0,start);
const after = html.slice(end);
const next = before + `<div id="indicator-categories">\n             <!-- Static first-paint snapshot (generated from json/financials-latest.json); JS replaces on load. -->\n             ${htmlOut}\n           </div>\n\n        ` + after;
fs.writeFileSync(HTML, next);
console.log(`Injected ${indicators.length} cards into financials.html`);
