// Chart configuration and initialization

const ChartStrategies = (function () {
    'use strict';

    const registry = new Services.Registry('ChartStrategies');

    function isPackedSeriesValue(value) {
        return typeof value === 'string' && /[A-Za-z][A-Za-z\s]+:\s*[\d,.]+/.test(value) && value.includes('/');
    }

    function hasPackedSeriesData(indicator) {
        const yearKeys = Object.keys(indicator).filter(k => /^\d{4}$/.test(k));
        for (const year of yearKeys) {
            const yearData = indicator[year];
            if (!yearData || typeof yearData !== 'object') continue;
            for (const v of Object.values(yearData)) {
                if (isPackedSeriesValue(v)) return true;
            }
        }
        return false;
    }

    function detectChartType(indicator) {
        if (indicator.name === 'Trade Deficit' && indicator.imports && indicator.exports) return 'trade-deficit';
        if (indicator.name === 'Monthly Budget Deficit' && indicator.receipts && indicator.outlays) return 'budget-deficit';
        if (indicator.name === 'KY-04 Massie v. Gallrein') return 'political-poll';
        if (indicator.name === 'Strait of Hormuz Daily Transits') return 'hormuz';
        if (indicator.category === 'Prediction Markets' || indicator.bps_probabilities || indicator.yes_probability || indicator.candidates) return 'prediction-market';
        if (indicator.probabilities && typeof indicator.probabilities === 'object' && Object.keys(indicator.probabilities).length > 1) return 'prediction-market';
        if (indicator.category === 'Earnings' && indicator.recentEarnings && indicator.recentEarnings.length > 0) return 'earnings';
        if (hasPackedSeriesData(indicator)) return 'packed-series';
        return 'line';
    }

    return { registry, detectChartType };
})();


let chartOverlayTimeout;
let currentChartIndicatorName = null;
let currentChartFullConfig = null;

const crosshairPlugin = {
    id: 'crosshair',
    afterDraw(chart) {
        const tooltip = chart.tooltip;
        if (!tooltip || !tooltip.opacity) return;

        const ctx = chart.ctx;
        const x = tooltip.caretX;
        const topY = chart.scales.y.top;
        const bottomY = chart.scales.y.bottom;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.lineTo(x, bottomY);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(44, 95, 90, 0.3)';
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.restore();
    }
};

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.chart-overlay.show').forEach(overlay => {
            hideChartOverlay(overlay);
        });
    }
});

// --- Chart Lazy Loading with IntersectionObserver ---

const chartObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            const overlay = entry.target.closest('.chart-overlay');
            if (overlay && !overlay._chartLoaded) {
                const indicator = overlay.closest('.indicator');
                const indicatorName = indicator?.getAttribute('data-indicator-name');
                if (indicatorName) {
                    loadChartInOverlay(indicator, indicatorName, overlay);
                    overlay._chartLoaded = true;
                }
            }
        }
    });
}, { rootMargin: '50px', threshold: 0.1 });

// --- Overlay Management ---

function showChartOverlay(indicator, indicatorName, overlay) {
    document.querySelectorAll('.chart-overlay.show').forEach(otherOverlay => { if (otherOverlay !== overlay) hideChartOverlay(otherOverlay); });
    // Remember the chart button so focus can return to it on close.
    overlay._returnFocusTo = indicator.querySelector('.chart-btn') || document.activeElement;
    if (!overlay.open) overlay.show();
    overlay.classList.add('show');
    overlay.querySelector('.chart-overlay-close')?.focus();
    currentChartIndicatorName = indicatorName;
    
    // Use IntersectionObserver for lazy loading
    const canvasContainer = overlay.querySelector('.chart-overlay-body');
    if (canvasContainer) {
        chartObserver.observe(canvasContainer);
    }
    
    // Fallback: load immediately if observer doesn't trigger quickly
    setTimeout(() => {
        if (!overlay._chartLoaded) {
            loadChartInOverlay(indicator, indicatorName, overlay);
            overlay._chartLoaded = true;
        }
    }, 100);
}

function hideChartOverlay(overlay) {
    overlay.classList.remove('show');
    if (overlay.open) overlay.close();
    const returnTo = overlay._returnFocusTo;
    if (returnTo && returnTo.isConnected) returnTo.focus();
    const canvasContainer = overlay.querySelector('.chart-overlay-body');
    if (canvasContainer) {
        chartObserver.unobserve(canvasContainer);
    }
    if (overlay._chartInstance) { overlay._chartInstance.destroy(); overlay._chartInstance = null; }
    overlay._chartLoaded = false;
}

function toggleChartOverlay(indicator, indicatorName) {
    let overlay = indicator.querySelector('.chart-overlay');
    if (overlay) {
        if (overlay.classList.contains('show')) hideChartOverlay(overlay); else showChartOverlay(indicator, indicatorName, overlay);
    } else {
        createChartOverlay(indicator, indicatorName);
    }
}

function createChartOverlay(indicator, indicatorName) {
    // A real <dialog>, but shown non-modally (show(), not showModal()) so
    // it stays sized/positioned inside its card as designed. Focus is
    // moved in on open, trapped while open, and returned on close.
    const overlay = document.createElement('dialog');
    overlay.className = 'chart-overlay';
    overlay.setAttribute('aria-label', 'Chart for ' + indicatorName);
    overlay.innerHTML = `<div class="chart-overlay-range-picker" id="chartRangePicker"><button class="range-btn" data-range="3">3M</button><button class="range-btn" data-range="6">6M</button><button class="range-btn active" data-range="12">1Y</button><button class="range-btn" data-range="60">5Y</button><button class="chart-overlay-close" aria-label="Close chart">&times;</button></div><div class="chart-overlay-body"><div class="chart-overlay-loading"><div class="chart-overlay-loading-spinner"></div><span>Loading chart...</span></div></div>`;
    indicator.appendChild(overlay);
    const closeBtn = overlay.querySelector('.chart-overlay-close');
    closeBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); hideChartOverlay(overlay); });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) hideChartOverlay(overlay); });
    overlay.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        const focusable = Array.from(overlay.querySelectorAll('button, [href], input, [tabindex]:not([tabindex="-1"])'))
            .filter(el => !el.disabled);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    overlay.querySelectorAll('.range-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            overlay.querySelectorAll('.range-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            if (overlay._chartInstance) { overlay._chartInstance.destroy(); overlay._chartInstance = null; }
            const fullConfig = getChartConfig(indicatorName, window.financialData.indices);
            const slicedConfig = sliceChartDataByRange(fullConfig, btn.dataset.range);
            const body = overlay.querySelector('.chart-overlay-body');
            body.innerHTML = '';
            const canvas = document.createElement('canvas');
            canvas.className = 'chart-overlay-canvas';
            canvas.setAttribute('aria-label', 'Chart for ' + indicatorName);
            canvas.id = `overlay-${indicatorName.replace(/\s+/g, '-').toLowerCase()}-chart-${Date.now()}`;
            body.appendChild(canvas);
            const chartInstance = initializeChartInOverlay(slicedConfig, canvas);
            if (chartInstance) overlay._chartInstance = chartInstance;
        });
    });

    showChartOverlay(indicator, indicatorName, overlay);
}

async function loadChartInOverlay(indicator, indicatorName, overlay) {
    const body = overlay.querySelector('.chart-overlay-body');
    try {
        // Load Chart.js on-demand if not already present
        if (typeof Chart === 'undefined') {
            await Services.loadExternalModule('https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js', 'sha384-9nhczxUqK87bcKHh20fSQcTGD4qq5GhayNYSYWqwBkINBhOfQLg/P5HG5lF1urn4');
            // Wait for the script to execute and set up the global
            await new Promise(resolve => {
                const checkInterval = setInterval(() => {
                    if (typeof Chart !== 'undefined') {
                        clearInterval(checkInterval);
                        resolve();
                    }
                }, 50);
                // Timeout after 5 seconds
                setTimeout(() => {
                    clearInterval(checkInterval);
                    resolve();
                }, 5000);
            });
        }
        if (typeof Chart === 'undefined') {
            console.error('Chart.js still undefined after loading');
            showOverlayError(body, 'Chart.js failed to load');
            return;
        }
        if (!window.financialData || !window.financialData.indices) { showOverlayError(body, 'Financial data not loaded'); return; }
        const chartConfig = getChartConfig(indicatorName, window.financialData.indices);
        if (chartConfig && chartConfig.data) {
            const loading = body.querySelector('.chart-overlay-loading');
            if (loading) loading.remove();
            const existingCanvas = body.querySelector('canvas');
            if (existingCanvas) {
                const existingChartId = existingCanvas.id + 'Chart';
                if (window[existingChartId]) { window[existingChartId].destroy(); window[existingChartId] = null; }
                existingCanvas.remove();
            }
            const activeBtn = overlay.querySelector('.range-btn.active');
            const defaultRange = activeBtn ? activeBtn.dataset.range : '12';
            const slicedConfig = sliceChartDataByRange(chartConfig, defaultRange);
            const canvas = document.createElement('canvas');
            canvas.className = 'chart-overlay-canvas';
            canvas.setAttribute('aria-label', 'Chart for ' + indicatorName);
            canvas.id = `overlay-${indicatorName.replace(/\s+/g, '-').toLowerCase()}-chart`;
            body.appendChild(canvas);
            const chartInstance = initializeChartInOverlay(slicedConfig, canvas);
            if (chartInstance) overlay._chartInstance = chartInstance;
        } else {
            showOverlayError(body, 'Chart data not available');
        }
    } catch (error) {
        console.error('Error loading chart in overlay:', error);
        showOverlayError(body, 'Error loading chart');
    }
}

function showOverlayError(body, message) {
    const loading = body.querySelector('.chart-overlay-loading');
    if (loading) loading.remove();
    body.innerHTML = `
        <div class="chart-overlay-error">
            <div class="chart-overlay-error-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 19h16"></path>
                    <path d="M7 16V9"></path>
                    <path d="M12 16V5"></path>
                    <path d="M17 16v-7"></path>
                </svg>
            </div>
            <p>${message}</p>
        </div>
    `;
}

// --- Chart Initialization ---

function initializeChartInOverlay(chartConfig, canvas) {
    if (!chartConfig.data) return null;
    const ctx = canvas.getContext('2d');
    if (window[canvas.id + 'Chart']) window[canvas.id + 'Chart'].destroy();

    const isBar = chartConfig.type === 'chartjs-bar';
    const isMixedChart = chartConfig.type === 'chartjs-mixed';
    const chartType = isBar ? 'bar' : isMixedChart ? 'bar' : 'line';
    const scales = isBar ? buildBarScales() : buildOverlayScales(isMixedChart);
    const plugins = isBar ? buildBarPlugins(chartConfig) : buildOverlayPlugins(isMixedChart, chartConfig);

    const chartInstance = new Chart(ctx, {
        type: chartType,
        data: chartConfig.data,
        plugins: isBar ? [] : [crosshairPlugin],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: 0, autoPadding: false },
            animation: { duration: 600, easing: 'easeInOutQuart' },
            plugins,
            scales,
            interaction: { mode: 'nearest', axis: 'x', intersect: false }
        }
    });
    window[canvas.id + 'Chart'] = chartInstance;
    return chartInstance;
}

function buildBarScales() {
    return {
        x: { display: true, grid: { display: false }, ticks: { font: { size: 10 }, color: 'rgba(150,150,150,0.8)' } },
        y: { display: true, beginAtZero: true, max: 100, grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { display: false } }
    };
}

function buildBarPlugins(chartConfig) {
    return {
        legend: { display: false },
        tooltip: {
            callbacks: {
                label: (ctx) => `${ctx.parsed.y}%`
            }
        }
    };
}

function buildOverlayScales(isMixedChart) {
    const scales = { x: { display: true, grid: { display: false, drawBorder: false }, ticks: { display: true, font: { size: 9 }, color: 'rgba(0, 0, 0, 0.4)', maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } } };
    if (isMixedChart) {
        scales.y = { display: true, beginAtZero: false, grid: { color: 'rgba(0, 0, 0, 0.03)', drawBorder: false }, ticks: { display: false }, position: 'left', title: { display: false } };
        scales.y1 = { display: true, beginAtZero: false, grid: { display: false }, ticks: { display: false }, position: 'right', title: { display: false } };
    } else {
        scales.y = { display: true, beginAtZero: false, grid: { color: 'rgba(0, 0, 0, 0.03)', drawBorder: false }, ticks: { display: false }, position: 'right' };
    }
    return scales;
}

function buildOverlayPlugins(isMixedChart, chartConfig) {
    const datasetCount = chartConfig?.data?.datasets?.length || 0;
    const showLegend = isMixedChart || datasetCount > 1;
    return {
        legend: { display: showLegend, position: 'bottom', align: 'center', labels: { font: { size: isMixedChart ? 9 : 10 }, padding: isMixedChart ? 6 : 12, boxWidth: isMixedChart ? 10 : 14, useBorderRadius: true, borderRadius: 4 } },
        title: { display: false },
        tooltip: { mode: 'index', intersect: false, backgroundColor: 'rgba(0, 0, 0, 0.8)', titleColor: '#fff', bodyColor: '#fff', borderColor: '#2C5F5A', borderWidth: 1, padding: 10, titleFont: { size: 11 }, bodyFont: { size: 11 }, boxPadding: 5, callbacks: { title: function (context) { return context.length > 0 ? context[0].label : ''; }, label: function (context) { if (context.parsed.y !== null) { const formatted = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(context.parsed.y); return showLegend ? `${context.dataset.label}: ${formatted}` : formatted; } return ''; } } },
        crosshair: false
    };
}

// --- Chart Data Slicing ---

function sliceChartDataByRange(config, months) {
    if (!config || !config.data || months === 'all') return config;
    const count = parseInt(months);
    if (isNaN(count)) return config;
    const slicedConfig = JSON.parse(JSON.stringify(config));
    if (config._dateLabels && config._dateLabels.length > 0) {
        const now = new Date();
        const cutoff = new Date(now.getFullYear(), now.getMonth() - count, 1);
        const filteredIndices = [];
        config._dateLabels.forEach((d, i) => {
            const date = new Date(d + 'T00:00:00Z');
            if (date >= cutoff) filteredIndices.push(i);
        });
        slicedConfig.data.labels = filteredIndices.map(i => config.data.labels[i]);
        slicedConfig.data.datasets.forEach(ds => { ds.data = filteredIndices.map(i => ds.data[i]); });
        slicedConfig._dateLabels = filteredIndices.map(i => config._dateLabels[i]);
    } else {
        const totalPoints = slicedConfig.data.labels.length;
        const startIndex = Math.max(0, totalPoints - count);
        slicedConfig.data.labels = slicedConfig.data.labels.slice(startIndex);
        slicedConfig.data.datasets.forEach(ds => { ds.data = ds.data.slice(startIndex); if (ds.backgroundColor && Array.isArray(ds.backgroundColor)) ds.backgroundColor = ds.backgroundColor.slice(startIndex); });
    }
    return slicedConfig;
}

// --- Chart Config Resolver ---

function getChartConfig(indicatorName, indices) {
    const indicatorData = indices.find(item => item.name.trim().toLowerCase() === indicatorName.trim().toLowerCase());
    if (!indicatorData) return null;
    const chartType = ChartStrategies.detectChartType(indicatorData);
    return ChartStrategies.registry.resolve(chartType, indicatorName, indicatorData);
}

// --- Standard Line Chart Strategy ---

function buildStandardLineChartConfig(indicatorName, indicatorData) {
    const yearKeys = Object.keys(indicatorData).filter(key => /^\d{4}$/.test(key)).map(key => parseInt(key)).sort((a, b) => b - a);
    const labels = [], values = [], dataMap = {};
    const currentYear = new Date().getFullYear();

    // Legacy flat months represent prior-year data.
    MONTHS.forEach((month, index) => {
        const value = indicatorData[month];
        if (isValidData(value)) {
            const numValue = extractNumericValue(value);
            if (numValue !== null) dataMap[`${null}-${index}`] = { month, label: MONTH_LABELS[index], value: numValue, monthIndex: index, year: null };
        }
    });
    // Per-year: use quarterly keys (q1-q4) when a year has them, otherwise
    // monthly keys, so an indicator can mix annual history with quarterly data.
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const QUARTER_LABELS = ['Q1', 'Q2', 'Q3', 'Q4'];
    for (const year of yearKeys) {
        const yearData = indicatorData[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            QUARTERS.forEach((quarter, index) => {
                const value = yearData[quarter];
                if (isValidData(value)) {
                    const numValue = extractNumericValue(value);
                    if (numValue !== null) {
                        const label = year === currentYear ? QUARTER_LABELS[index] : `${year} ${QUARTER_LABELS[index]}`;
                        dataMap[`${year}-${index}`] = { quarter, label, value: numValue, quarterIndex: index, year };
                    }
                }
            });
        } else {
            MONTHS.forEach((month, index) => {
                const value = yearData[month];
                if (isValidData(value)) {
                    const numValue = extractNumericValue(value);
                    if (numValue !== null) {
                        const label = year === currentYear ? MONTH_LABELS[index] : `${year} ${MONTH_LABELS[index]}`;
                        dataMap[`${year}-${index}`] = { month, label, value: numValue, monthIndex: index, year };
                    }
                }
            });
        }
    }

    const sortedData = Object.values(dataMap).sort((a, b) => {
        if (a.year !== b.year) {
            const yearA = a.year !== null ? a.year : 2025;
            const yearB = b.year !== null ? b.year : 2025;
            return yearA - yearB;
        }
        const indexA = a.monthIndex !== undefined ? a.monthIndex : a.quarterIndex;
        const indexB = b.monthIndex !== undefined ? b.monthIndex : b.quarterIndex;
        return indexA - indexB;
    });
    sortedData.forEach(item => { labels.push(item.label); values.push(item.value); });
    return { type: 'chartjs', data: { labels, datasets: [{ label: indicatorName, data: values, borderColor: '#2C5F5A', backgroundColor: 'rgba(44, 95, 90, 0.1)', tension: 0.4, fill: true, pointBackgroundColor: '#2C5F5A', pointBorderColor: '#fff', pointBorderWidth: 1.5, pointRadius: 3, pointHoverRadius: 5 }] } };
}

// --- Trade Deficit Chart Strategy ---

function buildTradeDeficitChartConfig(indicatorName, indicatorData) {
    const importValues = [], exportValues = [], deficitValues = [], labels = [];
    const yearKeys = Object.keys(indicatorData).filter(key => /^\d{4}$/.test(key)).map(key => parseInt(key)).sort((a, b) => b - a);
    const yearNestedPoints = [];
    for (const year of yearKeys) {
        const yearData = indicatorData[year];
        if (!yearData || typeof yearData !== 'object') continue;
        const importsYear = indicatorData.imports[year], exportsYear = indicatorData.exports[year];
        if (!importsYear || !exportsYear) continue;
        MONTHS.forEach((month, index) => {
            const importValue = importsYear[month], exportValue = exportsYear[month], deficitValue = yearData[month];
            if (isValidData(importValue) && isValidData(exportValue) && isValidData(deficitValue)) {
                const numImport = extractNumericValue(importValue), numExport = extractNumericValue(exportValue), numDeficit = extractNumericValue(deficitValue);
                if (numImport !== null && numExport !== null && numDeficit !== null) yearNestedPoints.push({ year, monthIndex: index, label: MONTH_LABELS[index], numImport, numExport, numDeficit });
            }
        });
    }
    yearNestedPoints.sort((a, b) => a.year !== b.year ? b.year - a.year : b.monthIndex - a.monthIndex);
    yearNestedPoints.slice(0, 12).reverse().forEach(p => { labels.push(p.label); importValues.push(p.numImport); exportValues.push(p.numExport); deficitValues.push(Math.abs(p.numDeficit)); });
    return { type: 'chartjs-mixed', data: { labels, datasets: [{ label: 'Imports', data: importValues, type: 'bar', backgroundColor: 'rgba(255, 107, 107, 0.7)', borderColor: '#FF6B6B', borderWidth: 1, yAxisID: 'y' }, { label: 'Exports', data: exportValues, type: 'bar', backgroundColor: 'rgba(81, 207, 102, 0.7)', borderColor: '#51CF66', borderWidth: 1, yAxisID: 'y' }, { label: 'Deficit', data: deficitValues, type: 'line', borderColor: '#2C5F5A', backgroundColor: 'transparent', borderWidth: 2.5, tension: 0.4, fill: false, yAxisID: 'y1', pointBackgroundColor: '#2C5F5A', pointBorderColor: '#fff', pointBorderWidth: 1.5, pointRadius: 4 }] } };
}

function buildBudgetDeficitChartConfig(indicatorName, indicatorData) {
    const receiptValues = [], outlayValues = [], deficitValues = [], labels = [];
    const yearKeys = Object.keys(indicatorData).filter(key => /^\d{4}$/.test(key)).map(key => parseInt(key)).sort((a, b) => b - a);
    MONTHS.forEach((month, index) => {
        const receiptValue = indicatorData.receipts[month], outlayValue = indicatorData.outlays[month], deficitValue = indicatorData[month];
        if (isValidData(receiptValue) && isValidData(outlayValue) && isValidData(deficitValue)) {
            const numReceipt = extractNumericValue(receiptValue), numOutlay = extractNumericValue(outlayValue), numDeficit = extractNumericValue(deficitValue);
            if (numReceipt !== null && numOutlay !== null && numDeficit !== null) { labels.push(MONTH_LABELS[index]); receiptValues.push(numReceipt); outlayValues.push(numOutlay); deficitValues.push(numDeficit); }
        }
    });
    const yearNestedPoints = [];
    for (const year of yearKeys) {
        const yearData = indicatorData[year];
        if (!yearData || typeof yearData !== 'object') continue;
        const receiptsYear = indicatorData.receipts[year], outlaysYear = indicatorData.outlays[year];
        if (!receiptsYear || !outlaysYear) continue;
        MONTHS.forEach((month, index) => {
            const receiptValue = receiptsYear[month], outlayValue = outlaysYear[month], deficitValue = yearData[month];
            if (isValidData(receiptValue) && isValidData(outlayValue) && isValidData(deficitValue)) {
                const numReceipt = extractNumericValue(receiptValue), numOutlay = extractNumericValue(outlayValue), numDeficit = extractNumericValue(deficitValue);
                if (numReceipt !== null && numOutlay !== null && numDeficit !== null) yearNestedPoints.push({ year, monthIndex: index, label: MONTH_LABELS[index], numReceipt, numOutlay, numDeficit });
            }
        });
    }
    yearNestedPoints.sort((a, b) => a.year !== b.year ? b.year - a.year : b.monthIndex - a.monthIndex);
    yearNestedPoints.slice(0, 2).reverse().forEach(p => { labels.push(p.label); receiptValues.push(p.numReceipt); outlayValues.push(p.numOutlay); deficitValues.push(p.numDeficit); });
    return { type: 'chartjs-mixed', data: { labels, datasets: [{ label: 'Receipts', data: receiptValues, type: 'bar', backgroundColor: 'rgba(81, 207, 102, 0.7)', borderColor: '#51CF66', borderWidth: 1, yAxisID: 'y' }, { label: 'Outlays', data: outlayValues, type: 'bar', backgroundColor: 'rgba(255, 107, 107, 0.7)', borderColor: '#FF6B6B', borderWidth: 1, yAxisID: 'y' }, { label: 'Deficit/Surplus', data: deficitValues, type: 'line', borderColor: '#2C5F5A', backgroundColor: 'rgba(44, 95, 90, 0.2)', borderWidth: 2.5, tension: 0.4, fill: 'origin', yAxisID: 'y1', pointBackgroundColor: '#2C5F5A', pointBorderColor: '#fff', pointBorderWidth: 1.5, pointRadius: 4 }] }, options: { scales: { y1: { type: 'linear', position: 'right', beginAtZero: false, grid: { color: 'rgba(0, 0, 0, 0.1)' }, ticks: { callback: function(value) { return value >= 0 ? '+' + value : value; } } } }, plugins: { legend: { display: true }, tooltip: { callbacks: { label: function(context) { const val = context.raw; return context.dataset.label + ': ' + (val >= 0 ? '+$' + val + 'M' : '-$' + Math.abs(val) + 'M'); } } }, chartAreaBorder: { borderColor: 'rgba(0, 0, 0, 0.3)', borderWidth: 1 } } } };
}

function buildPredictionMarketChartConfig(indicatorName, indicatorData) {
    // Time-series probability data — render as a line chart over dates
    const probabilities = indicatorData.probabilities || indicatorData.propabilities;
    if (probabilities && typeof probabilities === 'object') {
        const sorted = Object.entries(probabilities)
            .filter(([, v]) => v && v.yes !== undefined)
            .sort(([a], [b]) => new Date(a) - new Date(b));
        if (sorted.length > 1) {
            const labels = sorted.map(([date]) =>
                new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
            );
            const yesValues = sorted.map(([, v]) => parseFloat(v.yes));
            const noValues = sorted.map(([, v]) => parseFloat(v.no));
            const dateLabels = sorted.map(([date]) => date);
            return {
                type: 'chartjs-mixed',
                data: {
                    labels,
                    datasets: [
                        { label: 'Yes', data: yesValues, type: 'line', borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 },
                        { label: 'No', data: noValues, type: 'line', borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 }
                    ]
                },
                _dateLabels: dateLabels
            };
        }

        // Handle party-based time-series data (e.g., Democratic Party vs Republican Party)
        const partySorted = Object.entries(probabilities)
            .filter(([, v]) => v && (v['Democratic Party'] !== undefined || v['Republican Party'] !== undefined))
            .sort(([a], [b]) => new Date(a) - new Date(b));
        if (partySorted.length > 1) {
            const labels = partySorted.map(([date]) =>
                new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
            );
            const demValues = partySorted.map(([, v]) => parseFloat(v['Democratic Party']));
            const gopValues = partySorted.map(([, v]) => parseFloat(v['Republican Party']));
            const dateLabels = partySorted.map(([date]) => date);
            return {
                type: 'chartjs-mixed',
                data: {
                    labels,
                    datasets: [
                        { label: 'Democratic Party', data: demValues, type: 'line', borderColor: '#3498db', backgroundColor: 'rgba(52,152,219,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 },
                        { label: 'Republican Party', data: gopValues, type: 'line', borderColor: '#e74c3c', backgroundColor: 'rgba(231,76,60,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 }
                    ]
                },
                _dateLabels: dateLabels
            };
        }
    }

        // Handle FOMC rate decision time-series data
        const fomcSorted = probabilities ? Object.entries(probabilities)
            .filter(([, v]) => v && v.rate_hold_odds !== undefined)
            .sort(([a], [b]) => new Date(a) - new Date(b)) : [];
        if (fomcSorted.length > 1) {
            const labels = fomcSorted.map(([date]) =>
                new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
            );
            const holdValues = fomcSorted.map(([, v]) => parseFloat(String(v.rate_hold_odds).replace(/[^0-9.-]/g, '')));
            const hikeValues = fomcSorted.map(([, v]) => parseFloat(String(v.rate_hike_odds).replace(/[^0-9.-]/g, '')));
            const cutValues = fomcSorted.map(([, v]) => parseFloat(String(v.rate_cut_odds).replace(/[^0-9.-]/g, '')));
            const dateLabels = fomcSorted.map(([date]) => date);
            return {
                type: 'chartjs-mixed',
                data: {
                    labels,
                    datasets: [
                        { label: 'Hold', data: holdValues, type: 'line', borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 },
                        { label: 'Hike', data: hikeValues, type: 'line', borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 },
                        { label: 'Cut', data: cutValues, type: 'line', borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 }
                    ]
                },
                _dateLabels: dateLabels
            };
         }

        // Handle NFL/sports win-odds time-series data
        const sportsSorted = probabilities ? Object.entries(probabilities)
            .filter(([, v]) => v && typeof v === 'object' && Object.keys(v).some(k => k.endsWith('_win_odds')))
            .sort(([a], [b]) => new Date(a) - new Date(b)) : [];
        if (sportsSorted.length > 1) {
            const allWinOddsKeys = [...new Set(sportsSorted.flatMap(([, v]) => Object.keys(v).filter(k => k.endsWith('_win_odds'))))];
            const labels = sportsSorted.map(([date]) =>
                new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
            );
            const dateLabels = sportsSorted.map(([date]) => date);
            const teamColors = window.DataUtils?.TEAM_COLORS || {
                'ARI': '#97233F', 'ATL': '#A71930', 'BAL': '#241773', 'CHI': '#0B162A',
                'CIN': '#FB4F14', 'DAL': '#003594', 'DEN': '#FB4F14', 'HOU': '#03202F',
                'IND': '#002C5F', 'JAX': '#006778', 'KC': '#E31837',                 'LAC': '#0080C6',
                'LAR': '#003594', 'LA': '#003594', 'MIA': '#008E97', 'NE': '#002244', 'NO': '#D3BC8D',
                'NYG': '#0B2265', 'NYJ': '#125740', 'PHI': '#004C54', 'PIT': '#FFB612',
                'SF': '#AA0000', 'TB': '#D50A0A', 'TEN': '#4B925E', 'WAS': '#5A1414',
                'CAR': '#0085CA', 'GB': '#203731', 'LV': '#000000', 'SEA': '#002244'
            };
            const datasets = allWinOddsKeys.map(key => {
                const teamAbbr = key.replace('_win_odds', '');
                const color = teamColors[teamAbbr] || '#2C5F5A';
                return {
                    label: teamAbbr,
                    data: sportsSorted.map(([, v]) => {
                        const val = v[key];
                        return val ? parseFloat(String(val).replace(/[^0-9.-]/g, '')) : null;
                    }),
                    type: 'line',
                    borderColor: color,
                    backgroundColor: color + '20',
                    borderWidth: 2.5,
                    tension: 0.4,
                    fill: false,
                    pointRadius: 3,
                    pointHoverRadius: 5,
                    pointBackgroundColor: color,
                    pointBorderColor: '#fff',
                    pointBorderWidth: 1.5
                };
            });
            return {
                type: 'chartjs-mixed',
                data: { labels, datasets },
                _dateLabels: dateLabels
            };
        }

        // Handle generic multi-key probability time series (e.g., outcome-based markets like "Will Trump be impeached?")
        const genericSorted = probabilities ? Object.entries(probabilities)
            .filter(([, v]) => v && typeof v === 'object' && !v.yes && !v.no && !v['Democratic Party'] && !v['Republican Party'] && !v.rate_hold_odds)
            .sort(([a], [b]) => new Date(a) - new Date(b)) : [];
        if (genericSorted.length > 1) {
            const allKeys = [...new Set(genericSorted.flatMap(([, v]) => Object.keys(v)))];
            const outcomeKeys = allKeys.filter(k => !['yes', 'no', 'Democratic Party', 'Republican Party'].includes(k) && !k.startsWith('rate_'));
            if (outcomeKeys.length > 0) {
                const labels = genericSorted.map(([date]) =>
                    new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
                );
                const dateLabels = genericSorted.map(([date]) => date);
                const datasetColors = [
                    { border: '#3498db', bg: 'rgba(52,152,219,0.1)' },
                    { border: '#e74c3c', bg: 'rgba(231,76,60,0.1)' },
                    { border: '#22c55e', bg: 'rgba(34,197,94,0.1)' },
                    { border: '#f59e0b', bg: 'rgba(245,158,11,0.1)' },
                    { border: '#8b5cf6', bg: 'rgba(139,92,246,0.1)' }
                ];
                const datasets = outcomeKeys.map((key, i) => {
                    const colors = datasetColors[i % datasetColors.length];
                    return {
                        label: key,
                        data: genericSorted.map(([, v]) => v[key] !== undefined ? parseFloat(String(v[key]).replace(/[^0-9.-]/g, '')) : null),
                        type: 'line',
                        borderColor: colors.border,
                        backgroundColor: colors.bg,
                        borderWidth: 2.5,
                        tension: 0.4,
                        fill: true,
                        pointRadius: 3,
                        pointHoverRadius: 5
                    };
                });
                return {
                    type: 'chartjs-mixed',
                    data: { labels, datasets },
                    _dateLabels: dateLabels
                };
            }
        }

    // Snapshot / static probability — render as a bar chart
    const labels = [], values = [], colors = [];
    if (indicatorData.bps_probabilities) {
        Object.entries(indicatorData.bps_probabilities).forEach(([key, val]) => {
            labels.push(key); values.push(parseFloat(val)); colors.push('#2C5F5A');
        });
    } else if (indicatorData.candidates && typeof indicatorData.candidates === 'object') {
        Object.entries(indicatorData.candidates).forEach(([name, prob]) => {
            const val = parseFloat(String(prob).replace(/[^0-9.-]/g, ''));
            if (!isNaN(val)) { labels.push(name); values.push(val); colors.push('#2C5F5A'); }
        });
    } else if (indicatorData.yes_probability && indicatorData.no_probability) {
        labels.push('Yes', 'No');
        values.push(parseFloat(String(indicatorData.yes_probability).replace(/[^0-9.-]/g, '')));
        values.push(parseFloat(String(indicatorData.no_probability).replace(/[^0-9.-]/g, '')));
        colors.push('#22c55e', '#ef4444');
    } else if (probabilities && typeof probabilities === 'object') {
        // Handle party-based static data (e.g., Democratic Party vs Republican Party)
        const latestDate = Object.keys(probabilities).sort((a, b) => new Date(b) - new Date(a))[0];
        if (latestDate && probabilities[latestDate]) {
            const latestData = probabilities[latestDate];
            if (latestData['Democratic Party'] !== undefined && latestData['Republican Party'] !== undefined) {
                labels.push('Democratic Party', 'Republican Party');
                values.push(parseFloat(latestData['Democratic Party']));
                values.push(parseFloat(latestData['Republican Party']));
                colors.push('#3498db', '#e74c3c');
            } else if (latestData.yes !== undefined && latestData.no !== undefined) {
                labels.push('Yes', 'No');
                values.push(parseFloat(String(latestData.yes).replace(/[^0-9.-]/g, '')));
                values.push(parseFloat(String(latestData.no).replace(/[^0-9.-]/g, '')));
                colors.push('#22c55e', '#ef4444');
            } else {
                // Generic fallback: render all outcome probabilities from the latest entry
                Object.entries(latestData).forEach(([key, val]) => {
                    if (!['yes', 'no', 'Democratic Party', 'Republican Party'].includes(key) && !key.startsWith('rate_')) {
                        const numVal = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
                        if (!isNaN(numVal)) {
                            labels.push(key);
                            values.push(numVal);
                            colors.push('#2C5F5A');
                        }
                    }
                });
            }
        }
    } else if (indicatorData.game_time_iso) {
        // NFL/sports game with flat win odds — render as a bar chart with team colors
        const winOddsKeys = Object.keys(indicatorData).filter(key => key.endsWith('_win_odds'));
        const teamColors = window.DataUtils?.TEAM_COLORS || {};
        const winner = indicatorData.winner || null;
        const borderColors = [];
        winOddsKeys.forEach(key => {
            const teamAbbr = key.replace('_win_odds', '');
            const prob = parseFloat(String(indicatorData[key]).replace(/[^0-9.-]/g, ''));
            if (!isNaN(prob)) {
                labels.push(teamAbbr);
                values.push(prob);
                colors.push(teamColors[teamAbbr] || '#2C5F5A');
                borderColors.push(teamAbbr === winner ? '#22c55e' : 'transparent');
            }
        });
        if (labels.length > 0) {
            return { type: 'chartjs-bar', data: { labels, datasets: [{ label: indicatorName, data: values, backgroundColor: colors, borderColor: borderColors, borderWidth: winner ? 3 : 0 }] } };
        }
    }
    return { type: 'chartjs-bar', data: { labels, datasets: [{ label: indicatorName, data: values, backgroundColor: colors }] } };
}

function buildPoliticalPollChartConfig(indicatorName, indicatorData) {
    const labels = [], candidate1Values = [], candidate2Values = [];
    if (indicatorData.probabilities && typeof indicatorData.probabilities === 'object') {
        const sortedDates = Object.keys(indicatorData.probabilities).sort((a, b) => new Date(a) - new Date(b));
        sortedDates.forEach(date => {
            const probs = indicatorData.probabilities[date], candidates = Object.entries(probs);
            if (candidates.length >= 2) {
                const dateLabel = new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
                labels.push(dateLabel);
                const [candidate1Name, candidate1Prob] = candidates[0], [candidate2Name, candidate2Prob] = candidates[1];
                const prob1 = parseFloat(String(candidate1Prob).replace(/[^0-9.-]/g, '')), prob2 = parseFloat(String(candidate2Prob).replace(/[^0-9.-]/g, ''));
                candidate1Values.push(prob1);
                candidate2Values.push(prob2);
            }
        });
    }
    return { type: 'chartjs-mixed', data: { labels, datasets: [{ label: 'Massie', data: candidate1Values, type: 'line', borderColor: '#3498db', backgroundColor: 'rgba(52, 152, 219, 0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointBackgroundColor: '#3498db', pointBorderColor: '#fff', pointBorderWidth: 1.5, pointRadius: 4, pointHoverRadius: 6 }, { label: 'Gallrein', data: candidate2Values, type: 'line', borderColor: '#e74c3c', backgroundColor: 'rgba(231, 76, 60, 0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointBackgroundColor: '#e74c3c', pointBorderColor: '#fff', pointBorderWidth: 1.5, pointRadius: 4, pointHoverRadius: 6 }] } };
}

function buildEarningsChartConfig(indicatorName, indicatorData) {
    const priceHistory = (indicatorData.priceHistory || []).filter(e => e && e.close != null && !isNaN(parseFloat(e.close)));
    if (priceHistory.length === 0) return null;
    const labels = priceHistory.map(e => {
        const d = new Date(e.date + 'T00:00:00Z');
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    });
    const dateLabels = priceHistory.map(e => e.date);
    const closeValues = priceHistory.map(e => parseFloat(e.close));
    const config = {
        type: 'line',
        data: {
            labels,
            datasets: [
                { label: 'Price', data: closeValues, borderColor: '#2C5F5A', backgroundColor: 'rgba(44, 95, 90, 0.1)', borderWidth: 2, fill: true, tension: 0.3, pointBackgroundColor: '#2C5F5A', pointBorderColor: '#fff', pointBorderWidth: 1.5, pointRadius: 3, pointHoverRadius: 5 }
            ]
        },
        _dateLabels: dateLabels
    };
    return config;
}

function buildHormuzChartConfig(indicatorName, indicatorData) {
    const probabilities = indicatorData.probabilities || indicatorData.propabilities;
    if (!probabilities || typeof probabilities !== 'object') return null;

    const sorted = Object.entries(probabilities)
        .filter(([, v]) => v && (v.Inbound !== undefined || v.Outbound !== undefined))
        .sort(([a], [b]) => new Date(a) - new Date(b));

    if (sorted.length < 2) return null;

    const labels = sorted.map(([date]) =>
        new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    );
    const inboundValues = sorted.map(([, v]) => parseFloat(v.Inbound) || 0);
    const outboundValues = sorted.map(([, v]) => parseFloat(v.Outbound) || 0);
    const dateLabels = sorted.map(([date]) => date);

    return {
        type: 'chartjs-mixed',
        data: {
            labels,
            datasets: [
                { label: 'Inbound', data: inboundValues, type: 'line', borderColor: '#3498db', backgroundColor: 'rgba(52,152,219,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 },
                { label: 'Outbound', data: outboundValues, type: 'line', borderColor: '#e74c3c', backgroundColor: 'rgba(231,76,60,0.1)', borderWidth: 2.5, tension: 0.4, fill: true, pointRadius: 3, pointHoverRadius: 5 }
            ]
        },
        _dateLabels: dateLabels
    };
}

function parsePackedSeriesValue(value) {
    if (typeof value !== 'string') return null;
    const parts = value.split('/').map(s => s.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    const entries = [];
    for (const part of parts) {
        const m = part.match(/^([^:]+):\s*([+-]?[\d,.]+)/);
        if (!m) return null;
        const num = parseFloat(m[2].replace(/,/g, ''));
        if (!Number.isFinite(num)) return null;
        entries.push({ label: m[1].trim(), value: num });
    }
    return entries.length >= 2 ? entries : null;
}

function buildPackedSeriesChartConfig(indicatorName, indicatorData) {
    const yearKeys = Object.keys(indicatorData).filter(key => /^\d{4}$/.test(key)).map(Number).sort((a, b) => b - a);
    const points = [];
    const seriesNames = [];

    for (const year of yearKeys) {
        const yearData = indicatorData[year];
        if (!yearData || typeof yearData !== 'object') continue;
        MONTHS.forEach((month, index) => {
            const parsed = parsePackedSeriesValue(yearData[month]);
            if (!parsed) return;
            parsed.forEach(p => { if (!seriesNames.includes(p.label)) seriesNames.push(p.label); });
            points.push({
                year,
                monthIndex: index,
                label: `${MONTH_LABELS[index]} '${String(year).slice(-2)}`,
                values: Object.fromEntries(parsed.map(p => [p.label, p.value]))
            });
        });
    }

    points.sort((a, b) => a.year !== b.year ? a.year - b.year : a.monthIndex - b.monthIndex);
    const labels = points.map(p => p.label);
    const dateLabels = points.map(p => `${p.year}-${String(p.monthIndex + 1).padStart(2, '0')}-01`);
    const colors = ['#2C5F5A', '#D97706', '#2563EB', '#DC2626', '#7C3AED', '#059669'];
    const datasets = seriesNames.map((name, i) => {
        const color = colors[i % colors.length];
        return {
            label: name,
            data: points.map(p => (Number.isFinite(p.values[name]) ? p.values[name] : null)),
            borderColor: color,
            backgroundColor: color + '1A',
            tension: 0.4,
            fill: false,
            pointBackgroundColor: color,
            pointBorderColor: '#fff',
            pointBorderWidth: 1.5,
            pointRadius: 3,
            pointHoverRadius: 5,
            spanGaps: true
        };
    });

    return { type: 'chartjs', data: { labels, datasets }, _dateLabels: dateLabels };
}

ChartStrategies.registry
    .register('line', buildStandardLineChartConfig)
    .register('trade-deficit', buildTradeDeficitChartConfig)
    .register('budget-deficit', buildBudgetDeficitChartConfig)
    .register('prediction-market', buildPredictionMarketChartConfig)
    .register('political-poll', buildPoliticalPollChartConfig)
    .register('chartjs-bar', buildPredictionMarketChartConfig)
    .register('earnings', buildEarningsChartConfig)
    .register('hormuz', buildHormuzChartConfig)
    .register('packed-series', buildPackedSeriesChartConfig);
