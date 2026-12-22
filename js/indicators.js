// Indicator card creation and rendering

const IndicatorRenderers = (function () {
    'use strict';

    const registry = new Services.Registry('IndicatorRenderers');

    // --- Shared data extraction helpers (SRP) ---

    // Sort timestamp for a probabilities key. Date-only keys parse as midnight,
    // which would rank a same-day snapshot below an earlier ISO-timestamped one.
    // For today's date-only key, lastUpdated is the best available snapshot time.
    function snapshotSortTime(dateKey, indicator) {
        if (dateKey.includes('T')) return new Date(dateKey).getTime();
        const dayMs = new Date(dateKey + 'T00:00:00Z').getTime();
        const todayUtc = new Date().toISOString().slice(0, 10);
        if (dateKey === todayUtc && indicator.lastUpdated) {
            const updatedMs = new Date(indicator.lastUpdated).getTime();
            if (!isNaN(updatedMs)) return updatedMs;
        }
        return dayMs;
    }

    // Snapshot-history renderers format the same market dates repeatedly
    // (daily Polymarket/Kalshi snapshots are shared across indicators), so
    // memoize the two toLocale* calls which dominate the card render loop.
    const snapshotLabelCache = new Map();
    const SNAPSHOT_LABEL_CACHE_MAX = 2000;

    function formatSnapshotLabel(dateKey, indicator) {
        const hasTime = dateKey.includes('T');
        // Parse date-only keys as local midnight so the label doesn't shift a day.
        const d = new Date(hasTime ? dateKey : dateKey + 'T00:00:00');
        // Date-only keys have no recorded time; fall back to the indicator's lastUpdated.
        const timeSource = hasTime ? d : (indicator.lastUpdated ? new Date(indicator.lastUpdated) : null);
        const cacheKey = dateKey + '|' + (timeSource ? timeSource.getTime() : '');
        const cached = snapshotLabelCache.get(cacheKey);
        if (cached !== undefined) return cached;
        const label = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) +
            (timeSource ? ', ' + timeSource.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '');
        if (snapshotLabelCache.size >= SNAPSHOT_LABEL_CACHE_MAX) snapshotLabelCache.clear();
        snapshotLabelCache.set(cacheKey, label);
        return label;
    }

    // The binary market helpers live in html-utils.js. Resolve them lazily so a
    // stale cached copy of that file degrades the rendering instead of throwing
    // and blanking the whole dashboard.
    function sharedUtils() {
        return (typeof HtmlUtils !== 'undefined') ? HtmlUtils : null;
    }

    function binaryProbabilityEntries(indicator) {
        const utils = sharedUtils();
        return (utils && utils.getBinaryProbabilityEntries)
            ? utils.getBinaryProbabilityEntries(indicator)
            : [];
    }

    function toPercent(value) {
        const utils = sharedUtils();
        if (utils && utils.probabilityPercent) return utils.probabilityPercent(value);
        const num = parseFloat(value);
        return Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : 0;
    }

        const BAR_COLOR_MAP = { 'dem-bar': '#3498db', 'gop-bar': '#e74c3c', 'yes-bar': '#22c55e', 'no-bar': '#ef4444', 'fomc-hold': '#3b82f6', 'fomc-hike': '#f59e0b', 'fomc-cut': '#ef4444' };
    // Colors from data files land inside style="..." — only allow hex/rgb/hsl.
    function safeColor(value, fallback) {
        const v = String(value || '').trim();
        return (/^#[0-9a-f]{3,8}$/i.test(v) || /^(rgb|hsl)a?\([\d\s.,%]+\)$/i.test(v)) ? v : fallback;
    }
    function predictionBarRow(name, value, barClass, labelWidth = '90px', fontSize = '12px') {
        const valueColor = BAR_COLOR_MAP[barClass] || '#22c55e';
        const width = parseFloat(value);
        // `name` is data (candidate/outcome label) and must be escaped. `value`
        // is allowed to contain our own change-indicator HTML, so callers must
        // escape the data part before appending that HTML.
        return `<div class="prediction-bar-row"><span class="prediction-bar-label" style="min-width: ${labelWidth}; font-size: ${fontSize};">${HtmlUtils.escapeHtml(name)}</span><div class="prediction-bar-track"><div class="prediction-bar-fill ${barClass}" style="width: ${width}%;"></div></div><span class="prediction-bar-value" style="color: ${valueColor};">${value}</span></div>`;
    }

    function collectMonthlyData(indicator, MONTHS, MONTH_LABELS) {
        const yearKeys = Object.keys(indicator).filter(key => /^\d{4}$/.test(key)).map(key => parseInt(key)).sort((a, b) => b - a);
        const availableData = [];
        const coveredMonths = new Set();
        const currentYear = new Date().getFullYear();

        const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
        const QUARTER_LABELS = ['Q1', 'Q2', 'Q3', 'Q4'];

        // Emit one entry per year, using quarterly keys (q1-q4) when a year has
        // them and monthly keys otherwise. This lets a single indicator mix an
        // annual history (january) with newer quarterly releases (e.g. 2026 q3).
        yearKeys.forEach(year => {
            const yearData = indicator[year] || {};
            const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
            if (yearHasQuarterly) {
                QUARTERS.forEach((quarter, index) => {
                    const value = yearData[quarter];
                    if (isValidData(value)) {
                        const label = QUARTER_LABELS[index];
                        availableData.push({ month: quarter, label, value, index, year });
                    }
                });
            } else {
                MONTHS.forEach((month, index) => {
                    const value = yearData[month];
                    if (isValidData(value)) {
                        const label = MONTH_LABELS[index];
                        availableData.push({ month, label, value, index, year });
                        coveredMonths.add(month);
                    }
                });
            }
        });
        // Legacy flat months represent prior-year data; include only when not already covered by nested years.
        MONTHS.forEach((month, index) => {
            if (coveredMonths.has(month)) return;
            const value = indicator[month];
            if (isValidData(value)) availableData.push({ month, label: MONTH_LABELS[index], value, index, year: null });
        });

        availableData.sort((a, b) => {
            if (a.year !== null && b.year !== null) { if (a.year !== b.year) return b.year - a.year; }
            if (a.year !== null && b.year === null) return -1;
            if (a.year === null && b.year !== null) return 1;
            return b.index - a.index;
        });
        return availableData;
    }

    function collectSparklineValues(indicator, MONTHS) {
        let sparklineValues = [];
        const yearKeys = Object.keys(indicator).filter(key => /^\d{4}$/.test(key)).map(k => parseInt(k)).sort();
        const QUARTERS = ['q1', 'q2', 'q3', 'q4'];

        // Legacy flat months represent prior-year data.
        MONTHS.forEach(month => { const flatVal = extractNumericValue(indicator[month]); if (flatVal !== null) sparklineValues.push(flatVal); });
        // Per-year: use quarterly keys when present, otherwise monthly keys.
        yearKeys.forEach(year => {
            const yearData = indicator[year] || {};
            const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
            if (yearHasQuarterly) {
                QUARTERS.forEach(quarter => {
                    if (yearData[quarter] !== undefined) {
                        const val = extractNumericValue(yearData[quarter]);
                        if (val !== null) sparklineValues.push(val);
                    }
                });
            } else {
                MONTHS.forEach(month => {
                    if (yearData[month] !== undefined) {
                        const val = extractNumericValue(yearData[month]);
                        if (val !== null) sparklineValues.push(val);
                    }
                });
            }
        });
        // Match the 1yr chart range
        if (sparklineValues.length > 12) sparklineValues = sparklineValues.slice(-12);
        return sparklineValues;
    }

    // --- Individual Type Renderers ---

    function renderFOMC(indicator) {
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;

        // Ordered rate outcomes: [probability key, label, bar class]
        const FOMC_OUTCOMES = [
            ['rate_hold_odds', 'Hold', 'fomc-hold'],
            ['rate_hike_odds', 'Hike', 'fomc-hike'],
            ['rate_hike_50_bps_odds', 'Hike 50+', 'fomc-hike'],
            ['rate_cut_odds', 'Cut', 'fomc-cut'],
            ['rate_cut_50_bps_odds', 'Cut 50+', 'fomc-cut'],
        ];

        const buildFOMCBars = (probs, prevProbs, large) => {
            const entries = FOMC_OUTCOMES
                .map(([key, label, barClass]) => ({ key, label, barClass, value: probs[key] }))
                .filter(e => e.value !== undefined && e.value !== null && e.value !== '')
                .sort((a, b) => parseFloat(b.value) - parseFloat(a.value));
            if (!entries.length) return '';
            const fontSize = large ? '12px' : '11px';
            const labelWidth = large ? '70px' : '90px';
            let html = '<div class="prediction-bar-container">';
            entries.forEach(({ key, label, barClass, value }) => {
                let changeIndicator = '';
                if (prevProbs && prevProbs[key] !== undefined) {
                    const change = parseFloat(value) - parseFloat(prevProbs[key]);
                    if (change > 0) changeIndicator = `<span class="prediction-change positive" title="+${change.toFixed(0)}¢">↑</span>`;
                    else if (change < 0) changeIndicator = `<span class="prediction-change negative" title="${change.toFixed(0)}¢">↓</span>`;
                }
                html += predictionBarRow(label, HtmlUtils.escapeHtml(value) + changeIndicator, barClass, labelWidth, fontSize);
            });
            return html + '</div>';
        };

        const snapshotLabel = (dateKey) => formatSnapshotLabel(dateKey, indicator);

        let snapshots = [];
        if (indicator.probabilities && typeof indicator.probabilities === 'object') {
            snapshots = Object.entries(indicator.probabilities)
                .sort(([a], [b]) => snapshotSortTime(b, indicator) - snapshotSortTime(a, indicator));
        }

        if (snapshots.length) {
            // Top-level rate_*_odds fields are the freshest snapshot; overlay them
            // onto the latest probabilities entry in case it is newer.
            const latestProbs = { ...snapshots[0][1] };
            FOMC_OUTCOMES.forEach(([key]) => {
                if (indicator[key] !== undefined) latestProbs[key] = indicator[key];
            });
            const prevProbs = snapshots.length > 1 ? snapshots[1][1] : null;
            const bars = buildFOMCBars(latestProbs, prevProbs, true);
            if (bars) {
                latestDataHtml = bars;
            }
            if (snapshots.length > 1) {
                hasHistory = true;
                // Daily snapshots accumulate indefinitely; cap the expanded
                // bar history to the most recent groups to keep the card lean.
                historyDataHtml = snapshots.slice(1, 21).map(([date, probs]) => {
                    const bars = buildFOMCBars(probs, null, false);
                    return bars ? `<div class="prediction-date-label">${snapshotLabel(date)}</div>${bars}` : '';
                }).join('');
            }
        } else {
            // No probabilities history: fall back to the top-level odds fields.
            const topLevel = {};
            FOMC_OUTCOMES.forEach(([key]) => { if (indicator[key] !== undefined) topLevel[key] = indicator[key]; });
            const bars = buildFOMCBars(topLevel, null, true);
            if (bars) {
                latestDataHtml = bars;
            }
        }

        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderBinaryPrediction(indicator, options = {}) {
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;
        const { useDualBarClass = false, showCustomLabel = false, customLabel = 'Probability' } = options;
        const containerClass = useDualBarClass ? 'prediction-bar-container prediction-dual-bar' : 'prediction-bar-container';
        const pairs = binaryProbabilityEntries(indicator);

        if (pairs.length > 0) {
            const latestPair = pairs[0][1];
            const yesProb = toPercent(latestPair.yes);
            const noProb = toPercent(latestPair.no);
            latestDataHtml = `
                <div class="${containerClass}">
                    <div class="prediction-bar-row prediction-bar-row-inline">
                        <span class="prediction-value">${HtmlUtils.escapeHtml(latestPair.yes)}</span>
                        <div class="prediction-bar-track prediction-bar-track-inline">
                            <div class="prediction-bar-fill bar-yes" style="width: ${yesProb}%; height: 100%;" title="${HtmlUtils.escapeAttr(latestPair.yes)} Yes"></div>
                            <div class="prediction-bar-fill bar-no" style="width: ${noProb}%; position: absolute; right: 0; height: 100%;" title="${HtmlUtils.escapeAttr(latestPair.no)} No"></div>
                        </div>
                        <span class="prediction-value-left">${HtmlUtils.escapeHtml(latestPair.no)}</span>
                    </div>
                </div>`;
        }

        if (pairs.length > 1) {
            hasHistory = true;
            historyDataHtml = pairs.slice(1).map(([date, pair]) => {
                const dateLabel = HtmlUtils.formatDateShort(date);
                return `<div class="prediction-history-row prediction-history-row-inline"><span class="prediction-history-date prediction-history-date-inline">${dateLabel}</span><div class="prediction-history-content"><div class="prediction-history-item"><span class="prediction-yes-value">${HtmlUtils.escapeHtml(pair.yes)}</span></div><div class="prediction-history-item"><span class="prediction-no-value">${HtmlUtils.escapeHtml(pair.no)}</span></div></div></div>`;
            }).join('');
        }

        if (pairs.length === 0) {
            const topYes = indicator.yes_probability || indicator.yes_odds;
            const topNo = indicator.no_probability || indicator.no_odds;
            if (topYes && topNo) {
                const yesProb = toPercent(topYes), noProb = toPercent(topNo);
                latestDataHtml = `
                    <div class="${containerClass}">
                        <div class="prediction-bar-row prediction-bar-row-inline">
                            <span class="prediction-value">${HtmlUtils.escapeHtml(topYes)}</span>
                            <div class="prediction-bar-track prediction-bar-track-inline">
                                <div class="prediction-bar-fill bar-yes" style="width: ${yesProb}%; height: 100%;" title="${HtmlUtils.escapeAttr(topYes)} Yes"></div>
                                <div class="prediction-bar-fill bar-no" style="width: ${noProb}%; position: absolute; right: 0; height: 100%;" title="${HtmlUtils.escapeAttr(topNo)} No"></div>
                            </div>
                            <span class="prediction-value-left">${HtmlUtils.escapeHtml(topNo)}</span>
                        </div>
                    </div>`;
            } else if (topYes && showCustomLabel) {
                latestDataHtml = `<div class="latest-data-row"><span class="month-label">${HtmlUtils.escapeHtml(customLabel)}:</span> <span class="month-value">${HtmlUtils.escapeHtml(topYes)}</span></div>`;
                if (topNo) latestDataHtml += `<div class="latest-data-row"><span class="month-label">No ${HtmlUtils.escapeHtml(customLabel)}:</span> <span class="month-value">${HtmlUtils.escapeHtml(topNo)}</span></div>`;
            }
        }
        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderRecession(indicator) {
        return renderBinaryPrediction(indicator, { useDualBarClass: true, showCustomLabel: true, customLabel: 'Recession Probability' });
    }

    function renderPrediction(indicator) {
        // Check if this is a multi-outcome market (not yes/no)
        const probs = indicator.probabilities;
        if (probs && typeof probs === 'object') {
            const firstEntry = Object.values(probs)[0];
            if (firstEntry && !firstEntry.yes && !firstEntry.no && Object.keys(firstEntry).length > 0) {
                return renderMultiOutcomePrediction(indicator);
            }
        }
        return renderBinaryPrediction(indicator, { useDualBarClass: false, showCustomLabel: false });
    }

    function renderMultiOutcomePrediction(indicator) {
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;
        const probs = indicator.probabilities;
        const barColors = indicator.bar_colors || [];

        const sortedProbabilities = Object.entries(probs).sort(([a], [b]) => new Date(b) - new Date(a));

        if (sortedProbabilities.length > 0) {
            const [latestDate, latestProbs] = sortedProbabilities[0];
            const previousProbs = sortedProbabilities.length > 1 ? sortedProbabilities[1][1] : null;
            const entries = Object.entries(latestProbs);
            
            // Render current odds as bar rows with change indicators
            const barRows = entries.map(([label, value], index) => {
                const color = barColors[index] || '#22c55e';
                const prob = parseFloat(value);
                const displayValue = value;
                
                // Calculate change indicator
                let changeIndicator = '';
                if (previousProbs && previousProbs[label]) {
                    const prevValue = parseFloat(previousProbs[label]);
                    const currentValue = parseFloat(value);
                    const change = currentValue - prevValue;
                    
                    if (change > 0) {
                        changeIndicator = `<span class="odds-change odds-up" title="+${change.toFixed(0)}¢">↑</span>`;
                    } else if (change < 0) {
                        changeIndicator = `<span class="odds-change odds-down" title="${change.toFixed(0)}¢">↓</span>`;
                    }
                }
                
                return predictionBarRow(label, HtmlUtils.escapeHtml(displayValue) + changeIndicator, '', '70px', '12px');
            }).join('');

            latestDataHtml = `<div class="prediction-bar-container">${barRows}</div>`;
        }

        // Render history for previous dates
        if (sortedProbabilities.length > 1) {
            hasHistory = true;
            historyDataHtml = sortedProbabilities.slice(1).map(([date, probs]) => {
                const dateLabel = HtmlUtils.formatDateShort(date);
                const entries = Object.entries(probs);
                const historyItems = entries.map(([label, value]) => {
                    return `<div class="prediction-history-item"><span class="prediction-history-label">${HtmlUtils.escapeHtml(label)}</span><span class="prediction-history-value">${HtmlUtils.escapeHtml(value)}</span></div>`;
                }).join('');
                return `<div class="prediction-history-row prediction-history-row-inline"><span class="prediction-history-date prediction-history-date-inline">${dateLabel}</span><div class="prediction-history-content">${historyItems}</div></div>`;
            }).join('');
        }

        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderSports(indicator) {
        const rows = [];
        const gameDay = indicator.game_time_iso
            ? new Date(indicator.game_time_iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
            : '';
        const winnerAbbr = indicator.winner || null;
        const resultLabel = HtmlUtils.escapeHtml(winnerAbbr
            ? `Final: ${winnerAbbr} wins`
            : (indicator.result || indicator.game_time));
        if (indicator.game_time_iso) {
            const d = new Date(indicator.game_time_iso);
            const localTime = d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
            rows.push(`<span class="month-label">Time:</span> <span class="month-value">${indicator.result ? `<span class="game-final">${resultLabel}</span>` : `<span class="game-time">${localTime}</span>`}</span>`);
        } else if (indicator.game_time) {
            rows.push(`<span class="month-label">Time:</span> <span class="month-value">${indicator.result ? `<span class="game-final">${resultLabel}</span>` : `<span class="game-time">${HtmlUtils.escapeHtml(indicator.game_time)}</span>`}</span>`);
        }
        if (indicator.url) {
            rows.push(`<span class="month-label">Source:</span> <span class="month-value"><a href="${HtmlUtils.escapeAttr(HtmlUtils.safeUrl(indicator.url))}" target="_blank" rel="noopener noreferrer">Polymarket</a></span>`);
        }


        // Win odds as a single stacked dual-color bar (same pattern as other prediction markets).
        const winOddsKeys = Object.keys(indicator).filter(key => key.endsWith('_win_odds'));
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;
        if (winOddsKeys.length >= 2) {
            const [awayKey, homeKey] = winOddsKeys;
            const awayLabel = indicator[`${awayKey.replace('_win_odds', '_pm_name')}`] || awayKey.replace('_win_odds', '').toUpperCase();
            const homeLabel = indicator[`${homeKey.replace('_win_odds', '_pm_name')}`] || homeKey.replace('_win_odds', '').toUpperCase();
            const awayOdds = indicator[awayKey], homeOdds = indicator[homeKey];
            const awayProb = parseFloat(awayOdds), homeProb = parseFloat(homeOdds);
            if (!isNaN(awayProb) && !isNaN(homeProb)) {
            const awayColor = safeColor((window.DataUtils?.TEAM_COLORS || {})[awayKey.replace('_win_odds', '')] || indicator.away_color, '#22c55e');
                const homeColor = safeColor((window.DataUtils?.TEAM_COLORS || {})[homeKey.replace('_win_odds', '')] || indicator.home_color, '#ef4444');
                const awayState = awayProb === homeProb ? 'sports-even' : awayProb > homeProb ? 'sports-favorite' : 'sports-underdog';
                const homeState = awayProb === homeProb ? 'sports-even' : homeProb > awayProb ? 'sports-favorite' : 'sports-underdog';
                const awayFillState = awayState === 'sports-favorite' ? 'sports-favorite-fill' : awayState === 'sports-underdog' ? 'sports-underdog-fill' : 'sports-even-fill';
                const homeFillState = homeState === 'sports-favorite' ? 'sports-favorite-fill' : homeState === 'sports-underdog' ? 'sports-underdog-fill' : 'sports-even-fill';
latestDataHtml = `
                        <div class="prediction-bar-container prediction-dual-bar">
                            <div class="prediction-bar-row prediction-bar-row-inline">
                                <span class="prediction-value sports-team-label sports-away ${awayState}${indicator.result && indicator.winner === awayKey.replace('_win_odds', '') ? ' sports-winner' : ''}" style="--team-color: ${awayColor};" title="${HtmlUtils.escapeAttr(awayLabel)}">${HtmlUtils.escapeHtml(awayLabel)} ${HtmlUtils.escapeHtml(awayOdds)}</span>
                                <div class="prediction-bar-track prediction-bar-track-inline">
                                    <div class="prediction-bar-fill bar-away ${awayFillState}" style="width: ${awayProb}%; height: 100%; --team-color: ${awayColor};" title="${HtmlUtils.escapeAttr(awayLabel + ' ' + awayOdds)}"></div>
                                    <div class="prediction-bar-fill bar-home ${homeFillState}" style="width: calc(${homeProb}% - 2px); margin-left: calc(${awayProb}% + 2px); height: 100%; --team-color: ${homeColor};" title="${HtmlUtils.escapeAttr(homeLabel + ' ' + homeOdds)}"></div>
                                </div>
                                <span class="prediction-value-left sports-team-label sports-home ${homeState}${indicator.result && indicator.winner === homeKey.replace('_win_odds', '') ? ' sports-winner' : ''}" style="--team-color: ${homeColor};" title="${HtmlUtils.escapeAttr(homeLabel)}">${HtmlUtils.escapeHtml(homeLabel)} ${HtmlUtils.escapeHtml(homeOdds)}</span>
                            </div>
                        </div>`;
            }
        }

        // Probability history over time (like FOMC)
        if (indicator.probabilities && typeof indicator.probabilities === 'object') {
            const sortedProbabilities = Object.entries(indicator.probabilities).sort(([a], [b]) => new Date(b) - new Date(a));
            if (sortedProbabilities.length > 1) {
                hasHistory = true;
                historyDataHtml = sortedProbabilities.slice(1).map(([date, probs]) => {
                    const dateLabel = HtmlUtils.formatDateShort(date);
                    const entries = Object.entries(probs).filter(([k]) => k.endsWith('_win_odds'));
                    const historyItems = entries.map(([key, val]) => {
                        const teamAbbr = key.replace('_win_odds', '');
                        return `<div class="prediction-history-item"><span class="prediction-history-team">${HtmlUtils.escapeHtml(teamAbbr)}</span><span class="prediction-history-value">${HtmlUtils.escapeHtml(val)}</span></div>`;
                    }).join('');
                    return `<div class="prediction-history-row prediction-history-row-inline"><span class="prediction-history-date prediction-history-date-inline">${dateLabel}</span><div class="prediction-history-content">${historyItems}</div></div>`;
                }).join('');
            }
        }

        if (indicator.total_points) rows.push(`<span class="month-label">Total:</span> <span class="month-value">${HtmlUtils.escapeHtml(indicator.total_points)}</span>`);
        if (indicator.venue) rows.push(`<span class="month-label">Venue:</span> <span class="month-value">${HtmlUtils.escapeHtml(indicator.venue)}</span>`);

        rows.forEach((row, i) => { historyDataHtml += `<div class="data-row">${row}</div>`; });
        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderVenezuela(indicator) {
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;
        const probabilities = indicator.probabilities || indicator.propabilities;
        if (probabilities && typeof probabilities === 'object') {
            const sorted = Object.entries(probabilities).sort(([a], [b]) => snapshotSortTime(b, indicator) - snapshotSortTime(a, indicator));
            const buildCandidateBar = ([date, candidates], large, showLabel = true, prevCandidates = null) => {
                const dateLabel = formatSnapshotLabel(date, indicator);
                const entries = Object.entries(candidates).sort((a, b) => parseFloat(b[1]) - parseFloat(a[1]));
                const fontSize = large ? '12px' : '11px', labelWidth = large ? '70px' : '90px';
                let html = `<div class="prediction-bar-container">`;
                entries.forEach(([name, prob]) => {
                    const barClass = name === 'Democratic Party' ? 'dem-bar' : name === 'Republican Party' ? 'gop-bar' : 'yes-bar';
                    let changeIndicator = '';
                    if (prevCandidates && prevCandidates[name] !== undefined) {
                        const change = parseFloat(prob) - parseFloat(prevCandidates[name]);
                        if (change > 0) changeIndicator = `<span class="prediction-change positive" title="+${change.toFixed(0)}¢">↑</span>`;
                        else if (change < 0) changeIndicator = `<span class="prediction-change negative" title="${change.toFixed(0)}¢">↓</span>`;
                    }
                    html += predictionBarRow(name, HtmlUtils.escapeHtml(prob) + changeIndicator, barClass, labelWidth, fontSize);
                });
                html += `</div>`;
                const dateWrapper = showLabel ? `<div class="prediction-date-label">${dateLabel}</div>` : '';
                return `${dateWrapper}${html}`;
            };
            if (sorted.length > 0) {
                const prevCandidates = sorted.length > 1 ? sorted[1][1] : null;
                latestDataHtml = buildCandidateBar(sorted[0], true, true, prevCandidates);
            }
            if (sorted.length > 1) {
                hasHistory = true;
                historyDataHtml = sorted.slice(1).map(entry => buildCandidateBar(entry, false)).join('');
            }
        } else if (indicator.candidates && typeof indicator.candidates === 'object') {
            const entries = Object.entries(indicator.candidates).sort((a, b) => parseFloat(b[1]) - parseFloat(a[1]));
            latestDataHtml = `<div class="prediction-bar-container">`;
            entries.forEach(([name, prob]) => {
                const barClass = name === 'Democratic Party' ? 'dem-bar' : name === 'Republican Party' ? 'gop-bar' : 'yes-bar';
                latestDataHtml += predictionBarRow(name, HtmlUtils.escapeHtml(prob), barClass, '90px', '12px');
            });
            latestDataHtml += `</div>`;
            hasHistory = false;
        }
        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderPoliticalPoll(indicator) {
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;
        if (indicator.probabilities && typeof indicator.probabilities === 'object') {
            const sorted = Object.entries(indicator.probabilities).sort(([a], [b]) => new Date(b) - new Date(a));
            if (sorted.length > 0) {
                const [latestDate, latestProbs] = sorted[0];
                const candidates = Object.entries(latestProbs);
                if (candidates.length === 2) {
                    const [candidate1Name, candidate1Prob] = candidates[0], [candidate2Name, candidate2Prob] = candidates[1];
                    const dateLabel = HtmlUtils.formatDateShort(latestDate);
                    latestDataHtml = `<div class="poll-table-container"><div class="poll-table-header"><span class="poll-date">${dateLabel}</span></div><div class="poll-table-row"><span class="poll-candidate">${HtmlUtils.escapeHtml(candidate1Name)}</span><span class="poll-prob">${HtmlUtils.escapeHtml(candidate1Prob)}</span></div><div class="poll-table-row"><span class="poll-candidate">${HtmlUtils.escapeHtml(candidate2Name)}</span><span class="poll-prob">${HtmlUtils.escapeHtml(candidate2Prob)}</span></div></div>`;
                }
            }
            if (sorted.length > 1) {
                hasHistory = true;
                historyDataHtml = sorted.slice(1).map(([date, probs]) => {
                    const candidates = Object.entries(probs);
                    if (candidates.length !== 2) return '';
                    const [candidate1Name, candidate1Prob] = candidates[0], [candidate2Name, candidate2Prob] = candidates[1];
                    const dateLabel = HtmlUtils.formatDateShort(date);
                    return `<div class="poll-history-row"><span class="poll-history-date">${dateLabel}</span><span class="poll-history-prob">${HtmlUtils.escapeHtml(candidate1Prob)}</span><span class="poll-history-prob">${HtmlUtils.escapeHtml(candidate2Prob)}</span></div>`;
                }).join('');
            }
        }
        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderHormuz(indicator) {
        const PRECRISIS_NORMAL = 115;
        const dailyEntries = indicator.daily && typeof indicator.daily === 'object' ? Object.entries(indicator.daily).sort(([a], [b]) => new Date(b) - new Date(a)) : Object.entries(indicator.probabilities || {}).sort(([a], [b]) => new Date(b) - new Date(a)).map(([date, val]) => [date, ((val.Inbound || 0) + (val.Outbound || 0)).toString()]);
        const latestEntry = dailyEntries[0], previousEntry = dailyEntries[1];
        const latestCount = latestEntry ? parseInt(latestEntry[1], 10) : null;
        const prevCount = previousEntry ? parseInt(previousEntry[1], 10) : null;
        const latestDateStr = latestEntry ? new Date(latestEntry[0] + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '\u2014';
        const capacityPct = latestCount !== null ? Math.min(Math.round((latestCount / PRECRISIS_NORMAL) * 100), 100) : 0;
        const propKeys = indicator.probabilities ? Object.keys(indicator.probabilities).sort((a, b) => new Date(b) - new Date(a)) : [];
        const currentPropKey = propKeys[0];
        const currentProp = currentPropKey ? indicator.probabilities[currentPropKey] : null;

        const latestDataHtml = `<div class="hormuz-card"><div class="hormuz-top-row ${capacityPct < 20 ? 'hormuz-top-row--critical' : capacityPct < 50 ? 'hormuz-top-row--low' : ''}"><span class="hormuz-count-num">${latestCount !== null ? latestCount : '\u2014'}</span><span class="hormuz-count-unit">/day</span><span class="hormuz-status-badge">Blockade</span></div><div class="hormuz-capacity-row" title="vs pre-crisis baseline of ~${PRECRISIS_NORMAL}/day"><div class="hormuz-capacity-track"><div class="hormuz-capacity-fill ${capacityPct < 20 ? 'hormuz-capacity--critical' : capacityPct < 50 ? 'hormuz-capacity--low' : 'hormuz-capacity--normal'}" style="width: ${capacityPct}%"></div></div><span class="hormuz-capacity-text">${capacityPct}% · ${latestDateStr}</span></div></div>`;

        let historyDataHtml = '';
        if (currentProp) {
            const inOut = (currentProp.hormuzInbound !== undefined && currentProp.hormuzOutbound !== undefined) ? `${currentProp.hormuzInbound}↓ ${currentProp.hormuzOutbound}↑` : null;
            const metrics = [];
            if (currentProp.vesselsInGulf !== undefined) metrics.push(`<div class="hormuz-metric"><span class="hormuz-metric-val">${HtmlUtils.escapeHtml(Number(currentProp.vesselsInGulf).toLocaleString())}</span><span class="hormuz-metric-lbl">Gulf Vessels</span></div>`);
            if (inOut) metrics.push(`<div class="hormuz-metric"><span class="hormuz-metric-val">${HtmlUtils.escapeHtml(inOut)}</span><span class="hormuz-metric-lbl">In / Out</span></div>`);
            if (currentProp.darkActivityEvents !== undefined) metrics.push(`<div class="hormuz-metric"><span class="hormuz-metric-val">${HtmlUtils.escapeHtml(currentProp.darkActivityEvents)}</span><span class="hormuz-metric-lbl">Dark Events</span></div>`);
            if (currentProp.vesselsAttacked !== undefined) metrics.push(`<div class="hormuz-metric hormuz-metric--danger"><span class="hormuz-metric-val">${HtmlUtils.escapeHtml(currentProp.vesselsAttacked)}</span><span class="hormuz-metric-lbl">Attacked</span></div>`);
            const metricsHtml = metrics.join('');
            if (metricsHtml) historyDataHtml += `<div class="hormuz-metrics-grid">${metricsHtml}</div>`;
        }

        const dailyHistoryEntries = dailyEntries.slice(1);
        if (dailyHistoryEntries.length > 0) {
            historyDataHtml += `<div class="hormuz-section-label">Daily History</div><div class="hormuz-daily-list">`;
            dailyHistoryEntries.slice(0, 8).forEach(([dateKey, count]) => {
                const date = new Date(dateKey + 'T12:00:00');
                const dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                const snap = indicator.probabilities?.[dateKey];
                const isLow = parseInt(count, 10) < 20;
                historyDataHtml += `<div class="hormuz-daily-item ${isLow ? 'hormuz-daily--low' : ''}"><span class="hormuz-daily-date">${dateStr}</span><span class="hormuz-daily-count">${HtmlUtils.escapeHtml(count)}</span>${isLow ? `<span class="hormuz-daily-badge">&lt;20</span>` : ''}${snap?.vesselsAttacked ? `<span class="hormuz-daily-badge">⚠ ${HtmlUtils.escapeHtml(snap.vesselsAttacked)}</span>` : ''}</div>`;
            });
            historyDataHtml += `</div>`;
        }

        const months2026 = [{ key: 'may', label: 'May' }, { key: 'april', label: 'Apr' }, { key: 'march', label: 'Mar' }, { key: 'february', label: 'Feb' }, { key: 'january', label: 'Jan' }];
        const monthAvgs = months2026.filter(({ key }) => indicator['2026']?.[key]);
        if (monthAvgs.length > 0) {
            historyDataHtml += `<div class="hormuz-section-label">Monthly Avg</div><div class="hormuz-monthly-grid">`;
            monthAvgs.forEach(({ key, label }) => {
                const val = parseInt(indicator['2026'][key], 10);
                const isLow = val < 50;
                historyDataHtml += `<div class="hormuz-monthly-item"><span class="hormuz-monthly-name">${label}</span><span class="hormuz-monthly-val ${isLow ? 'hormuz-monthly--low' : ''}">${val}</span></div>`;
            });
            historyDataHtml += `</div>`;
        }

        return { latestDataHtml, historyDataHtml, hasHistory: true };
    }

    function truncateFixed(value, decimals) {
        const factor = Math.pow(10, decimals);
        return (Math.trunc(value * factor) / factor).toFixed(decimals);
    }

    function renderMonthValueHtml(valueHtml, indicatorName) {
        const text = String(valueHtml ?? '');
        const match = text.match(/^([+-]?)(\$?)([\d,]+(?:\.\d+)?)([KMBT])?(\s*\([^)]*\))?$/i);
        if (!match) return text;
        const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(match[4] || '').toUpperCase()] || 1;
        const num = parseFloat(match[3].replace(/,/g, '')) * mult;
        const abs = Math.abs(num);
        const fullPrecisionNames = new Set([
            '20ft Equivalents (TEUs)',
            'Building Permits',
            'Monthly Retail Sales',
            'Private Employment',
        ]);
        if (!Number.isFinite(num) || abs < 1_000_000 || fullPrecisionNames.has(indicatorName)) return text;
        const [div, suffix] = abs >= 1e12 ? [1e12, 'T'] : abs >= 1e9 ? [1e9, 'B'] : [1e6, 'M'];
        const compact = truncateFixed(num / div, 1).replace(/\.0$/, '');
        const compactText = `${match[1]}${match[2]}${compact}${suffix}${match[5] || ''}`;
        if (abs >= 1e12) return `<span class="mv-compact mv-compact-forced">${HtmlUtils.escapeHtml(compactText)}</span>`;
        return `<span class="mv-full" title="${HtmlUtils.escapeAttr(text)}">${text}</span><span class="mv-compact">${HtmlUtils.escapeHtml(compactText)}</span>`;
    }

    function renderInterestOnDebt(indicator, MONTHS, MONTH_LABELS) {
        const availableData = collectMonthlyData(indicator, MONTHS, MONTH_LABELS);
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;

        // Calculate annual total for the most recent year
        let annualTotal = 0;
        let annualYear = '';
        const yearKeys = Object.keys(indicator).filter(key => /^\d{4}$/.test(key)).map(key => parseInt(key)).sort((a, b) => b - a);
        if (yearKeys.length > 0) {
            const latestYear = yearKeys[0];
            annualYear = latestYear;
            const yearData = indicator[latestYear];
            if (yearData) {
                let sum = 0;
                let hasData = false;
                Object.values(yearData).forEach(value => {
                    if (value && typeof value === 'string') {
                        const numValue = parseFloat(value.replace(/[$B]/g, ''));
                        if (!isNaN(numValue)) {
                            sum += numValue;
                            hasData = true;
                        }
                    }
                });
                if (hasData) {
                    annualTotal = sum;
                }
            }
        }

        // Show monthly data
        if (availableData.length > 0) {
            const latest = availableData[0];
            const extraHtml = buildExtraHtml(indicator, latest, MONTHS);
            const latestTooltip = buildLabelTooltip(indicator, latest, MONTHS);
            latestDataHtml = `<div class="latest-data-row"><span class="month-label" title="${HtmlUtils.escapeAttr(latestTooltip)}">${latest.label}:</span><span class="month-value">${renderMonthValueHtml(HtmlUtils.escapeHtml(latest.value))}${extraHtml}</span></div>`;
            if (availableData.length > 1) {
                const second = availableData[1];
                const secondExtraHtml = buildExtraHtml(indicator, second, MONTHS);
                const secondTooltip = buildLabelTooltip(indicator, second, MONTHS);
                latestDataHtml += `<div class="latest-data-row"><span class="month-label" title="${HtmlUtils.escapeAttr(secondTooltip)}">${second.label}:</span><span class="month-value">${renderMonthValueHtml(HtmlUtils.escapeHtml(second.value))}${secondExtraHtml}</span></div>`;
                hasHistory = availableData.length > 2;
                for (let i = 2; i < availableData.length; i++) {
                    const item = availableData[i];
                    const historyExtraHtml = buildExtraHtml(indicator, item, MONTHS);
                    const historyTooltip = buildLabelTooltip(indicator, item, MONTHS);
                    historyDataHtml += `<div class="data-row"><span class="month-label" title="${HtmlUtils.escapeAttr(historyTooltip)}">${item.label}:</span><span class="month-value">${renderMonthValueHtml(HtmlUtils.escapeHtml(item.value))}${historyExtraHtml}</span></div>`;
                }
            }
        } else {
            latestDataHtml = `<div class="latest-data-row"><span class="month-label">Status:</span><span class="month-value">No Data</span></div>`;
        }

        // Add annual total to history section (expanded card)
        if (annualTotal > 0) {
            historyDataHtml = `<div class="data-row" style="border-top: 1px solid var(--border-color); margin-top: 8px; padding-top: 8px;"><span class="month-label">Annual (${annualYear}):</span><span class="month-value">$${annualTotal.toFixed(0)}B</span></div>` + historyDataHtml;
            hasHistory = true;
        }

        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    function renderStandard(indicator, MONTHS, MONTH_LABELS) {
        const availableData = collectMonthlyData(indicator, MONTHS, MONTH_LABELS);
        let latestDataHtml = '', historyDataHtml = '', hasHistory = false;

        const parseCommodity = (value) => {
            const text = String(value || '');
            const parts = text.split(' / ').map(p => p.trim()).filter(Boolean);
            if (parts.length < 2) return null;
            const entries = parts.map(p => {
                const sep = p.indexOf(': ');
                if (sep > 0) return [p.slice(0, sep), p.slice(sep + 2)];
                return null;
            }).filter(Boolean);
            return entries.length > 1 ? entries : null;
        };

        const renderValue = (value) => {
            const entries = parseCommodity(value);
            if (entries) return entries.map(([name, val]) => (
                `<span class="commodity-part"><span class="commodity-name">${HtmlUtils.escapeHtml(name)}</span><span class="commodity-value">${HtmlUtils.escapeHtml(val)}</span></span>`
            )).join('');
            if (indicator.name === 'GDP') {
                const pct = parseFloat(String(value));
                if (!Number.isNaN(pct)) {
                    return `<span style="color: ${ColorScales.getGdpGrowthColor(pct)}">${HtmlUtils.escapeHtml(value)}</span>`;
                }
            }
            if (indicator.name === 'SCE Inflation Expectations (1-Year)') {
                const pct = parseFloat(String(value));
                if (!Number.isNaN(pct)) {
                    return `<span style="color: ${ColorScales.getSceInflationColor(pct)}">${HtmlUtils.escapeHtml(value)}</span>`;
                }
            }
            return HtmlUtils.escapeHtml(value);
        };

        const commodityRows = availableData.map(item => ({ item, entries: parseCommodity(item.value) })).filter(r => r.entries);
        const isCommodityTable = commodityRows.length === availableData.length && availableData.length > 0;

        if (isCommodityTable) {
            const MAX_VISIBLE_ROWS = 6;
            const colNames = [];
            const seen = new Set();
            commodityRows.forEach(({ entries }) => entries.forEach(([name]) => {
                if (!seen.has(name)) { seen.add(name); colNames.push(name); }
            }));

            const tableHead = `<tr><th scope="col">Month</th>${colNames.map(n => `<th scope="col">${HtmlUtils.escapeHtml(n)}</th>`).join('')}</tr>`;

            const visibleRows = commodityRows.slice(0, MAX_VISIBLE_ROWS);
            const historyRows = commodityRows.slice(MAX_VISIBLE_ROWS);

            const visibleBody = visibleRows.map(({ item, entries }) => {
                const valueMap = new Map(entries);
                const cells = colNames.map(name => `<td>${HtmlUtils.escapeHtml(valueMap.get(name) || '\u2014')}</td>`).join('');
                return `<tr><th scope="row">${item.label}</th>${cells}</tr>`;
            }).join('');

            latestDataHtml = `
                <div class="commodity-table-wrap">
                    <table class="commodity-table">
                        <thead>${tableHead}</thead>
                        <tbody>${visibleBody}</tbody>
                    </table>
                </div>`;

            if (historyRows.length > 0) {
                const historyBody = historyRows.map(({ item, entries }) => {
                    const valueMap = new Map(entries);
                    const cells = colNames.map(name => `<td>${HtmlUtils.escapeHtml(valueMap.get(name) || '\u2014')}</td>`).join('');
                    return `<tr><th scope="row">${item.label}</th>${cells}</tr>`;
                }).join('');
                historyDataHtml = `
                    <table class="commodity-table">
                        <tbody>${historyBody}</tbody>
                    </table>`;
                hasHistory = true;
            } else {
                historyDataHtml = '';
                hasHistory = false;
            }
            return { latestDataHtml, historyDataHtml, hasHistory };
        }

        if (availableData.length > 0) {
            const latest = availableData[0];
            const extraHtml = buildExtraHtml(indicator, latest, MONTHS);
            const latestTooltip = buildLabelTooltip(indicator, latest, MONTHS);
            latestDataHtml = `<div class="latest-data-row"><span class="month-label" title="${HtmlUtils.escapeAttr(latestTooltip)}">${latest.label}:</span><span class="month-value">${renderMonthValueHtml(renderValue(latest.value), indicator.name)}${extraHtml}</span></div>`;
            hasHistory = availableData.length > 1;
            for (let i = 1; i < availableData.length; i++) {
                const item = availableData[i];
                const historyExtraHtml = buildExtraHtml(indicator, item, MONTHS);
                const historyTooltip = buildLabelTooltip(indicator, item, MONTHS);
                historyDataHtml += `<div class="data-row"><span class="month-label" title="${HtmlUtils.escapeAttr(historyTooltip)}">${item.label}:</span><span class="month-value">${renderMonthValueHtml(renderValue(item.value), indicator.name)}${historyExtraHtml}</span></div>`;
            }
        } else {
            latestDataHtml = `<div class="latest-data-row"><span class="month-label">Status:</span><span class="month-value">No Data</span></div>`;
        }
        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    // --- Registry setup ---
    registry.register('fomc', (indicator) => renderFOMC(indicator)).register('recession', (indicator) => renderRecession(indicator)).register('prediction', (indicator) => renderPrediction(indicator)).register('sports', (indicator) => renderSports(indicator)).register('venezuela', (indicator) => renderVenezuela(indicator)).register('hormuz', (indicator) => renderHormuz(indicator)).register('politicalPoll', (indicator) => renderPoliticalPoll(indicator)).register('earnings', (indicator) => { const ec = earningsCards(); return ec ? ec.render(indicator) : renderStandard(indicator); }).register('interestOnDebt', (indicator, MONTHS, MONTH_LABELS) => renderInterestOnDebt(indicator, MONTHS, MONTH_LABELS)).register('standard', (indicator, MONTHS, MONTH_LABELS) => renderStandard(indicator, MONTHS, MONTH_LABELS)).registerFallback((indicator, MONTHS, MONTH_LABELS) => renderStandard(indicator, MONTHS, MONTH_LABELS));
    return { registry, collectMonthlyData, collectSparklineValues };
})();

function htmlAttr(value) {
    return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Earnings card logic lives in js/earnings-cards.js. Resolve lazily so a stale
// cached copy of that file degrades the rendering instead of throwing.
function earningsCards() {
    return (typeof EarningsCards !== 'undefined') ? EarningsCards : null;
}


// --- Type Detection ---

function hasYesNoProbabilities(indicator) {
    const probs = indicator.probabilities || indicator.propabilities;
    if (!probs || typeof probs !== 'object') return false;
    return Object.values(probs).some(entry => entry && entry.yes !== undefined && entry.no !== undefined);
}

function detectIndicatorType(indicator) {
    if (indicator.name.includes('FOMC') || (indicator.rate_cut_odds || indicator.rate_hold_odds || indicator.rate_hike_odds)) return 'fomc';
    if (indicator.name.includes('Recession')) return 'recession';
    if (indicator.name.includes('@')) return 'sports';
    if (indicator.category === 'Earnings') return 'earnings';
    if (indicator.name === 'Strait of Hormuz Daily Transits') return 'hormuz';
    if (indicator.name === 'Interest on Debt') return 'interestOnDebt';
    const probabilities = indicator.probabilities || indicator.propabilities;
    if (probabilities && typeof probabilities === 'object') {
        const firstEntry = Object.values(probabilities)[0];
        if (firstEntry && !firstEntry.yes && !firstEntry.no) return 'venezuela';
        return 'prediction';
    }
    if (indicator.candidates && typeof indicator.candidates === 'object') return 'venezuela';
    if (indicator.name === 'KY-04 Massie v. Gallrein') return 'politicalPoll';
    if (indicator.yes_probability && indicator.no_probability) return 'prediction';
    return 'standard';
}

// --- Main rendering function ---

function renderIndicatorData(indicator, type, MONTHS, MONTH_LABELS) {
    const renderer = IndicatorRenderers.registry.get(type);
    if (!renderer) return IndicatorRenderers.registry.resolve('standard', indicator, MONTHS, MONTH_LABELS);
    return renderer(indicator, MONTHS, MONTH_LABELS);
}

// --- Extra HTML builder ---

const INLINE_CHANGE_IDS = new Set(['total-nonfarm-employment', 'job-openings', 'private-employment']);

function hasInlineMonthlyChange(indicator) {
    return INLINE_CHANGE_IDS.has(indicator.id);
}

function getCpiYoy(indicator, dataItem) {
    if (!dataItem || !dataItem.year) return null;
    if (indicator.yoy && indicator.yoy[dataItem.year] && indicator.yoy[dataItem.year][dataItem.month]) {
        return indicator.yoy[dataItem.year][dataItem.month];
    }
    if (indicator.yoy && indicator.yoy[dataItem.month]) return indicator.yoy[dataItem.month];
    const prevYear = indicator[dataItem.year - 1];
    if (!prevYear || !isValidData(prevYear[dataItem.month])) return null;
    const current = extractNumericValue(dataItem.value);
    const previous = extractNumericValue(prevYear[dataItem.month]);
    if (current === null || previous === null || previous === 0) return null;
    const pct = ((current - previous) / Math.abs(previous)) * 100;
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct.toFixed(1)}%`;
}

function buildExtraHtml(indicator, dataItem, MONTHS) {
    let extraHtml = '';
    if (hasInlineMonthlyChange(indicator)) {
        const changesMap = {};
        calculateAllMonthlyChanges(indicator, MONTHS).forEach(change => changesMap[change.month] = change);
        const changeObj = changesMap[dataItem.month];
        if (changeObj) extraHtml = `<span class="month-change month-change-inline ${changeObj.change >= 0 ? 'change-positive' : 'change-negative'}">${changeObj.formatted}</span>`;
    } else if (indicator.name === 'CPI') {
        const yoyValue = getCpiYoy(indicator, dataItem);
        if (yoyValue) {
            const pct = parseFloat(yoyValue);
            const color = ColorScales.getCpiYoyColor(pct);
            extraHtml = `<span class="month-change month-change-inline" style="color: ${color}">${HtmlUtils.escapeHtml(yoyValue)}</span>`;
        }
    }
    return extraHtml;
}

function buildLabelTooltip(indicator, dataItem, MONTHS) {
    const parts = [`${dataItem.label}: ${dataItem.value}`];
    if (hasInlineMonthlyChange(indicator)) {
        const changesMap = {};
        calculateAllMonthlyChanges(indicator, MONTHS).forEach(change => changesMap[change.month] = change);
        const changeObj = changesMap[dataItem.month];
        if (changeObj) {
            parts.push(`MoM: ${changeObj.formatted}`);
            parts.push(`Previous: ${changeObj.prevValue}`);
        }
    } else if (indicator.name === 'CPI') {
        const yoyValue = getCpiYoy(indicator, dataItem);
        if (yoyValue) parts.push(`YoY: ${yoyValue}`);
    }
    return parts.join('\n');
}

// --- Change Metric Button builder ---

function buildChangeMetricButton(label, changeInfo, title) {
    const safeTitle = HtmlUtils.escapeAttr(title || label || '');
    const accessibleName = HtmlUtils.escapeAttr(`${label ? label + ' ' : ''}${changeInfo.formatted}`);
    const metricLabel = label ? `<span class="change-metric-title" aria-hidden="true">${HtmlUtils.escapeHtml(label)}</span>` : '';
    return `<div class="change-metric-block"><button type="button" class="change-metric-btn ${changeInfo.cssClass}" title="${safeTitle}" aria-label="${accessibleName}">${metricLabel}<span class="change-metric-value">${HtmlUtils.escapeHtml(changeInfo.formatted)}</span></button></div>`;
}

// --- Card Creation ---

const NEW_BADGE_WINDOW_MS = 5 * 24 * 60 * 60 * 1000;

/* Single source of truth for the "New" badge so other views (Latest Updates)
   can pin badge cards to the top of their lists. */
function isIndicatorNew(indicator) {
    if (!indicator) return false;
    const withinWindow = indicator.lastUpdated && (Date.now() - new Date(indicator.lastUpdated).getTime()) < NEW_BADGE_WINDOW_MS;
    if (!withinWindow) return false;
    const ec = earningsCards();
    if (ec && ec.handles(indicator) && typeof indicator.isNew === 'boolean') {
        return ec.isNew(indicator);
    }
    if (typeof indicator.newMonth === 'boolean') {
        // Set by the monthly data fetchers: true only when a brand-new month
        // was added, false for revisions to existing months or revision-less
        // re-fetches. This is what the "New" badge should actually mean.
        return indicator.newMonth;
    }
    return true;
}

/* NFL game cards get a week badge instead, so they never count as "New". */
function showsNewBadge(indicator) {
    return isIndicatorNew(indicator) && !indicator.game_time_iso;
}

/* Expanded history rows are hidden until the card is expanded, so keep the
   generated HTML out of the initial DOM and inject it on first expand. This
   mirrors the lazy-history pattern EarningsCards already uses and keeps the
   first render's DOM size (and parse/layout cost) small. */
const pendingHistoryHtml = new Map();
let lazyHistorySeq = 0;

function deferCardHistory(html) {
    const key = 'lh' + (++lazyHistorySeq);
    pendingHistoryHtml.set(key, html);
    return `<div class="lazy-history" data-lazy-history="${key}"></div>`;
}

function ensureIndicatorHistory(cardEl) {
    if (!cardEl) return;
    const placeholder = cardEl.querySelector('.data-rows-container [data-lazy-history]');
    if (!placeholder) return;
    const key = placeholder.getAttribute('data-lazy-history');
    const html = pendingHistoryHtml.get(key);
    if (html == null) return;
    const container = cardEl.querySelector('.data-rows-container');
    if (container) container.innerHTML = html;
    pendingHistoryHtml.delete(key);
}

function resetPendingIndicatorHistory() {
    pendingHistoryHtml.clear();
}

function createIndicatorCard(indicator, MONTHS, MONTH_LABELS, DATA_ATTRS) {
    const momChange = calculateMoMChange(indicator, MONTHS);
    const yoyChange = calculateYoYChange(indicator, MONTHS);
    const indicatorType = detectIndicatorType(indicator);
    const { latestDataHtml, historyDataHtml, hasHistory } = renderIndicatorData(indicator, indicatorType, MONTHS, MONTH_LABELS);
    const url = indicator.url || '#';
    const explanation = indicator.explanation || '';
    const changeIndicators = buildChangeIndicators(momChange, yoyChange, indicator);
    let sparklineValues = [];
    if (indicatorType === 'standard') {
        sparklineValues = IndicatorRenderers.collectSparklineValues(indicator, MONTHS);
    } else if (indicatorType === 'hormuz' && indicator.daily) {
        sparklineValues = Object.entries(indicator.daily).sort(([a], [b]) => new Date(a) - new Date(b)).map(([, v]) => parseFloat(v)).filter(v => !isNaN(v));
    } else if (indicatorType === 'earnings') {
        const ec = earningsCards();
        sparklineValues = ec ? ec.sparklineValues(indicator) : [];
    }

    let latestMonthTag = '';
    if (indicatorType === 'standard' || indicatorType === 'interestOnDebt') {
        try {
            const monthlyData = IndicatorRenderers.collectMonthlyData(indicator, MONTHS, MONTH_LABELS);
            if (monthlyData && monthlyData.length > 0) {
                const latest = monthlyData[0];
                latestMonthTag = latest.label;
            }
        } catch (e) {
            latestMonthTag = '';
        }
    }

    // Earnings cards manage their own lazy history via EarningsCards.ensureHistory;
    // their placeholder already carries data-lazy-history, so leave it alone.
    const showHistoryContainer = hasHistory || indicator.category === 'Prediction Markets';
    const embeddedHistory = (showHistoryContainer && historyDataHtml && !historyDataHtml.includes('data-lazy-history'))
        ? deferCardHistory(historyDataHtml)
        : historyDataHtml;

    return buildIndicatorCardHTML({ indicator, DATA_ATTRS, url, explanation, changeIndicators, latestDataHtml, historyDataHtml: embeddedHistory, hasHistory, sparklineValues, latestMonthTag });
}

function collectQuarterlyPoints(indicator) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = Object.keys(indicator).filter(key => /^\d{4}$/.test(key)).map(Number).sort((a, b) => b - a);
    const points = [];
    for (const year of yearKeys) {
        for (let i = QUARTERS.length - 1; i >= 0; i--) {
            const quarter = QUARTERS[i];
            const value = indicator[year] ? indicator[year][quarter] : undefined;
            if (!isValidData(value)) continue;
            const numeric = extractNumericValue(value);
            if (numeric === null) continue;
            points.push({ year, quarter, numeric });
        }
    }
    points.sort((a, b) => (b.year - a.year) || (QUARTERS.indexOf(b.quarter) - QUARTERS.indexOf(a.quarter)));
    return points;
}

function buildChangeIndicators(momChange, yoyChange, indicator) {
    let result = '';
    const ec = earningsCards();
    if (ec && ec.handles(indicator)) {
        return ec.changeIndicators(indicator);
    }
    if (indicator.name === 'Strait of Hormuz Daily Transits') {
        if (indicator.daily && typeof indicator.daily === 'object') {
            const sortedEntries = Object.entries(indicator.daily).sort(([a], [b]) => new Date(b) - new Date(a));
            const latestEntry = sortedEntries[0], previousEntry = sortedEntries[1];
            if (latestEntry && previousEntry) {
                const [prevDate, prevValue] = previousEntry;
                const [date, currentValue] = latestEntry;
                const change = currentValue - prevValue;
                const percentChange = prevValue !== 0 ? ((currentValue - prevValue) / prevValue) * 100 : 0;
                const dailyChangeInfo = { change: percentChange, direction: percentChange > 0 ? 1 : -1, cssClass: percentChange > 0 ? 'change-positive' : 'change-negative', formatted: `${change > 0 ? '+' : ''}${change} ${percentChange.toFixed(1)}%` };
                result += buildChangeMetricButton('Daily', dailyChangeInfo, 'Daily change');
            }
        }
        if (momChange !== null) {
            const momChangeValue = momChange.percentChange;
            const momInfo = formatChangeIndicator(momChangeValue);
            result += buildChangeMetricButton('MoM', momInfo, 'Month over Month');
        }
        return result;
    }
    const quarterlyPoints = collectQuarterlyPoints(indicator);
    if (quarterlyPoints.length >= 2 && indicator.quarterly_levels) {
        // Level-based quarterly series (e.g. workers' share of GDI): the stored
        // values are levels, so QoQ/YoY are percent changes between levels.
        if (momChange !== null) {
            result += buildChangeMetricButton('QoQ', formatChangeIndicator(momChange.percentChange), 'Quarter-over-Quarter');
        }
        if (yoyChange !== null) {
            result += buildChangeMetricButton('YoY', formatChangeIndicator(yoyChange.percentChange), 'Year-over-Year');
        }
        return result;
    }
    if (quarterlyPoints.length >= 2) {
        // Quarterly series (e.g. real GDP) already store a growth rate, so the
        // QoQ/YoY buttons show the comparison quarters' rates rather than a
        // percent change between rates (which would be meaningless).
        const latest = quarterlyPoints[0];
        const prevQuarter = quarterlyPoints[1];
        result += buildChangeMetricButton('QoQ', formatChangeIndicator(prevQuarter.numeric), 'Previous quarter growth (SAAR)');
        const sameQuarterLastYear = quarterlyPoints.find(p => p.year === latest.year - 1 && p.quarter === latest.quarter);
        if (sameQuarterLastYear) {
            result += buildChangeMetricButton('YoY', formatChangeIndicator(sameQuarterLastYear.numeric), 'Year-ago quarter growth (SAAR)');
        }
        return result;
    }
    if (momChange === null) return '';
    const isUnemploymentIndicator = indicator.name.includes('Unemployment');
    const momChangeValue = momChange.percentChange;
    const momInfo = formatChangeIndicator(momChangeValue);
    const changeLabel = indicator.change_label || 'MoM';
    result += buildChangeMetricButton(changeLabel, momInfo, changeLabel + ' change');

    let yoyMetric = yoyChange !== null
        ? (isUnemploymentIndicator ? -yoyChange.percentChange : yoyChange.percentChange)
        : null;
    if (yoyMetric === null && indicator.name === 'CPI') {
        const yearKeys = Object.keys(indicator).filter(k => /^\d{4}$/.test(k)).map(Number).sort((a, b) => b - a);
        outer: for (const year of yearKeys) {
            const monthsObj = indicator[year] || {};
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const month = MONTHS[i];
                if (!isValidData(monthsObj[month])) continue;
                const current = extractNumericValue(monthsObj[month]);
                const prevYearObj = indicator[year - 1] || {};
                const previous = extractNumericValue(prevYearObj[month]);
                if (current !== null && previous !== null && previous !== 0) {
                    yoyMetric = ((current - previous) / Math.abs(previous)) * 100;
                }
                break outer;
            }
        }
    }
    if (yoyMetric !== null) {
        const yoyInfo = formatChangeIndicator(yoyMetric);
        result += buildChangeMetricButton('YoY', yoyInfo, 'Year over Year');
    }
    return result;
}

function formatIndicatorDisplayName(name) {
    if (!name) return '';
    const match = name.match(/^(.*?)\s*(\([^)]+\))\s*$/);
    if (!match) return HtmlUtils.escapeHtml(name);
    const main = HtmlUtils.escapeHtml(match[1]);
    const paren = HtmlUtils.escapeHtml(match[2]);
    return `<span class="indicator-title-main">${main}</span><span class="indicator-title-paren">${paren}</span>`;
}

/* A date-only value is a calendar day, not an instant. Parsing it as UTC and
   reading local getters shifts the label a day back for viewers west of UTC
   (SEC filing dates would land one day early). */
function relativeTime(date) {
    const diff = (Date.now() - date.getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    if (diff < 604800) return Math.floor(diff / 86400) + 'd ago';
    if (diff < 2592000) return Math.floor(diff / 604800) + 'w ago';
    if (diff < 31536000) return Math.floor(diff / 2592000) + 'mo ago';
    return Math.floor(diff / 31536000) + 'y ago';
}

function formatUpdatedDate(value) {
    const raw = String(value || '');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
        ? new Date(raw + 'T00:00:00')
        : new Date(raw);
    if (Number.isNaN(date.getTime())) return '';
    const iso = date.toISOString();
    const ago = relativeTime(date);
    return `<time class="indicator-date" datetime="${iso}" title="${iso}">${ago}</time>`;
}

function buildIndicatorCardHTML({ indicator, DATA_ATTRS, url, explanation, changeIndicators, latestDataHtml, historyDataHtml, hasHistory, sparklineValues, latestMonthTag }) {
    /* Cards inherit the accent from their category (see theme.css accent map). */
    const accentStyle = '';
    const isNew = isIndicatorNew(indicator);

    const domainLabel = (u) => {
        try { const p = new URL(u).hostname.split('.'); return p.slice(-2).join('.'); } catch { return 'Source'; }
    };
    const safeHref = (u) => HtmlUtils.escapeAttr(HtmlUtils.safeUrl(u));
    const sourceLinks = [
        `<a href="${safeHref(url)}" target="_blank" rel="noopener noreferrer">${/fred\.stlouisfed\.org/i.test(url) ? 'FRED' : HtmlUtils.escapeHtml(indicator.agency)}</a>`,
        indicator.source_url ? `<a href="${safeHref(indicator.source_url)}" target="_blank" rel="noopener noreferrer">${HtmlUtils.escapeHtml(domainLabel(indicator.source_url))}</a>` : '',
        indicator.portwatch_url ? `<a href="${safeHref(indicator.portwatch_url)}" target="_blank" rel="noopener noreferrer">PortWatch</a>` : '',
        indicator.category === 'Prediction Markets' && indicator.kalshi_url ? `<a href="${safeHref(indicator.kalshi_url)}" target="_blank" rel="noopener noreferrer">Kalshi</a>` : '',
        indicator.category === 'Prediction Markets' && indicator.polymarket_url && indicator.polymarket_url !== url ? `<a href="${safeHref(indicator.polymarket_url)}" target="_blank" rel="noopener noreferrer">Polymarket</a>` : ''
    ].filter(Boolean).join(' &middot; ');

    const ec = earningsCards();
    const isEarningsCard = !!(ec && ec.handles(indicator));

    const whyHtml = isEarningsCard
        ? ec.whyHtml(indicator, explanation)
        : (explanation
            ? `<div class="indicator-explanation-header">Why this matters</div><div class="indicator-explanation-body">${HtmlUtils.sanitizeHtml(explanation)}${sourceLinks ? ` <span class="quick-action-sep">·</span> ${sourceLinks}` : ''}</div>`
            : '');

    // For earnings cards, combine Source with Quick Links
    const sourceSection = isEarningsCard ? ec.quickLinksHtml(indicator, url, sourceLinks) : '';

    const explanationHtml = `<div class="indicator-explanation">${whyHtml}${sourceSection}</div>`;

    const updatedHtml = indicator.lastUpdated
        ? `Updated <span class="indicator-date">${formatUpdatedDate(indicator.lastUpdated)}</span>`
        : '';

    /* Rows whose label + value run long (money supply, market caps, transits)
       keep the compact headline size so they never ellipsize. */
    const decoratedLatestHtml = latestDataHtml.replace(/<div class="latest-data-row">([\s\S]*?)<\/div>/g, (match, inner) => {
        const text = inner.replace(/<[^>]*>/g, '');
        return text.length > 17 ? `<div class="latest-data-row long-value">${inner}</div>` : match;
    });

    // Earnings cards pack their front-face rows into a two-column stat grid.
    const frontRowsHtml = isEarningsCard ? ec.wrapFrontRows(decoratedLatestHtml) : decoratedLatestHtml;

    const nameTitle = HtmlUtils.escapeAttr(indicator.company || indicator.name || '');

    // For earnings cards, show company name only (no ticker)
    let displayName = indicator.name;
    if (isEarningsCard) {
        displayName = ec.displayName(indicator);
    }
    const formattedTitle = formatIndicatorDisplayName(displayName);

    const indicatorNameAttr = htmlAttr(indicator.name);
    const badgeUrl = `financials.html?indicator=${encodeURIComponent(indicator.name)}`;
    const gameWeek = Number(indicator.week);
    const hasGameWeek = Boolean(
        indicator.game_time_iso &&
        Number.isInteger(gameWeek) &&
        gameWeek >= 1 &&
        gameWeek <= 18
    );

    const badges = [
        (isNew && !indicator.game_time_iso) ? `<a href="${badgeUrl}" class="badge-link new-badge" data-indicator-name="${indicatorNameAttr}" data-sort-key="new" data-sort-value="1">New</a>` : '',
        (latestMonthTag && !indicator.game_time_iso && indicator.category !== 'Prediction Markets' && !(isEarningsCard && ec.suppressMonthBadge)) ? `<a href="${badgeUrl}" class="badge-link latest-month-badge" data-indicator-name="${indicatorNameAttr}" data-sort-key="month" data-sort-value="${htmlAttr(latestMonthTag)}">${HtmlUtils.escapeHtml(latestMonthTag)}</a>` : '',
    ].filter(Boolean).join('');
    const gameWeekAttr = hasGameWeek ? ` data-game-week="${gameWeek}"` : '';
        const gameDayChip = hasGameWeek && indicator.game_time_iso
            ? (() => {
                const d = new Date(indicator.game_time_iso);
                const w = d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short' });
                const t = d.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: true });
                return `<span class="game-day-chip${indicator.winner ? ' game-day-chip--final' : ''}"><span>${w} ${t.replace(/:00\\b/, '').replace(/\\s+/g, '')}</span></span>`;
              })()
            : '';
    const indicatorMetaHtml = updatedHtml ? `<div class="indicator-agency">${updatedHtml}</div>` : '';

    return `<div class="indicator${isEarningsCard ? ec.cardClass() : ''}${hasGameWeek ? ' nfl-card' : ''}" ${DATA_ATTRS.INDICATOR_NAME}="${indicatorNameAttr}"${gameWeekAttr}${accentStyle}>${gameDayChip}<div class="indicator-header"><div class="indicator-name" title="${nameTitle}">${formattedTitle}${badges}</div><div class="indicator-actions">${explanation ? `<button class="info-btn" aria-label="Toggle explanation for ${nameTitle}" aria-expanded="false" title="Why this matters"><svg class="info-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg></button>` : ''}<button class="chart-btn" title="View Interactive Chart" aria-label="View chart for ${nameTitle}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"></path><path d="M18 17V9"></path><path d="M13 17V5"></path><path d="M8 17v-3"></path></svg></button>${(hasHistory || indicator.category === 'Prediction Markets') ? `<button class="expand-toggle" aria-label="Toggle historical data for ${nameTitle}" aria-expanded="false"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button>` : ''}</div></div>${indicatorMetaHtml}${changeIndicators ? `<div class="change-indicators">${changeIndicators}</div>` : ''}<div class="indicator-content">${frontRowsHtml}${sparklineValues.length > 2 ? `<div class="sparkline-container"><canvas aria-hidden="true" data-sparkline='${htmlAttr(JSON.stringify(sparklineValues))}'></canvas></div>` : ''}${(hasHistory || indicator.category === 'Prediction Markets') ? `<div class="data-rows-container">${historyDataHtml}</div>` : ''}${explanationHtml}</div></div>`;
}
 


// --- Sparkline rendering (lightweight canvas-only, no Chart.js dependency) ---
function hexToRgb(color) {
    if (!color) return null;
    const value = color.trim();
    const named = { 'var(--logo-teal)': '44, 95, 90' };
    if (named[value]) return named[value];
    const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!hex) return null;
    let h = hex[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const int = parseInt(h, 16);
    return `${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}`;
}

function drawSparkline(canvas) {
    try {
        const values = JSON.parse(canvas.dataset.sparkline);
        if (!values || values.length < 3) return false;
        const container = canvas.parentElement;
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (!width || !height) return false;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const minVal = Math.min(...values), maxVal = Math.max(...values);
        const range = maxVal - minVal;
        const lineWidth = 1.5;
        const inset = lineWidth / 2;
        const innerW = width - inset * 2;
        const innerH = height - inset * 2;

        // Tint the trace with the card's accent so categories stay distinguishable.
        const cardStyle = getComputedStyle(container.closest('.indicator') || container);
        const accent = (cardStyle.getPropertyValue('--indicator-accent') || cardStyle.getPropertyValue('--category-accent')).trim();
        const rgb = hexToRgb(accent) || '44, 95, 90';

        // Create gradient fill
        const gradient = ctx.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, `rgba(${rgb}, 0.12)`);
        gradient.addColorStop(1, `rgba(${rgb}, 0)`);

        // Calculate points (edge-to-edge: only a half-line inset so the
        // stroke is flush with the card border instead of clipped)
        const points = values.map((val, i) => ({
            x: inset + (i / (values.length - 1)) * innerW,
            y: range > 0 ? inset + (1 - (val - minVal) / range) * innerH : inset + innerH / 2
        }));

        // Build a single smoothed path (shared by fill + stroke so the
        // shaded area never extends past the visible line)
        const tracePath = () => {
            ctx.moveTo(points[0].x, points[0].y);
            for (let i = 1; i < points.length; i++) {
                const xc = (points[i].x + points[i - 1].x) / 2;
                const yc = (points[i].y + points[i - 1].y) / 2;
                ctx.quadraticCurveTo(points[i - 1].x, points[i - 1].y, xc, yc);
            }
            ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
        };

        // Draw fill area (close the smoothed line down to the baseline)
        ctx.beginPath();
        tracePath();
        ctx.lineTo(points[points.length - 1].x, height);
        ctx.lineTo(points[0].x, height);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();

        // Draw line (same smoothed path)
        ctx.beginPath();
        tracePath();
        ctx.strokeStyle = `rgba(${rgb}, 0.18)`;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.stroke();
        return true;
    } catch (e) { /* skip broken sparklines */ return false; }
}

function renderSparklines() {
    const canvases = document.querySelectorAll('.sparkline-container canvas[data-sparkline]');
    const draw = canvas => {
        if (canvas._sparklineRendered) return true;
        const drawn = drawSparkline(canvas);
        canvas._sparklineRendered = drawn;
        return drawn;
    };

    if (!('IntersectionObserver' in window)) {
        canvases.forEach(draw);
        return;
    }

    /* Cards use content-visibility, so an off-screen card reports its
       contain-intrinsic-size. Wait until a card is on screen so the
       sparkline is drawn at its real size. */
    if (sparklineObserver) sparklineObserver.disconnect();
    sparklineObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            if (draw(entry.target)) sparklineObserver.unobserve(entry.target);
        });
    }, { rootMargin: '300px 0px' });

    canvases.forEach(canvas => {
        if (canvas._sparklineRendered) return;
        sparklineObserver.observe(canvas);
    });
}

let sparklineObserver = null;
let sparklineResizeTimer = null;
window.addEventListener('resize', () => {
    clearTimeout(sparklineResizeTimer);
    sparklineResizeTimer = setTimeout(() => {
        document.querySelectorAll('.sparkline-container canvas[data-sparkline]').forEach(canvas => {
            canvas._sparklineRendered = false;
        });
        renderSparklines();
    }, 200);
}, { passive: true });
