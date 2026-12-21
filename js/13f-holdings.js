// 13F Holdings functionality

let firmData = null;
let allHoldings = [];
let firmShortNames = [];
let previousData = {};
let firmHoldingsLoaded = new Set();
let firmHoldingsRequests = new Map();

async function load13FData() {
    try {
        const data = await Services.dataService.fetchJSON('json/13f-holdings.json');
        firmData = data.firms;
        allHoldings = Array.isArray(data.holdings) ? data.holdings : [];
        previousData = data.previous || {};
        firmShortNames = data.firms.map(f => f.shortName);
        firmHoldingsLoaded = new Set();
        firmHoldingsRequests = new Map();
        // Firms whose summary already carries every holding need no extra fetch.
        firmData.forEach((firm, pos) => {
            const actualIndex = firm.firmIndex !== undefined ? firm.firmIndex : pos;
            const summaryCount = allHoldings.filter(h => h.firmIndex === actualIndex).length;
            if (typeof firm.holdingCount === 'number' && summaryCount >= firm.holdingCount) {
                firmHoldingsLoaded.add(actualIndex);
            }
        });
        initializeFirmCards();
    } catch (error) {
        console.error('Could not load 13F holdings data:', error);
    }
}

function getBgColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim();
}

function hexToRgba(hex, alpha = 1) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getColorByValue(percentage) {
    if (percentage >= 8) {
        return '#E63946';
    } else if (percentage >= 5) {
        return '#FF8C42';
    } else if (percentage >= 3) {
        return '#FACC15';
    } else if (percentage >= 1.5) {
        return '#33AA66';
    } else {
        return '#3399CC';
    }
}
function getFilingDate(firmIdx) {
    // Extract filing date from firm data or use default
    if (firmData && firmData[firmIdx] && firmData[firmIdx].filingDate) {
        const parts = String(firmData[firmIdx].filingDate).split('-');
        const month = parseInt(parts[1], 10);
        const day = parseInt(parts[2], 10);
        if (!isNaN(month) && !isNaN(day)) {
            return month + '/' + day;
        }
    }
    // Default for older firms
    return '11/26';
}

function formatUpdatedDate(value) {
    const raw = String(value || '');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
        ? new Date(raw + 'T00:00:00')
        : new Date(raw);
    if (Number.isNaN(date.getTime())) return '';
    const iso = date.toISOString();
    const diff = Date.now() - date.getTime();
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const months = Math.floor(days / 30);
    const years = Math.floor(days / 365);
    let ago;
    if (seconds < 60) ago = 'just now';
    else if (minutes < 60) ago = minutes + 'm ago';
    else if (hours < 24) ago = hours + 'h ago';
    else if (days < 30) ago = days + 'd ago';
    else if (months < 12) ago = months + 'mo ago';
    else ago = years + 'y ago';
    return `<time class="indicator-date" datetime="${iso}" title="${iso}">${ago}</time>`;
}


function isETF(holding) {
    const name = holding.name.toUpperCase();
    
    const etfIssuers = [
        'ISHARES', 'VANGUARD', 'SPDR', 'INVESCO',
        'STRATEGIC TR', 'PROSHARES', 'VANECK', 'GLOBAL X', 'KRANESHARES',
        'SIMPLIFY', 'WISDOMTREE', 'TEUCRIUM', 'FIRST TR', 'ABERDEEN', 'ABRDN',
        'DIMENSIONAL', 'GRANITESHARES', 'INNOVATOR', 'STRIVE', 'MIDDAG',
        'PIMCO', 'STATE STR', 'EXCHANGE TRADED', 'SELECT SECTOR',
        'SERIES', 'FDS', 'FD VI', 'PORTFOLIO', 'T ROWE PRICE',
        'COLUMBIA ETF', 'COHEN & STEERS', 'YIELDMAX', 'BITWISE',
        'GRAYSCALE', 'COINSHARES', 'ARK', 'MIDDAG'
    ];
    if (etfIssuers.some(issuer => name.includes(issuer))) {
        return true;
    }
    
    const stockIndicators = ['INC', 'CORP', 'PLC', 'LTD', 'A S F', 'CO'];
    if (stockIndicators.some(indicator => name.includes(indicator))) {
        return false;
    }
    
    const etfKeywords = ['ETF', 'TRUST', 'FUND', 'INDEX', 'SPDR', 'ISHARES', 'VANGUARD', 'INVESCO', 'DIMENSIONAL'];
    if (etfKeywords.some(keyword => name.includes(keyword))) {
        return true;
    }
    
    return false;
}

function getPriorSnapshot(firmIdx) {
    if (!firmData || !firmData[firmIdx]) return null;
    const snapshot = previousData[firmData[firmIdx].name];
    return snapshot && snapshot.holdings ? snapshot : null;
}

function formatAum(value) {
    if (value >= 1e9) return '$' + (value / 1e9).toFixed(1) + 'B';
    if (value >= 1e6) return '$' + (value / 1e6).toFixed(1) + 'M';
    if (value >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
    return '$' + value.toFixed(0);
}

function formatShares(shares) {
    if (!shares) return '0';
    if (shares >= 1e9) return (shares / 1e9).toFixed(2) + 'B';
    if (shares >= 1e6) return (shares / 1e6).toFixed(1) + 'M';
    if (shares >= 1e3) return (shares / 1e3).toFixed(1) + 'K';
    return String(shares);
}

function linkifyText(text) {
    if (!text) return text;
    return text.replace(
        /(https?:\/\/[^\s<>"'()]+)/g,
        (url) => `<a href="${HtmlUtils.escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--category-accent); text-decoration:underline;">${HtmlUtils.escapeHtml(url)}</a>`
    );
}

function closeAllOwnershipExplanations() {
    document.querySelectorAll('.explanation-text-ownership').forEach(el => {
        el.style.display = 'none';
    });
    document.querySelectorAll('.info-btn-ownership.active').forEach(btn => {
        btn.classList.remove('active');
        btn.setAttribute('aria-expanded', 'false');
    });
}

// Quarter-over-quarter change for a single position.
function holdingChange(holding, priorSnapshot) {
    if (!priorSnapshot) return null;

    const priorKey = holding.cusip || holding.ticker;
    const prior = priorKey ? priorSnapshot.holdings[priorKey] : null;
    if (!prior) {
        return { label: 'NEW', className: 'change-new', title: 'New position this quarter' };
    }

    const valueChange = prior.value ? ((holding.value - prior.value) / prior.value) * 100 : null;
    const shareChange = prior.shares ? ((holding.shares - prior.shares) / prior.shares) * 100 : null;

    const shareText = shareChange === null
        ? 'position size unknown'
        : `Shares ${formatShares(prior.shares)} \u2192 ${formatShares(holding.shares)} (${shareChange > 0 ? '+' : ''}${shareChange.toFixed(1)}%)`;

    if (valueChange === null) {
        return { label: '\u2014', className: 'change-flat', title: shareText };
    }

    const rounded = Math.abs(valueChange) < 0.05 ? 0 : valueChange;
    const className = rounded > 0 ? 'change-positive' : rounded < 0 ? 'change-negative' : 'change-flat';
    const arrow = rounded > 0 ? '\u25b2' : rounded < 0 ? '\u25bc' : '\u2014';
    const label = rounded === 0 ? '\u2014' : `${arrow} ${Math.abs(rounded).toFixed(1)}%`;

    return { label, className, title: shareText };
}

function buildHoldingItem(holding, priorSnapshot, index) {
    const safeName = HtmlUtils.escapeHtml(holding.name);
    const safeTicker = HtmlUtils.escapeHtml(holding.ticker || '');
    const isValidLink = holding.link && typeof holding.link === 'string' && (holding.link.startsWith('https://') || holding.link.startsWith('http://'));
    const safeLink = isValidLink ? holding.link : 'https://www.perplexity.ai/finance/' + safeName;

    // Check if ticker is a CIK number (10 digits) or purely numeric
    const isCIK = /^\d{10}$/.test(holding.ticker) || /^\d+$/.test(holding.ticker);
    const displayTicker = isCIK ? '' : safeTicker;
    const displayText = isCIK ? safeName : displayTicker;
    const hasSeparateName = !isCIK && safeName !== displayTicker;

    const change = holdingChange(holding, priorSnapshot);
    const changeHtml = change
        ? `<span class="holding-change ${change.className}" title="${HtmlUtils.escapeHtml(change.title)}">${change.label}</span>`
        : '';

    const sourceBadge = holding.form4Update
        ? `<span class="holding-source" title="${HtmlUtils.escapeHtml(holding.form4Update.note || (holding.form4Update.source + ' ' + holding.form4Update.filingDate))}" style="font-size:0.65rem; color:var(--text-secondary); background:var(--bg-tertiary); border:1px solid var(--border-color); border-radius:4px; padding:1px 6px; margin-left:6px; white-space:nowrap;">${HtmlUtils.escapeHtml(holding.form4Update.source)} ${HtmlUtils.escapeHtml(holding.form4Update.filingDate)}</span>`
        : '';

    let shareDeltaHtml = '';
    if (holding.form4Update && priorSnapshot) {
        const priorKey = holding.cusip || holding.ticker;
        const prior = priorSnapshot.holdings[priorKey];
        if (prior && prior.shares && holding.shares) {
            const gained = holding.shares - prior.shares;
            if (gained > 0) {
                shareDeltaHtml = `<span class="holding-source" title="Shares increased from ${formatShares(prior.shares)} in the last 13F period" style="font-size:0.65rem; color:var(--text-secondary); background:var(--bg-tertiary); border:1px solid var(--border-color); border-radius:4px; padding:1px 6px; margin-left:6px; white-space:nowrap;">+${formatShares(gained)} shares vs last 13F</span>`;
            }
        }
    }

    const formattedValue = holding.value ? '$' + Number(holding.value).toLocaleString() : '';
    const pctTitle = formattedValue ? `${formattedValue} • ${holding.pct}%` : `${holding.pct}%`;

    return `
        <li class="holding-item" role="listitem" tabindex="0" data-holding-index="${index}" data-pct="${holding.pct}" data-value="${holding.value || 0}" data-name="${safeName.toLowerCase()}" data-is-etf="${isETF(holding)}" style="--pct-width: ${Math.min(holding.pct * 2, 100)}%; --pct-color: ${getColorByValue(holding.pct)};">
            <div class="holding-ticker"><a href="${safeLink}" target="_blank" rel="noopener noreferrer" title="Research ${safeName} on Perplexity Finance">${displayText}</a></div>
            ${hasSeparateName ? `<div class="holding-name" title="${safeName}">${safeName}</div>` : ''}
            ${changeHtml}${sourceBadge}${shareDeltaHtml}
            <div class="holding-pct" title="${pctTitle}">${holding.pct}%</div>
        </li>
    `;
}

function createFirmCardHTML(firmIdx, firmName, totalValue, firmHoldings, description, totalHoldingCount) {
    const holdingCount = typeof totalHoldingCount === 'number' ? totalHoldingCount : firmHoldings.length;
    const topPositions = firmHoldings.slice(0, 5);
    const concentrationPct = topPositions.reduce((sum, h) => sum + h.pct, 0);
    const priorSnapshot = getPriorSnapshot(firmIdx);

    let aumDelta = '';
    if (priorSnapshot && priorSnapshot.total) {
        const delta = ((totalValue - priorSnapshot.total) / priorSnapshot.total) * 100;
        const deltaClass = delta > 0 ? 'change-positive' : delta < 0 ? 'change-negative' : 'change-flat';
        const arrow = delta > 0 ? '\u25b2' : delta < 0 ? '\u25bc' : '\u2014';
        aumDelta = `<span class="firm-delta ${deltaClass}">${arrow} ${Math.abs(delta).toFixed(1)}%</span>`;
    }

    const period = firmData && firmData[firmIdx] ? firmData[firmIdx].period : null;
    const periodRow = period
        ? `<div style="display: flex; justify-content: space-between; gap: 12px; margin-bottom: 0;">
            <span style="color: var(--text-secondary); font-size: 0.8rem;">Period:</span>
            <span style="color: var(--text-primary); font-weight: 600; font-size: 0.8rem;">${HtmlUtils.escapeHtml(period)}</span>
        </div>`
        : '';

    const lastUpdated = firmData && firmData[firmIdx] ? firmData[firmIdx].lastUpdated : null;
    const updatedHtml = lastUpdated
        ? `<div class="indicator-agency">Updated <span class="indicator-date">${formatUpdatedDate(lastUpdated)}</span></div>`
        : '';

    const ownershipInfoBtn = `<button class="info-btn info-btn-ownership" data-firm="${firmIdx}" title="How institutional ownership is reported" aria-label="Show institutional ownership details" aria-expanded="false"><svg class="info-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg></button>`;
    const ownershipExplanation = firmName === 'BERKSHIRE' ? '' : `<div class="explanation-text explanation-text-ownership" data-firm="${firmIdx}" style="display:none;">
        ${description ? `<div class="explanation-body"><div class="explanation-header">About ${HtmlUtils.escapeHtml(firmName)}</div>${HtmlUtils.sanitizeHtml(description)}</div>` : ''}
        <div class="explanation-header">How institutional ownership is reported</div>
        <div class="explanation-body">Traditional institutional ownership tables generally report shares of <em>common stock</em> held by investment managers. A fund can have substantial bullish exposure to a company without directly owning its common shares: call options provide exposure to the underlying stock but do not represent actual ownership of those shares. Certain options positions are reported separately from common stock positions on SEC Form 13F and should not be added to common-share ownership totals. Databases such as Perplexity Finance may display common-share holders without including funds whose exposure is exclusively through options; their absence from a shareholder list does not necessarily mean they have no economic exposure. For example, Situational Awareness LP's September 30, 2026 SEC Form 13F filing shows 0 shares of NBIS common stock, even though the fund may retain bullish exposure via options.</div>
    </div>`;

    const firmDetails = `
        <div style="padding-bottom: 4px;">
            <div style="display: flex; justify-content: space-between; gap: 12px; margin-bottom: 0;">
                <span style="color: var(--text-secondary); font-size: 0.8rem;">AUM</span>
                <span style="color: var(--logo-teal); font-weight: 600; font-size: 0.8rem; white-space: nowrap;">${formatAum(totalValue)} ${aumDelta}</span>
            </div>
            ${periodRow}
            <div style="display: flex; justify-content: space-between; gap: 12px; margin-bottom: 0;">
                <span style="color: var(--text-secondary); font-size: 0.8rem;">Filed:</span>
                <span style="color: var(--text-primary); font-weight: 600; font-size: 0.8rem;">${getFilingDate(firmIdx)}</span>
            </div>
            <div style="display: flex; justify-content: space-between; gap: 12px;">
                <span style="color: var(--text-secondary); font-size: 0.8rem;">Top 5:</span>
                <span style="color: var(--logo-orange); font-weight: 600; font-size: 0.8rem;">${concentrationPct.toFixed(1)}%</span>
            </div>
        </div>
    `;

    return `
        <div class="indicator-header">
            <h3 class="firm-card-title">${HtmlUtils.escapeHtml(firmName)}</h3>
            <div class="indicator-actions">
                ${ownershipInfoBtn}
                <button class="firm-sort-toggle" aria-label="Sort holdings: currently sorted by percentage" title="Sort: percentage" data-firm="${firmIdx}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 16-4 4-4-4"></path><path d="M17 20V4"></path><path d="m3 8 4-4 4 4"></path><path d="M7 4v16"></path></svg></button>
                <button class="expand-toggle" aria-label="Toggle firm details" aria-expanded="false"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button>
            </div>
        </div>
        ${updatedHtml}
        <div class="indicator-content">
            ${ownershipExplanation}
            <div class="data-rows-container">
                <div class="firm-chart-container">
                    <div class="firm-filter-buttons" role="group" aria-label="Filter holdings by asset type">
                        <button class="firm-filter-btn active" data-filter="all" data-firm="${firmIdx}" aria-pressed="true">All</button>
                        <button class="firm-filter-btn" data-filter="etf" data-firm="${firmIdx}" aria-pressed="false">ETFs</button>
                        <button class="firm-filter-btn" data-filter="stock" data-firm="${firmIdx}" aria-pressed="false">Stocks</button>
                    </div>
                    <ul class="firm-holdings-list" role="list" data-firm-holdings="${firmIdx}">
                        ${firmHoldings.slice(0, 13).map((h, idx) => buildHoldingItem(h, priorSnapshot, idx)).join('')}
                    </ul>
                    <div class="firm-empty-state" style="display: none;" role="note">
                        <div class="empty-state-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M4 19h16"></path>
                                <path d="M7 16V9"></path>
                                <path d="M12 16V5"></path>
                                <path d="M17 16v-7"></path>
                            </svg>
                        </div>
                        <div class="empty-state-text">No holdings match this filter</div>
                    </div>
                    <div class="firm-show-more" style="display: ${holdingCount > 13 ? 'flex' : 'none'};">
                        <button class="firm-show-more-btn" data-firm="${firmIdx}" aria-expanded="false">Show more (${Math.max(0, holdingCount - 13)})</button>
                    </div>
                    <div class="firm-status-live sr-only" aria-live="polite"></div>
                </div>
            </div>
        </div>
        <div class="indicator-explanation">
            <div class="indicator-explanation-header">Firm details</div>
            <div class="indicator-explanation-body">
                ${firmDetails}
            </div>
        </div>
    `;
}

function initializeFirmCards(container) {
    if (!container) container = document.getElementById('firmCardsContainer');
    if (!container) return;
    if (!Array.isArray(firmData) || !Array.isArray(allHoldings)) return;

    container.innerHTML = '';

    // Sort firms by lastUpdated (newest first), then by name for consistency
    const sortedFirmIndices = firmData.map((firm, index) => index)
        .sort((a, b) => {
            const dateA = firmData[a].lastUpdated ? new Date(firmData[a].lastUpdated) : new Date(0);
            const dateB = firmData[b].lastUpdated ? new Date(firmData[b].lastUpdated) : new Date(0);
            return dateB - dateA;
        });

    for (let sortIdx = 0; sortIdx < sortedFirmIndices.length; sortIdx++) {
        const firmIdx = sortedFirmIndices[sortIdx];
        const firmMeta = firmData[firmIdx];
        const actualIndex = firmMeta.firmIndex !== undefined ? firmMeta.firmIndex : firmIdx;
        let firmHoldings = allHoldings
            .filter(h => h.firmIndex === actualIndex)
            .sort((a, b) => b.value - a.value);

        if (firmHoldings.length === 0) continue;

        let totalHoldingCount = typeof firmMeta.holdingCount === 'number'
            ? firmMeta.holdingCount
            : firmHoldings.length;
        const totalValue = typeof firmMeta.totalValue === 'number'
            ? firmMeta.totalValue
            : firmHoldings.reduce((sum, h) => sum + h.value, 0);
        const description = firmMeta.description || '';

        const card = document.createElement('div');
        card.className = 'indicator';
        card.setAttribute('data-indicator-name', firmShortNames[firmIdx]);
        card.innerHTML = createFirmCardHTML(firmIdx, firmShortNames[firmIdx], totalValue, firmHoldings, description, totalHoldingCount);
        container.appendChild(card);

        // Per-card info button toggle for institutional ownership explanation
        const infoBtn = card.querySelector(`.info-btn-ownership[data-firm="${firmIdx}"]`);
        const infoExp = card.querySelector(`.explanation-text-ownership[data-firm="${firmIdx}"]`);
        if (infoBtn && infoExp) {
            infoBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const isVisible = infoExp.style.display === 'block';
                closeAllOwnershipExplanations();
                if (!isVisible) {
                    infoExp.style.display = 'block';
                    infoBtn.classList.add('active');
                    infoBtn.setAttribute('aria-expanded', 'true');
                }
            });
        }

        // Store state for this firm
        const firmState = {
            filter: 'all',
            sort: 'pct',
            showMore: false
        };

        const sortOptions = ['pct', 'value', 'name'];
        const sortLabels = { pct: 'percentage', value: 'value', name: 'name' };

        const holdingsList = card.querySelector(`[data-firm-holdings="${firmIdx}"]`);
        const emptyState = card.querySelector('.firm-empty-state');
        const showMoreDiv = card.querySelector('.firm-show-more');
        const showMoreBtn = card.querySelector('.firm-show-more-btn');
        const sortToggle = card.querySelector('.firm-sort-toggle');
        const statusLive = card.querySelector('.firm-status-live');

        function ensureFirmHoldingsLoaded() {
            if (firmHoldings.length >= totalHoldingCount || firmHoldingsLoaded.has(actualIndex)) {
                firmHoldingsLoaded.add(actualIndex);
                return Promise.resolve(true);
            }
            if (firmHoldingsRequests.has(actualIndex)) {
                return firmHoldingsRequests.get(actualIndex);
            }
            const file = firmMeta.holdingsFile || `json/13f-holdings/${actualIndex}.json`;
            const request = Services.dataService.fetchJSON(file).then(payload => {
                const rows = Array.isArray(payload.holdings) ? payload.holdings.slice() : [];
                if (rows.length) {
                    firmHoldings = rows.sort((a, b) => b.value - a.value);
                    totalHoldingCount = rows.length;
                }
                if (payload.previous) {
                    previousData[firmMeta.name] = payload.previous;
                }
                firmHoldingsLoaded.add(actualIndex);
                firmHoldingsRequests.delete(actualIndex);
                return true;
            }).catch(error => {
                firmHoldingsRequests.delete(actualIndex);
                console.error(`Could not load holdings for ${firmMeta.shortName || firmMeta.name}:`, error);
                return false;
            });
            firmHoldingsRequests.set(actualIndex, request);
            return request;
        }

        function refreshWithFullHoldings() {
            ensureFirmHoldingsLoaded().then(() => updateFirmDisplay());
        }

        function toggleHoldingHighlight(item) {
            const isHighlighted = item.classList.contains('highlighted');
            holdingsList.querySelectorAll('.holding-item').forEach(h => {
                h.classList.remove('highlighted');
                h.style.borderLeft = '';
            });
            if (!isHighlighted) {
                const pct = item.dataset.pct;
                item.classList.add('highlighted');
                item.style.borderLeft = `3px solid ${getColorByValue(pct)}`;
            }
        }

        function updateFirmDisplay() {
            if (!holdingsList) return;

            const priorSnapshot = getPriorSnapshot(firmIdx);

            // 1. Filter holdings
            let displayHoldings = [...firmHoldings];
            if (firmState.filter === 'etf') {
                displayHoldings = displayHoldings.filter(h => isETF(h));
            } else if (firmState.filter === 'stock') {
                displayHoldings = displayHoldings.filter(h => !isETF(h));
            }

            // 2. Sort holdings
            if (firmState.sort === 'pct') {
                displayHoldings.sort((a, b) => b.pct - a.pct);
            } else if (firmState.sort === 'value') {
                displayHoldings.sort((a, b) => b.value - a.value);
            } else if (firmState.sort === 'name') {
                displayHoldings.sort((a, b) => a.name.localeCompare(b.name));
            }

            // 3. Render or update empty state
            if (displayHoldings.length === 0) {
                holdingsList.style.display = 'none';
                if (emptyState) emptyState.style.display = 'block';
                if (showMoreDiv) showMoreDiv.style.display = 'none';
                if (statusLive) statusLive.textContent = 'No holdings match this filter.';
            } else {
                holdingsList.style.display = 'flex';
                if (emptyState) emptyState.style.display = 'none';

                const totalForFilter = firmState.filter === 'all'
                    ? Math.max(displayHoldings.length, totalHoldingCount)
                    : displayHoldings.length;
                const showCount = firmState.showMore ? displayHoldings.length : Math.min(13, displayHoldings.length);
                const visibleHoldings = displayHoldings.slice(0, showCount);

                holdingsList.innerHTML = visibleHoldings.map((h, idx) =>
                    buildHoldingItem(h, priorSnapshot, idx)).join('');

                // Show/hide "Show more" button
                if (showMoreDiv && showMoreBtn) {
                    if (totalForFilter > 13) {
                        showMoreDiv.style.display = 'flex';
                        showMoreBtn.textContent = firmState.showMore ? 'Show less' : `Show more (${totalForFilter - 13})`;
                        showMoreBtn.setAttribute('aria-expanded', firmState.showMore ? 'true' : 'false');
                    } else {
                        showMoreDiv.style.display = 'none';
                    }
                }

                if (statusLive) {
                    const filterText = firmState.filter === 'all' ? '' : firmState.filter + ' ';
                    statusLive.textContent = `Showing ${showCount} of ${totalForFilter} ${filterText}holdings, sorted by ${sortLabels[firmState.sort]}`;
                }
            }

            // Update filter button states and ARIA
            card.querySelectorAll('.firm-filter-btn').forEach(btn => {
                const isActive = btn.dataset.filter === firmState.filter;
                btn.classList.toggle('active', isActive);
                btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            });

            // Update sort toggle title and ARIA
            if (sortToggle) {
                sortToggle.title = `Sort: ${sortLabels[firmState.sort]}`;
                sortToggle.setAttribute('aria-label', `Sort holdings: currently sorted by ${sortLabels[firmState.sort]}`);
            }
        }

        // Setup filter button handlers
        card.querySelectorAll('.firm-filter-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                firmState.filter = btn.dataset.filter;
                firmState.showMore = false; // Reset show more when filtering
                refreshWithFullHoldings();
            });
        });

        // Setup sort toggle handler - cycles through sort options
        if (sortToggle) {
            sortToggle.addEventListener('click', () => {
                const currentIndex = sortOptions.indexOf(firmState.sort);
                const nextIndex = (currentIndex + 1) % sortOptions.length;
                firmState.sort = sortOptions[nextIndex];
                refreshWithFullHoldings();
            });
        }

        // Setup show more button handler
        if (showMoreBtn) {
            showMoreBtn.addEventListener('click', () => {
                firmState.showMore = !firmState.showMore;
                refreshWithFullHoldings();
            });
        }

        // Setup interactive click and keyboard selection for holding items
        if (holdingsList) {
            holdingsList.addEventListener('click', (e) => {
                if (e.target.closest('a')) return;
                const item = e.target.closest('.holding-item');
                if (item) {
                    e.preventDefault();
                    toggleHoldingHighlight(item);
                }
            });

            holdingsList.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    if (e.target.closest('a')) return;
                    const item = e.target.closest('.holding-item');
                    if (item && document.activeElement === item) {
                        e.preventDefault();
                        toggleHoldingHighlight(item);
                    }
                }
            });
        }

        // Initialize display with event handlers
        updateFirmDisplay();
    }


}

// Escape key closes open ownership explanations
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeAllOwnershipExplanations();
    }
});

// Click outside an open ownership explanation closes it
document.addEventListener('click', (e) => {
    if (e.target.closest('.info-btn-ownership') || e.target.closest('.explanation-text-ownership')) return;
    const open = document.querySelector('.explanation-text-ownership[style*="display: block"]');
    if (open) closeAllOwnershipExplanations();
});

// Note: load13FData is triggered lazily by financials.js (ensureLoad13F)
// when the 13F section scrolls into view. No auto-init needed here.
