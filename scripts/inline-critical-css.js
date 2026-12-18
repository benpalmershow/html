#!/usr/bin/env node
// Inlines the critical render-blocking stylesheets of financials.html into a
// single <style> block at build time, eliminating five synchronous CSS
// requests from the critical path. The linked files remain the source of
// truth: locally (and in the repo) the <!--INLINE_CRITICAL_CSS--> markers
// wrap plain <link> tags; on Vercel builds this script swaps them for one
// inline block. Deferred stylesheets (financials.css, components/*) are
// untouched. Never fails the build.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const htmlPath = path.join(root, 'financials.html');

// Order matters: later files win on equal-specificity conflicts, matching
// the previous <link> order exactly.
const CRITICAL_CSS = [
    'css/theme.css',
    'css/body.css',
    'css/nav.css',
    'css/filter-bar.css',
    'css/financials-critical.css'
];

const START = '<!--INLINE_CRITICAL_CSS-->';
const END = '<!--/INLINE_CRITICAL_CSS-->';

try {
    let html = fs.readFileSync(htmlPath, 'utf8');
    const start = html.indexOf(START);
    const end = html.indexOf(END);
    if (start === -1 || end === -1 || end < start) {
        console.log('inline-critical-css: markers not found, skipping');
        process.exit(0);
    }

    const inner = html.slice(start + START.length, end);
    // Already inlined (e.g. script run twice on the same file): nothing to do.
    if (!inner.includes('<link')) {
        console.log('inline-critical-css: already inlined, skipping');
        process.exit(0);
    }

    const bundles = CRITICAL_CSS.map(rel => {
        const cssPath = path.join(root, rel);
        const css = fs.readFileSync(cssPath, 'utf8').trim();
        return `/* ==== ${rel} ==== */\n${css}`;
    });

    const styleBlock = `<style>\n${bundles.join('\n\n')}\n</style>`;
    html = html.slice(0, start + START.length) + '\n' + styleBlock + '\n' + html.slice(end);
    fs.writeFileSync(htmlPath, html);
    console.log(`inline-critical-css: inlined ${CRITICAL_CSS.length} stylesheets (${bundles.join('').length} bytes)`);
} catch (err) {
    console.error('inline-critical-css:', err.message);
}
process.exit(0);
