// Earnings card rendering - extracted from indicators.js.
// Registered as the 'earnings' renderer in IndicatorRenderers.registry.

const EarningsCards = (function () {
    'use strict';

    // Earnings data comes from outside sources, so text is always escaped
    // and links are restricted to http(s) before they reach the page.
    const esc = (value) => (window.HtmlUtils ? HtmlUtils.escapeHtml(value) : String(value ?? ''));
    const escAttr = (value) => (window.HtmlUtils ? HtmlUtils.escapeAttr(value) : String(value ?? ''));
    const safeHref = (url) => escAttr(window.HtmlUtils ? HtmlUtils.safeUrl(url) : '#');
    const sanitize = (html) => (window.HtmlUtils ? HtmlUtils.sanitizeHtml(html) : esc(html));

    const EARNINGS_TOOLTIP_MAP = {
        marketCap: 'Total market capitalization (share price × shares outstanding). Formula: marketCap = price × sharesOutstanding.',
        enterpriseValue: 'Enterprise value = marketCap + totalDebt – totalCash. Formula: EV = marketCap + totalDebt - totalCash.',
        trailingPE: 'Trailing price‑to‑earnings ratio (last 12 months). Formula: trailingPE = price / EPS (where EPS = netIncome / sharesOutstanding).',
        forwardPE: 'Forward P/E based on projected earnings. Formula: forwardPE = price / forwardEPS.',
        pegRatio: 'Price/Earnings to Growth ratio; lower is better. Formula: PEG = PE / earningsGrowth (%).',
        priceToSalesTrailing12Months: 'Price divided by revenue per share over the last year. Formula: P/S = price / (totalRevenue / sharesOutstanding).',
        priceToBook: 'Price divided by book value per share. Formula: P/B = price / bookValue.',
        grossMargins: 'Gross profit ÷ revenue. Formula: grossMargin = grossProfits / totalRevenue.',
        operatingMargins: 'Operating profit ÷ revenue. Formula: operatingMargin = operatingIncome / totalRevenue.',
        profitMargins: 'Net profit ÷ revenue. Formula: profitMargin = netIncome / totalRevenue.',
        returnOnAssets: 'Net income ÷ total assets. Formula: ROA = netIncome / totalAssets.',
        returnOnEquity: 'Net income ÷ shareholder equity. Formula: ROE = netIncome / (bookValue × sharesOutstanding).',
        revenueGrowth: 'Year‑over‑year revenue growth rate. Formula: (currentRevenue - previousRevenue) / previousRevenue.',
        earningsGrowth: 'Year‑over‑year earnings growth rate. Formula: (currentEarnings - previousEarnings) / previousEarnings.',
        revenuePerShare: 'Revenue divided by number of shares. Formula: revenuePerShare = totalRevenue / sharesOutstanding.',
        freeCashflow: 'Cash generated after capital expenditures. Approximation: freeCashflow = operatingCashflow - capex (capex not provided).',
        operatingCashflow: 'Cash from operating activities (as reported).',
        grossProfits: 'Revenue minus cost of goods sold. Formula: grossProfits = totalRevenue - COGS (COGS not provided).',
        totalCash: 'Total cash and cash equivalents (as reported).',
        totalCashPerShare: 'Cash per share. Formula: totalCashPerShare = totalCash / sharesOutstanding.',
        totalDebt: 'Total debt obligations (as reported).',
        totalRevenue: 'Total revenue (top line).',
        debtToEquity: 'Debt ÷ shareholder equity. Formula: debtToEquity = totalDebt / (bookValue * sharesOutstanding).',
        currentRatio: 'Current assets ÷ current liabilities. (Values not provided; formula shown for reference).',
        quickRatio: 'Liquidity ratio excluding inventories. Formula: quickRatio = (currentAssets - inventories) / currentLiabilities.',
        bookValue: 'Shareholder equity per share. Formula: bookValue = (totalAssets - totalLiabilities) / sharesOutstanding (approximated by provided bookValue).',
        sharesOutstanding: 'Number of shares currently issued.',
        floatShares: 'Shares available for public trading.',
        impliedSharesOutstanding: 'Calculated shares based on market cap. Formula: impliedShares = marketCap / price.'
    };
    function getEarningsTooltip(key, info) {
        switch (key) {
            case 'marketCap':
                if (info.sharesOutstanding) {
                    const price = (info.marketCap / info.sharesOutstanding).toFixed(2);
                    return `Market cap = price × sharesOutstanding = $${price} × ${info.sharesOutstanding.toLocaleString()} = $${info.marketCap.toLocaleString()}`;
                }
                return 'Total market capitalization (share price × shares outstanding).';
            case 'enterpriseValue':
                if (info.marketCap && info.totalDebt && info.totalCash) {
                    const ev = info.marketCap + info.totalDebt - info.totalCash;
                    return `Enterprise value = marketCap + totalDebt – totalCash = $${info.marketCap.toLocaleString()} + $${info.totalDebt.toLocaleString()} – $${info.totalCash.toLocaleString()} = $${ev.toLocaleString()}`;
                }
                return 'Enterprise value = marketCap + totalDebt – totalCash.';
            case 'debtToEquity':
                if (info.totalDebt && info.bookValue && info.sharesOutstanding) {
                    const equity = info.bookValue * info.sharesOutstanding;
                    const ratio = (info.totalDebt / equity).toFixed(2);
                    return `Debt‑to‑equity = totalDebt / (bookValue × sharesOutstanding) = $${info.totalDebt.toLocaleString()} / (${info.bookValue} × ${info.sharesOutstanding.toLocaleString()}) = ${ratio}`;
                }
                return 'Debt ÷ shareholder equity.';
            default:
                return EARNINGS_TOOLTIP_MAP[key] || '';
        }
    }

    // A quarterlyFinancials entry is a discrete quarter unless marked otherwise.
    // Annual entries (e.g. ELVA's fiscal-year 6-K) carry full-year amounts, so
    // they must never be labelled as a quarter or fed into QoQ changes.
    function periodTypeOf(entry) {
        if (!entry) return 'quarter';
        if (entry.periodType === 'annual' || entry.periodType === 'quarter') return entry.periodType;
        const legacy = String(entry.period || '').toLowerCase();
        if (/(fy|annual|year|interim|h1|half)/.test(legacy)) return 'annual';
        return 'quarter';
    }

    function isAnnualPeriod(entry) {
        return periodTypeOf(entry) === 'annual';
    }

    function annualPeriodLabel(entry) {
        if (entry && entry.periodLabel) return entry.periodLabel;
        if (entry && entry.period) return String(entry.period);
        const year = entry && entry.quarterEnd ? new Date(entry.quarterEnd + 'T00:00:00Z').getUTCFullYear() : NaN;
        return Number.isNaN(year) ? 'Annual' : `FY${year}`;
    }

    function renderEarnings(indicator) {
        const recent = indicator.recentEarnings || [];
        const quarterly = indicator.quarterlyFinancials || [];
        let hasHistory = false;

        // Detect if this is an S-1 filing (pre-IPO). Do not infer pre-IPO from
        // missing scraped data alone: manual/OTC entries can lack price/market cap.
        const isS1Filing = quarterly.length > 0 && (quarterly[0].form === 'S-1' || quarterly[0].form === 'S-1/A' || (quarterly[0].form && quarterly[0].form.startsWith('S-1')));
        const hasS1Signals = isS1Filing || /pre-ipo|not yet publicly traded/i.test(String(indicator.explanation || indicator.notes || ''));
        const isPreIPO = hasS1Signals && indicator.latestPrice == null && indicator.marketCap == null;

        const formatAmount = (value) => {
            if (value === null || value === undefined || Number.isNaN(value)) return '\u2014';
            const abs = Math.abs(value);
            const sign = value < 0 ? '-' : '';
            if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
            if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
            if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
            if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
            return `${sign}$${abs.toFixed(0)}`;
        };

        const formatCount = (value) => {
            if (value === null || value === undefined || Number.isNaN(value)) return '—';
            const abs = Math.abs(value);
            if (abs >= 1e9) return `${(abs / 1e9).toFixed(1)}B`;
            if (abs >= 1e6) return `${(abs / 1e6).toFixed(1)}M`;
            if (abs >= 1e3) return `${(abs / 1e3).toFixed(0)}K`;
            return value.toLocaleString('en-US');
        };

        const formatQuarterLabel = (quarterEnd) => {
            if (!quarterEnd) return '';
            const date = new Date(quarterEnd + 'T00:00:00Z');
            const month = date.getUTCMonth();
            const year = date.getUTCFullYear();
            const quarterNum = Math.floor(month / 3) + 1;
            const yearShort = year.toString().slice(-2);
            return `Q${quarterNum} '${yearShort}`;
        };

        const formatPeriodLabel = (entry) => {
            if (!entry) return '';
            return isAnnualPeriod(entry)
                ? annualPeriodLabel(entry)
                : (formatQuarterLabel(entry.quarterEnd) || entry.quarterEnd || '');
        };

        const quarterLabelForReport = (entry) => {
            if (!entry) return '';
            const match = quarterly.find(q => q.filingDate === entry.reportedDate || q.acceptedDate === entry.reportedDate);
            return match ? formatPeriodLabel(match) : '';
        };

        // --- Card Front: who / when / print / beat ---
        const latestItems = [];

        // Add pre-IPO badge if applicable
        if (isPreIPO) {
            latestItems.push(`<div class="latest-data-row"><span class="month-label"></span><span class="month-value"><span class="pre-ipo-badge" title="Pre-IPO filing - not yet publicly traded">Pre-IPO</span></span></div>`);
        }

        // Only show price row if not pre-IPO
        if (!isPreIPO) {
            const price = indicator.latestPrice != null ? `$${indicator.latestPrice.toFixed ? indicator.latestPrice.toFixed(2) : indicator.latestPrice}` : '\u2014';
            const priceExtras = [];
            if (indicator.latestPrice != null && indicator.previousClose != null && indicator.previousClose !== 0) {
                const dayDiff = indicator.latestPrice - indicator.previousClose;
                const dayPct = (dayDiff / Math.abs(indicator.previousClose)) * 100;
                const daySign = dayDiff >= 0 ? '+' : '';
                const dayClass = dayDiff >= 0 ? 'earnings-positive' : 'earnings-negative';
                priceExtras.push(`<span class="earnings-day-change ${dayClass}" title="vs previous close $${indicator.previousClose.toFixed(2)}">${daySign}$${Math.abs(dayDiff).toFixed(2)} (${daySign}${dayPct.toFixed(1)}%)</span>`);
            }
            if (indicator.marketCap != null) {
                priceExtras.push(`<span class="earnings-pill" title="Market capitalization">${formatAmount(indicator.marketCap)} mcap</span>`);
            }
            if (indicator.latestPrice != null && indicator.fiftyTwoWeekHigh != null && indicator.fiftyTwoWeekLow != null) {
                if (indicator.latestPrice >= indicator.fiftyTwoWeekHigh * 0.95) {
                    priceExtras.push(`<span class="price-context-badge price-context-high" title="Within 5% of 52-week high ($${indicator.fiftyTwoWeekHigh.toFixed(2)})">52W High</span>`);
                } else if (indicator.latestPrice <= indicator.fiftyTwoWeekLow * 1.05) {
                    priceExtras.push(`<span class="price-context-badge price-context-low" title="Within 5% of 52-week low ($${indicator.fiftyTwoWeekLow.toFixed(2)})">52W Low</span>`);
                }
            }
            latestItems.push(`<div class="latest-data-row earnings-price-row earnings-wide"><span class="month-label"><span class="price-sigil">$</span>Price:</span><span class="month-value earnings-price-value">${price}${priceExtras.join('')}</span></div>`);
        }

        if (quarterly.length > 0) {
            const latestQ = quarterly[0];
            const qLabel = formatPeriodLabel(latestQ) || 'Latest';
            const latestIsAnnual = isAnnualPeriod(latestQ);
            const form = latestQ.form || '10-Q';
            const filingUrl = latestQ.exhibitUrl || latestQ.filingUrl;
            const rev = latestQ.totalRevenue != null ? formatAmount(latestQ.totalRevenue) : null;
            const net = latestQ.netIncome != null ? formatAmount(latestQ.netIncome) : null;
            const netClass = latestQ.netIncome != null ? (latestQ.netIncome >= 0 ? 'earnings-positive' : 'earnings-negative') : '';

            const filingStats = [];
            if (rev) {
                const revTitle = latestIsAnnual ? ` title="Full-year (annual) revenue — ${escAttr(qLabel)}"` : '';
                const revLabel = latestIsAnnual ? 'Revenue (FY)' : 'Revenue';
                filingStats.push(`<span class="filing-stat"${revTitle}><span class="filing-stat-label">${revLabel}</span><span class="filing-stat-value">${rev}</span></span>`);
            }
            // For S-1 filings, show adjusted operating income instead of net income
            if (isS1Filing && latestQ.adjustedOperatingIncome != null) {
                const adjOi = formatAmount(latestQ.adjustedOperatingIncome);
                const adjOiClass = latestQ.adjustedOperatingIncome >= 0 ? 'earnings-positive' : 'earnings-negative';
                filingStats.push(`<span class="filing-stat"><span class="filing-stat-label">Adj OI</span><span class="filing-stat-value ${adjOiClass}" title="Adjusted Operating Income (excludes SBC and noncash charitable contributions)">${adjOi}</span></span>`);
            } else if (net) {
                filingStats.push(`<span class="filing-stat"><span class="filing-stat-label">Net Inc</span><span class="filing-stat-value ${netClass}">${net}</span></span>`);
            }
            // Filing date for the latest quarter (important for new 10-Q/K filings)
            let filedRowHtml = '';
            let filedHtml = '';
            let newFilingBadgeHtml = '';
            let filingStripRendered = false;
            if (!isS1Filing) {
                const filingDate = latestQ.filingDate || latestQ.acceptedDate;
                if (filingDate) {
                    const filedOn = new Date(filingDate + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                    const daysSinceFiling = (Date.now() - new Date(filingDate + 'T00:00:00Z').getTime()) / (1000 * 60 * 60 * 24);
                    const isNewFiling = daysSinceFiling <= 7;
                    const filedValue = `${filedOn}${isNewFiling ? ' <span class="new-filing-badge" title="New SEC filing">New</span>' : ''}`;
                    filedRowHtml = `<div class="latest-data-row"><span class="month-label">Filed:</span><span class="month-value">${filedValue}</span></div>`;
                    filedHtml = `<span class="filing-filed" title="Date the SEC filing was accepted">Filed ${filedOn}</span>`;
                    if (isNewFiling) newFilingBadgeHtml = '<span class="new-filing-badge" title="New SEC filing">New</span>';
                }
            }

            if (filingStats.length) {
                filingStripRendered = true;
                const filingTag = filingUrl
                    ? `<a href="${safeHref(filingUrl)}" target="_blank" rel="noopener noreferrer" class="sec-filing-tag earnings-filing-tag" title="View official SEC ${escAttr(form)} filing">${esc(qLabel)} · ${esc(form)}</a>`
                    : `<span class="earnings-filing-tag">${esc(qLabel)} · ${esc(form)}</span>`;
                latestItems.push(`<div class="latest-data-row earnings-wide earnings-filing-head"><span class="month-label">Latest Filing</span><span class="month-value">${filedHtml}${newFilingBadgeHtml}</span></div>`);
                latestItems.push(`<div class="latest-data-row earnings-filing-row earnings-wide earnings-filing-data">${filingTag}<span class="filing-stats">${filingStats.join('')}</span></div>`);
            }

            // Add S-1 specific operating metrics for the card front
            if (isS1Filing) {
                const s1Metrics = [];
                if (latestQ.customerCountOver1M != null) {
                    s1Metrics.push(`<span title="Customers with $1M+ annualized revenue">${latestQ.customerCountOver1M.toLocaleString()} customers</span>`);
                }
                if (latestQ.revenuePerComputeDollar != null) {
                    s1Metrics.push(`<span title="Revenue per dollar of compute spend">$${latestQ.revenuePerComputeDollar.toFixed(2)}/$1 compute</span>`);
                }
                if (s1Metrics.length) {
                    latestItems.push(`<div class="latest-data-row long-value earnings-wide"><span class="month-label">Operating Metrics:</span><span class="month-value">${s1Metrics.join('<span class="earnings-sep"> · </span>')}</span></div>`);
                }

                // Add compute commitments summary on card front
                if (latestQ.computeCommitments && latestQ.computeCommitments.aggregateCommittedSpend != null) {
                    const cc = latestQ.computeCommitments;
                    const ccParts = [];
                    ccParts.push(`<span title="Aggregate committed compute and infrastructure spend">${formatAmount(cc.aggregateCommittedSpend)} committed</span>`);
                    if (cc.dueBefore2030 != null) {
                        ccParts.push(`<span title="Due before 2030">${formatAmount(cc.dueBefore2030)} by 2030</span>`);
                    }
                    latestItems.push(`<div class="latest-data-row long-value earnings-wide"><span class="month-label">Compute Commitments:</span><span class="month-value">${ccParts.join('<span class="earnings-sep"> · </span>')}</span></div>`);
                }

                // Add YoY revenue growth for card front (2025 vs 2024)
                if (latestQ.revenueHistory) {
                    const revHistory = latestQ.revenueHistory;
                    const y2025 = revHistory.find(r => r.year === 2025);
                    const y2024 = revHistory.find(r => r.year === 2024);
                    if (y2025 && y2024 && y2025.revenue && y2024.revenue && y2024.revenue > 0) {
                        const growthPct = ((y2025.revenue - y2024.revenue) / Math.abs(y2024.revenue)) * 100;
                        const growthSign = growthPct >= 0 ? '+' : '';
                        const growthClass = growthPct >= 0 ? 'earnings-positive' : 'earnings-negative';
                        latestItems.push(`<div class="latest-data-row"><span class="month-label">YoY Growth:</span><span class="month-value">Revenue <span class="${growthClass}">${growthSign}${growthPct.toFixed(0)}%</span> (2024 → 2025)</span></div>`);
                    }
                }

                // Add quick-access unit economics on card front
                if (latestQ.unitEconomics) {
                    const ue = latestQ.unitEconomics;
                    const quickMetrics = [];

                    if (ue.grossMargins != null) {
                        quickMetrics.push(`<span title="Gross margins">GM ${(ue.grossMargins * 100).toFixed(0)}%</span>`);
                    }
                    if (ue.cashRunwayMonths != null) {
                        const years = (ue.cashRunwayMonths / 12).toFixed(1);
                        quickMetrics.push(`<span title="Cash runway">Runway ${years}y</span>`);
                    }

                    if (quickMetrics.length) {
                        latestItems.push(`<div class="latest-data-row"><span class="month-label">Unit Economics:</span><span class="month-value">${quickMetrics.join('<span class="earnings-sep"> · </span>')}</span></div>`);
                    }
                }
            } else {
                // For non-S-1 filings (like NVDA 10-Q), show key margins and filing date
                const marginParts = [];
                if (indicator.grossMargins != null) {
                    marginParts.push(`<span title="Gross profit margin">Gross ${(indicator.grossMargins * 100).toFixed(0)}%</span>`);
                }
                if (indicator.operatingMargins != null) {
                    marginParts.push(`<span title="Operating margin">Operating ${(indicator.operatingMargins * 100).toFixed(0)}%</span>`);
                }
                if (indicator.profitMargins != null) {
                    marginParts.push(`<span title="Net profit margin">Net ${(indicator.profitMargins * 100).toFixed(0)}%</span>`);
                }
                if (marginParts.length) {
                    latestItems.push(`<div class="latest-data-row earnings-wide"><span class="month-label">Margins:</span><span class="month-value">${marginParts.join('<span class="earnings-sep"> · </span>')}</span></div>`);
                }

                // Filing date normally lives in the filing strip above;
                // fall back to its own row only when the strip can't render.
                if (!filingStripRendered && filedRowHtml) {
                    latestItems.push(filedRowHtml);
                }

                // Show R&D/SG&A and operating/free cash flow for the latest quarter.
                // Combined into one full-width row so the card front stays compact.
                const expenseParts = [];
                if (latestQ.rdExpense != null) {
                    expenseParts.push(`<span title="Research & Development">R&D ${formatAmount(latestQ.rdExpense)}</span>`);
                }
                if (latestQ.sgaExpense != null) {
                    expenseParts.push(`<span title="Selling, General & Administrative">SG&A ${formatAmount(latestQ.sgaExpense)}</span>`);
                }
                const cashFlowParts = [];
                if (latestQ.operatingCashFlow != null) {
                    cashFlowParts.push(`<span title="Operating Cash Flow">OCF ${formatAmount(latestQ.operatingCashFlow)}</span>`);
                }
                if (latestQ.freeCashFlow != null) {
                    cashFlowParts.push(`<span title="Free Cash Flow">FCF ${formatAmount(latestQ.freeCashFlow)}</span>`);
                }
                const opsParts = [...expenseParts, ...cashFlowParts];
                if (opsParts.length) {
                    const opsLabel = expenseParts.length && cashFlowParts.length ? 'Expenses / Cash Flow:' : (expenseParts.length ? 'Expenses:' : 'Cash Flow:');
                    latestItems.push(`<div class="latest-data-row earnings-wide"><span class="month-label">${opsLabel}</span><span class="month-value">${opsParts.join('<span class="earnings-sep"> · </span>')}</span></div>`);
                }
            }
        }

        // Vehicle delivery KPIs (EV makers): latest quarter plus QoQ/YoY pills.
        const deliveries = indicator.deliveries;
        const deliveryQuarters = deliveries && Array.isArray(deliveries.quarters) ? deliveries.quarters : [];
        const fmtDeliveries = (value) => (value == null || Number.isNaN(Number(value)) ? '—' : Number(value).toLocaleString('en-US'));
        const deliveryChangePct = (current, previous) => {
            if (current == null || previous == null || Number(previous) === 0) return null;
            return ((Number(current) - Number(previous)) / Math.abs(Number(previous))) * 100;
        };
        const deliveryYearAgo = (quarterEnd) => {
            if (!quarterEnd || quarterEnd.length < 10) return null;
            const priorYear = String(parseInt(quarterEnd.slice(0, 4), 10) - 1);
            return deliveryQuarters.find(q => q.quarterEnd === `${priorYear}${quarterEnd.slice(4)}`);
        };
        const deliveryChangePill = (pct, title) => {
            if (pct == null) return '';
            const sign = pct >= 0 ? '+' : '';
            const cls = pct >= 0 ? 'surprise-positive' : 'surprise-negative';
            return `<span class="earnings-vs">${title}</span> <span class="earnings-surprise-pill ${cls}">${sign}${pct.toFixed(1)}%</span>`;
        };
        if (deliveryQuarters.length > 0) {
            const latestDelivery = deliveryQuarters[0];
            const deliveryLabel = formatQuarterLabel(latestDelivery.quarterEnd);
            const metricLabel = deliveries.label || 'Deliveries';
            const qoqPill = deliveryChangePill(deliveryChangePct(latestDelivery.value, deliveryQuarters[1] && deliveryQuarters[1].value), 'QoQ');
            const yearAgoDelivery = deliveryYearAgo(latestDelivery.quarterEnd);
            const yoyPill = deliveryChangePill(deliveryChangePct(latestDelivery.value, yearAgoDelivery && yearAgoDelivery.value), 'YoY');
            latestItems.push(`<div class="latest-data-row earnings-wide"><span class="month-label">${esc(metricLabel)}:</span><span class="month-value"><span class="earnings-actual">${fmtDeliveries(latestDelivery.value)}</span>${deliveryLabel ? ` <span class="earnings-vs">${esc(deliveryLabel)}</span>` : ''} ${qoqPill} ${yoyPill}</span></div>`);
        }

        // Battery system deliveries (Electrovaya, etc.) - qualitative notes
        const batteryDeliveries = indicator.batteryDeliveries;
        const batteryQuarters = batteryDeliveries && Array.isArray(batteryDeliveries.quarters) ? batteryDeliveries.quarters : [];
        if (batteryQuarters.length > 0) {
            const latestBattery = batteryQuarters[0];
            const batteryLabel = formatQuarterLabel(latestBattery.quarterEnd);
            const metricLabel = batteryDeliveries.label || 'Battery Deliveries';
            const note = latestBattery.note || latestBattery.value || '';
            latestItems.push(`<div class="latest-data-row earnings-wide"><span class="month-label">${esc(metricLabel)}:</span><span class="month-value">${batteryLabel ? `<span class="earnings-vs">${esc(batteryLabel)}</span> ` : ''}${esc(note)}</span></div>`);
        }

        const reportedRecent = recent.filter(entry => entry.actualEPS != null && entry.surprisePercent != null && !Number.isNaN(parseFloat(entry.surprisePercent)));
        const latestBeat = reportedRecent[0];
        if (latestBeat) {
            const surprise = parseFloat(latestBeat.surprisePercent);
            const sign = surprise >= 0 ? '+' : '';
            const surpriseClass = surprise >= 0 ? 'surprise-positive' : 'surprise-negative';
            const beatIcon = surprise >= 0 ? '✓' : '✗';
            const epsQuarter = quarterLabelForReport(latestBeat);
            const epsLabel = epsQuarter ? `${epsQuarter} EPS` : 'EPS';
            const est = latestBeat.estimatedEPS != null ? `$${latestBeat.estimatedEPS.toFixed(2)}` : '\u2014';
            latestItems.push(`<div class="latest-data-row earnings-eps-row earnings-wide"><span class="month-label">${esc(epsLabel)}:</span><span class="month-value"><span class="earnings-actual">$${latestBeat.actualEPS.toFixed(2)}</span> <span class="earnings-vs">vs Est ${est}</span> <span class="earnings-surprise-pill ${surpriseClass}" title="EPS surprise">${beatIcon} ${sign}${surprise.toFixed(1)}%</span></span></div>`);
        } else if (indicator.revenueGrowth != null || indicator.earningsGrowth != null) {
            const growthParts = [];
            if (indicator.revenueGrowth != null) {
                const revSign = indicator.revenueGrowth >= 0 ? '+' : '';
                growthParts.push(`Rev ${revSign}${(indicator.revenueGrowth * 100).toFixed(1)}%`);
            }
            if (indicator.earningsGrowth != null) {
                const epsSign = indicator.earningsGrowth >= 0 ? '+' : '';
                growthParts.push(`EPS ${epsSign}${(indicator.earningsGrowth * 100).toFixed(0)}%`);
            }
            latestItems.push(`<div class="latest-data-row"><span class="month-label">YoY Growth:</span><span class="month-value">${growthParts.join('<span class="earnings-sep"> · </span>')}</span></div>`);
        }

        // Next scheduled report: the date earns a spot on the face; the
        // expanded schedule keeps Est. EPS and filing details.
        if (indicator.nextEarningsDate) {
            const nextDate = new Date(indicator.nextEarningsDate + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
            const estPart = indicator.estimatedNextEPS != null ? ` · Est $${indicator.estimatedNextEPS.toFixed(2)}` : '';
            latestItems.push(`<div class="latest-data-row earnings-wide earnings-next-row"><span class="month-label">Next Report:</span><span class="month-value">${nextDate}${estPart}</span></div>`);
        }

        if (latestItems.length === 0) {
            const pendingParts = [];
            if (indicator.exchange) pendingParts.push(indicator.exchange);
            if (indicator.sector) pendingParts.push(indicator.sector);
            if (indicator.industry && indicator.industry !== indicator.sector) pendingParts.push(indicator.industry);
            if (pendingParts.length) {
                latestItems.push(`<div class="latest-data-row long-value earnings-wide"><span class="month-label">Listing:</span><span class="month-value">${esc(pendingParts.join(' · '))}</span></div>`);
            }
            if (indicator.notes) {
                latestItems.push(`<div class="latest-data-row long-value earnings-wide"><span class="month-label">Data:</span><span class="month-value">${esc(indicator.notes)}</span></div>`);
            } else if (quarterly.length === 0 && reportedRecent.length === 0 && indicator.latestPrice == null) {
                latestItems.push(`<div class="latest-data-row long-value earnings-wide"><span class="month-label">Data:</span><span class="month-value">Financial figures pending verification.</span></div>`);
            }
        }

        const latestDataHtml = latestItems.join('');

        // --- Card Expanded: Historical table & Key Fundamentals ---
        let historyDataHtml = '';

        // 0. Next scheduled report (date is on the face; expand keeps Est. EPS)
        if (indicator.nextEarningsDate) {
            hasHistory = true;
            const nextDate = new Date(indicator.nextEarningsDate + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
            const nextStats = [{ label: 'Date', value: nextDate, tip: 'Next scheduled earnings report' }];
            if (indicator.estimatedNextEPS != null) {
                nextStats.push({ label: 'Est. EPS', value: `$${indicator.estimatedNextEPS.toFixed(2)}`, tip: 'Consensus EPS estimate for the next report' });
            }
            const nextStatsHtml = nextStats.map(s => `
                <div class="stat-item" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                    <span class="stat-label">${esc(s.label)}</span>
                    <span class="stat-value">${esc(s.value)}</span>
                </div>
            `).join('');
            historyDataHtml += `<div class="earnings-subheading">Earnings Schedule</div><div class="earnings-stats-grid">${nextStatsHtml}</div>`;
        }

        // 1. Quarterly financials table (SEC filings)
        if (quarterly.length > 0) {
            hasHistory = true;
            const tableId = `earnings-qtr-${String(indicator.ticker || indicator.name || 'x').replace(/[^a-z0-9]/gi, '').toLowerCase()}`;

            // EV makers carry a deliveries/NEV-sales series keyed by calendar
            // quarterEnd; surface it as an extra column on matching quarters.
            const deliveryByQuarterEnd = {};
            deliveryQuarters.forEach(dq => {
                if (dq && dq.quarterEnd != null && dq.value != null) deliveryByQuarterEnd[dq.quarterEnd] = dq.value;
            });
            const hasDeliveryColumn = Object.keys(deliveryByQuarterEnd).length > 0;
            const deliveryColumnLabel = (deliveries && deliveries.label) || 'Deliveries';
            // Annual/interim periods (e.g. BYD FY/H1) span multiple quarters, so
            // a single-quarter delivery figure would mislead next to them.
            const isMultiQuarterPeriod = (q) => isAnnualPeriod(q) || /fy|h1|interim|annual|year/i.test(String(q.period || ''));
            const hasAnnualPeriod = quarterly.some(q => isAnnualPeriod(q));

            const quarterRows = quarterly.map((q, index) => {
                const dateLabel = formatPeriodLabel(q);
                const filingForm = q.form || '10-Q';
                const isEvent = filingForm !== '10-Q' && filingForm !== '10-K';
                const filingDate = q.filingDate || q.quarterEnd || '';
                const filedOn = filingDate ? new Date(filingDate + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
                const filingUrl = q.exhibitUrl || q.filingUrl;
                const rowTitle = isAnnualPeriod(q)
                    ? `View ${filingForm} filing — full-year (annual) results for ${dateLabel} (${filedOn})`
                    : (isEvent
                        ? `View ${filingForm} Exhibit 99.1 (${filedOn})`
                        : `View SEC ${filingForm} filing (${filedOn})`);

                const netIncomeClass = q.netIncome === undefined || q.netIncome === null
                    ? ''
                    : (q.netIncome >= 0 ? 'earnings-positive' : 'earnings-negative');

                const operatingIncomeClass = q.operatingIncome === undefined || q.operatingIncome === null
                    ? ''
                    : (q.operatingIncome >= 0 ? 'earnings-positive' : 'earnings-negative');

                const freeCashFlowClass = q.freeCashFlow === undefined || q.freeCashFlow === null
                    ? ''
                    : (q.freeCashFlow >= 0 ? 'earnings-positive' : 'earnings-negative');

                const filingLink = filingUrl
                    ? `<a href="${safeHref(filingUrl)}" target="_blank" rel="noopener noreferrer" class="sec-filing-link" title="${escAttr(rowTitle)}">${esc(dateLabel)} <span class="form-badge">${esc(filingForm)}</span></a>`
                    : `${esc(dateLabel)} <span class="form-badge">${esc(filingForm)}</span>`;

                let qoqHtml = '\u2014';
                if (q.totalRevenue != null && index < quarterly.length - 1
                    && periodTypeOf(q) === 'quarter' && periodTypeOf(quarterly[index + 1]) === 'quarter') {
                    const prev = quarterly[index + 1].totalRevenue;
                    if (prev != null && prev !== 0) {
                        const pct = ((q.totalRevenue - prev) / Math.abs(prev)) * 100;
                        const sign = pct >= 0 ? '+' : '';
                        const cls = pct >= 0 ? 'earnings-positive' : 'earnings-negative';
                        qoqHtml = `<span class="${cls}">${sign}${pct.toFixed(1)}%</span>`;
                    }
                }

                let yoyHtml = '\u2014';
                if (q.totalRevenue != null && q.quarterEnd) {
                    const qDate = new Date(q.quarterEnd + 'T00:00:00Z');
                    if (!Number.isNaN(qDate.getTime())) {
                        const targetMonth = qDate.getUTCMonth();
                        const targetYear = qDate.getUTCFullYear() - 1;
                        const match = quarterly.find(pq => {
                            if (!pq.quarterEnd || pq.totalRevenue == null) return false;
                            if (periodTypeOf(pq) !== periodTypeOf(q)) return false;
                            const pd = new Date(pq.quarterEnd + 'T00:00:00Z');
                            return !Number.isNaN(pd.getTime()) && pd.getUTCMonth() === targetMonth && pd.getUTCFullYear() === targetYear;
                        });
                        if (match && match.totalRevenue !== 0) {
                            const pct = ((q.totalRevenue - match.totalRevenue) / Math.abs(match.totalRevenue)) * 100;
                            const sign = pct >= 0 ? '+' : '';
                            const cls = pct >= 0 ? 'earnings-positive' : 'earnings-negative';
                            yoyHtml = `<span class="${cls}">${sign}${pct.toFixed(1)}%</span>`;
                        }
                    }
                }

                const isLatest = index === 0;
                const rowClass = isLatest ? 'quarterly-latest' : '';
                const deliveryCell = hasDeliveryColumn
                    ? `<td>${(!isMultiQuarterPeriod(q) && q.quarterEnd && deliveryByQuarterEnd[q.quarterEnd] != null) ? Number(deliveryByQuarterEnd[q.quarterEnd]).toLocaleString('en-US') : '—'}</td>`
                    : '';

                return `<tr class="${rowClass}">
                    <th scope="row">${filingLink}</th>
                    <td>${formatAmount(q.totalRevenue)}</td>
                    <td>${qoqHtml}</td>
                    <td>${yoyHtml}</td>
                    <td class="${netIncomeClass}">${formatAmount(q.netIncome)}</td>
                    <td class="${operatingIncomeClass}">${formatAmount(q.operatingIncome)}</td>
                    <td>${formatAmount(q.capitalExpenditures)}</td>
                    <td class="${freeCashFlowClass}">${formatAmount(q.freeCashFlow)}</td>
                    ${deliveryCell}
                </tr>`;
            }).join('');

            historyDataHtml += `<div class="quarterly-section" tabindex="0" role="region" aria-labelledby="${tableId}">
                <table class="quarterly-table">
                    <caption id="${tableId}" class="earnings-subheading">${hasAnnualPeriod ? 'Quarterly & Annual Financials' : 'Quarterly Financials'}</caption>
                    <thead>
                        <tr>
                            <th scope="col">${hasAnnualPeriod ? 'Period' : 'Qtr'}</th>
                            <th scope="col">Revenue</th>
                            <th scope="col">QoQ</th>
                            <th scope="col">YoY</th>
                            <th scope="col">Net Inc.</th>
                            <th scope="col">Op. Inc.</th>
                            <th scope="col">CapEx</th>
                            <th scope="col">FCF</th>
                            ${hasDeliveryColumn ? `<th scope="col">${esc(deliveryColumnLabel)}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody>${quarterRows}</tbody>
                </table>
            </div>`;

            // Add S-1 specific metrics section
            if (isS1Filing && quarterly[0]) {
                const latestQ = quarterly[0];

                // Section 1: Operating Metrics
                const s1Metrics = [];

                if (latestQ.adjustedOperatingIncome != null) {
                    s1Metrics.push({ label: 'Adj. Operating Income', value: formatAmount(latestQ.adjustedOperatingIncome), tip: 'Excludes stock-based compensation and noncash charitable contributions' });
                }
                if (latestQ.customerCountOver100K != null) {
                    s1Metrics.push({ label: '$100K+ ARR Customers', value: latestQ.customerCountOver100K.toLocaleString(), tip: 'Customers generating at least $100K in annualized revenue' });
                }
                if (latestQ.customerCountOver1M != null) {
                    s1Metrics.push({ label: '$1M+ ARR Customers', value: latestQ.customerCountOver1M.toLocaleString(), tip: 'Customers generating at least $1M in annualized revenue' });
                }
                if (latestQ.customerCountOver10M != null) {
                    s1Metrics.push({ label: '$10M+ ARR Customers', value: latestQ.customerCountOver10M.toLocaleString(), tip: 'Customers generating at least $10M in annualized revenue' });
                }
                if (latestQ.revenuePerComputeDollar != null) {
                    s1Metrics.push({ label: 'Revenue/Compute', value: `$${latestQ.revenuePerComputeDollar.toFixed(2)}/$1`, tip: 'Revenue generated per dollar spent on computing power' });
                }

                if (s1Metrics.length > 0) {
                    const s1StatsHtml = s1Metrics.map(s => `
                        <div class="stat-item" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                            <span class="stat-label">${esc(s.label)}</span>
                            <span class="stat-value">${esc(s.value)}</span>
                        </div>
                    `).join('');
                    historyDataHtml += `<div class="earnings-subheading">S-1 Metrics</div><div class="earnings-stats-grid s1-metrics-grid">${s1StatsHtml}</div>`;
                }

                // Section 2: Revenue Growth Timeline
                if (latestQ.revenueHistory && latestQ.revenueHistory.length > 0) {
                    const growthTimeline = latestQ.revenueHistory.map(entry => {
                        const rev = formatAmount(entry.revenue);
                        const label = entry.year ? `${entry.year}` : entry.period;
                        return `<div class="growth-timeline-item">
                            <span class="growth-timeline-label">${esc(label)}</span>
                            <span class="growth-timeline-value">${rev}</span>
                        </div>`;
                    }).join('');
                    historyDataHtml += `<div class="earnings-subheading">Revenue Growth</div><div class="growth-timeline">${growthTimeline}</div>`;
                }

                // Section 3: Valuation & Context
                if (latestQ.valuationContext) {
                    const ctx = latestQ.valuationContext;
                    const ctxMetrics = [];

                    if (ctx.seriesHValuation != null) {
                        ctxMetrics.push({ label: 'Series H Valuation', value: formatAmount(ctx.seriesHValuation), tip: `${ctx.seriesHRound} raised in ${ctx.seriesHDate}` });
                    }
                    if (ctx.ipoStatus) {
                        ctxMetrics.push({ label: 'IPO Status', value: 'Filed S-1', tip: ctx.ipoStatus });
                    }

                    if (ctxMetrics.length > 0) {
                        const ctxStatsHtml = ctxMetrics.map(s => `
                            <div class="stat-item" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                                <span class="stat-label">${esc(s.label)}</span>
                                <span class="stat-value">${esc(s.value)}</span>
                            </div>
                        `).join('');
                        historyDataHtml += `<div class="earnings-subheading">Valuation & Context</div><div class="earnings-stats-grid s1-metrics-grid">${ctxStatsHtml}</div>`;
                    }

                    // Add funding history timeline
                    if (ctx.fundingHistory && ctx.fundingHistory.length > 0) {
                        const fundingTimeline = ctx.fundingHistory.map(entry => {
                            const amount = formatAmount(entry.amount);
                            const valuation = entry.valuation ? formatAmount(entry.valuation) : '—';
                            return `<div class="funding-timeline-item">
                                <span class="funding-round">${esc(entry.round)}</span>
                                <span class="funding-date">${esc(entry.date)}</span>
                                <span class="funding-amount">${amount}</span>
                                <span class="funding-valuation">${valuation}</span>
                            </div>`;
                        }).join('');
                        historyDataHtml += `<div class="earnings-subheading">Funding History</div><div class="funding-timeline"><div class="funding-timeline-header"><span class="funding-round">Round</span><span class="funding-date">Date</span><span class="funding-amount">Raised</span><span class="funding-valuation">Valuation</span></div>${fundingTimeline}</div>`;
                    }
                }

                // Section 4: Unit Economics
                if (latestQ.unitEconomics) {
                    const ue = latestQ.unitEconomics;
                    const ueMetrics = [];

                    if (ue.grossMargins != null) {
                        ueMetrics.push({ label: 'Gross Margins', value: `${(ue.grossMargins * 100).toFixed(0)}%`, tip: 'Gross profit as percentage of revenue' });
                    }
                    if (ue.monthlyBurnRate != null) {
                        ueMetrics.push({ label: 'Monthly Burn', value: formatAmount(ue.monthlyBurnRate), tip: 'Monthly cash burn rate' });
                    }
                    if (ue.cashRunwayMonths != null) {
                        const years = (ue.cashRunwayMonths / 12).toFixed(1);
                        ueMetrics.push({ label: 'Cash Runway', value: `${years} years`, tip: `${ue.cashRunwayMonths} months at current burn rate` });
                    }
                    if (ue.ltvCacRatio != null) {
                        ueMetrics.push({ label: 'LTV/CAC', value: ue.ltvCacRatio.toFixed(1) + 'x', tip: 'Lifetime value to customer acquisition cost ratio' });
                    }
                    if (ue.netDollarRetention != null) {
                        ueMetrics.push({ label: 'NDR', value: `${ue.netDollarRetention}%`, tip: 'Net dollar retention rate' });
                    }

                    if (ueMetrics.length > 0) {
                        const ueStatsHtml = ueMetrics.map(s => `
                            <div class="stat-item" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                                <span class="stat-label">${esc(s.label)}</span>
                                <span class="stat-value">${esc(s.value)}</span>
                            </div>
                        `).join('');
                        historyDataHtml += `<div class="earnings-subheading">Unit Economics</div><div class="earnings-stats-grid s1-metrics-grid">${ueStatsHtml}</div>`;
                    }
                }

                // Section 5: Compute Commitments
                if (latestQ.computeCommitments) {
                    const cc = latestQ.computeCommitments;
                    const ccMetrics = [];

                    if (cc.aggregateCommittedSpend != null) {
                        ccMetrics.push({ label: 'Committed Spend', value: formatAmount(cc.aggregateCommittedSpend), tip: `Aggregate committed compute and infrastructure purchase and lease commitments as of ${cc.asOf || 'latest'}` });
                    }
                    if (cc.dueBefore2030 != null) {
                        ccMetrics.push({ label: 'Due by 2030', value: formatAmount(cc.dueBefore2030), tip: 'Expected to be incurred before December 31, 2030' });
                    }
                    if (cc.dueNext12Months != null) {
                        ccMetrics.push({ label: 'Due Next 12 Mo', value: formatAmount(cc.dueNext12Months), tip: 'Due in the 12 months following the reporting date' });
                    }
                    if (cc.performanceObligations != null) {
                        ccMetrics.push({ label: 'Perf. Obligations', value: formatAmount(cc.performanceObligations), tip: 'Remaining performance obligations' });
                    }

                    if (ccMetrics.length > 0) {
                        const ccStatsHtml = ccMetrics.map(s => `
                            <div class="stat-item" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                                <span class="stat-label">${esc(s.label)}</span>
                                <span class="stat-value">${esc(s.value)}</span>
                            </div>
                        `).join('');
                        historyDataHtml += `<div class="earnings-subheading">Compute Commitments</div><div class="earnings-stats-grid s1-metrics-grid">${ccStatsHtml}</div>`;
                    }
                }

                // Section 6: Market Context
                if (latestQ.marketContext) {
                    const mc = latestQ.marketContext;
                    const mcMetrics = [];

                    if (mc.marketSegment) {
                        mcMetrics.push({ label: 'Market Segment', value: mc.marketSegment, tip: 'Primary market segment' });
                    }
                    if (mc.marketSize) {
                        mcMetrics.push({ label: 'TAM', value: mc.marketSize, tip: 'Total addressable market' });
                    }
                    if (mc.differentiation) {
                        mcMetrics.push({ label: 'Differentiation', value: mc.differentiation, tip: 'Key competitive advantages' });
                    }

                    if (mcMetrics.length > 0) {
                        const mcStatsHtml = mcMetrics.map(s => {
                            const isFull = s.label === 'Differentiation' || (s.value && String(s.value).length > 30);
                            return `
                            <div class="stat-item${isFull ? ' stat-item-full' : ''}" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                                <span class="stat-label">${esc(s.label)}</span>
                                <span class="stat-value">${esc(s.value)}</span>
                            </div>
                        `;
                        }).join('');
                        historyDataHtml += `<div class="earnings-subheading">Market Context</div><div class="earnings-stats-grid s1-metrics-grid">${mcStatsHtml}</div>`;

                        // Add competitors list
                        if (mc.competitors && mc.competitors.length > 0) {
                            const competitorsList = mc.competitors.join(', ');
                            historyDataHtml += `<div class="competitors-section"><span class="competitors-label">Key Competitors:</span><span class="competitors-list">${esc(competitorsList)}</span></div>`;
                        }
                    }
                }

                // Section 6: S-1 Quick Links
                if (latestQ.s1SectionLinks) {
                    const links = latestQ.s1SectionLinks;
                    const linkItems = [];

                    if (links.business) {
                        linkItems.push(`<a href="${safeHref(links.business)}" target="_blank" rel="noopener noreferrer" class="s1-link">Business</a>`);
                    }
                    if (links.management) {
                        linkItems.push(`<a href="${safeHref(links.management)}" target="_blank" rel="noopener noreferrer" class="s1-link">Management</a>`);
                    }
                    if (links.riskFactors) {
                        linkItems.push(`<a href="${safeHref(links.riskFactors)}" target="_blank" rel="noopener noreferrer" class="s1-link">Risk Factors</a>`);
                    }
                    if (links.financials) {
                        linkItems.push(`<a href="${safeHref(links.financials)}" target="_blank" rel="noopener noreferrer" class="s1-link">Financials</a>`);
                    }

                    if (linkItems.length > 0) {
                        historyDataHtml += `<div class="earnings-subheading">S-1 Quick Links</div><div class="s1-links-section">${linkItems.join('<span class="s1-link-sep"> · </span>')}</div>`;
                    }
                }

                // Section 4: Accounting Artifact Explanation
                if (latestQ.netLossAccountingArtifact != null) {
                    const artifactValue = formatAmount(latestQ.netLossAccountingArtifact);
                    const headlineLoss = latestQ.netIncome != null ? formatAmount(latestQ.netIncome) : '';
                    historyDataHtml += `<div class="accounting-note">
                        <div class="accounting-note-header">Net Loss Explained</div>
                        <div class="accounting-note-body">
                            The headline ${headlineLoss} net loss is primarily an accounting artifact: ${artifactValue} stems from changes in the fair value of convertible notes and other financing instruments as Anthropic's enterprise valuation rose. This does not reflect operating performance.
                        </div>
                    </div>`;
                }
            }
        }

        // 1c. Quarterly Operating Metrics (compute intensity, operating margin)
        if (quarterly.length > 0) {
            const metricRows = quarterly.map((q) => {
                const dateLabel = formatPeriodLabel(q);
                const rev = q.totalRevenue;
                if (rev == null || rev === 0) return '';
                if (q.computeInfrastructure == null && q.operatingMargin == null) return '';

                const computeCost = q.computeInfrastructure;
                const computePerDollar = computeCost != null
                    ? `<span class="${computeCost > rev ? 'earnings-negative' : 'earnings-positive'}">$${(computeCost / rev).toFixed(2)}</span>`
                    : '\u2014';

                const opMargin = q.operatingMargin != null
                    ? `<span class="${q.operatingMargin >= 0 ? 'earnings-positive' : 'earnings-negative'}">${(q.operatingMargin * 100).toFixed(1)}%</span>`
                    : '\u2014';

                return `<div class="earnings-growth-row">
                    <span class="growth-quarter">${esc(dateLabel)}</span>
                    <span class="growth-rev">${computePerDollar}</span>
                    <span class="growth-qoq">${opMargin}</span>
                    <span class="growth-yoy"></span>
                </div>`;
            }).filter(Boolean).join('');

            if (metricRows) {
                historyDataHtml += `<div class="earnings-subheading">Compute & Margins</div>
                    <div class="earnings-growth-header">
                        <span>Quarter</span><span>Compute / $1 Rev</span><span>Op. Margin</span><span></span>
                    </div>
                    <div class="earnings-growth-list">${metricRows}</div>`;
            }
        }

        // 1d. Revenue Mix (consumption-based vs subscription-based)
        if (indicator.revenueMix) {
            const mix = indicator.revenueMix;
            const mixRows = Object.entries(mix)
                .filter(([key]) => key !== 'source' && key !== 'notes')
                .map(([period, data]) => {
                    const label = period === 'h1_2026' ? 'H1 2026' : period;
                    const cb = data.consumptionBased != null ? formatAmount(data.consumptionBased) : '\u2014';
                    const sb = data.subscriptionBased != null ? formatAmount(data.subscriptionBased) : '\u2014';
                    const cbPct = data.consumptionPct != null ? `${data.consumptionPct}%` : '';
                    const sbPct = data.subscriptionPct != null ? `${data.subscriptionPct}%` : '';
                    return `<div class="earnings-growth-row">
                        <span class="growth-quarter">${label}</span>
                        <span class="growth-rev">${cb} <span style="font-size:0.6rem;color:var(--text-muted)">${cbPct}</span></span>
                        <span class="growth-qoq">${sb} <span style="font-size:0.6rem;color:var(--text-muted)">${sbPct}</span></span>
                        <span class="growth-yoy"></span>
                    </div>`;
                }).join('');

            if (mixRows) {
                historyDataHtml += `<div class="earnings-subheading">Revenue Mix</div>
                    <div class="earnings-growth-header">
                        <span>Period</span><span>Consumption</span><span>Subscription</span><span></span>
                    </div>
                    <div class="earnings-growth-list">${mixRows}</div>`;
            }
        }

        // 2. Recent earnings surprises (EPS beat/miss track record)
        if (reportedRecent.length > 0) {
            hasHistory = true;
            const surpriseRows = reportedRecent.map(entry => {
                const val = parseFloat(entry.surprisePercent);
                const sign = val >= 0 ? '+' : '';
                const dateLabel = entry.reportedDate ? new Date(entry.reportedDate + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
                const surpriseClass = val >= 0 ? 'surprise-positive' : 'surprise-negative';
                const act = entry.actualEPS != null ? `$${entry.actualEPS.toFixed(2)}` : '\u2014';
                const est = entry.estimatedEPS != null ? `$${entry.estimatedEPS.toFixed(2)}` : '\u2014';
                return `<div class="earnings-surprise-item">
                    <span class="surprise-date">${dateLabel}</span>
                    <span class="surprise-values">Act: <strong>${act}</strong> vs Est: ${est}</span>
                    <span class="surprise-badge ${surpriseClass}">${sign}${val.toFixed(1)}%</span>
                </div>`;
            }).join('');
            historyDataHtml += `<div class="earnings-subheading">EPS Surprises</div><div class="earnings-surprise-list">${surpriseRows}</div>`;
        }

        // 3. Key Fundamentals (Grouped by category)
        const valuationStats = [];
        const profitabilityStats = [];
        const cashFlowStats = [];
        const marketStats = [];
        const otherStats = [];

        // Valuation metrics
        if (indicator.marketCap) {
            valuationStats.push({ label: 'Mkt Cap', value: formatAmount(indicator.marketCap), tip: 'Share price times shares outstanding' });
        }
        if (indicator.trailingPE != null) {
            valuationStats.push({ label: 'Trail P/E', value: indicator.trailingPE.toFixed(1), tip: 'Trailing price-to-earnings ratio (last 12 months)' });
        }
        if (indicator.forwardPE != null) {
            valuationStats.push({ label: 'Fwd P/E', value: indicator.forwardPE.toFixed(1), tip: 'Forward price-to-earnings ratio' });
        }
        if (indicator.pegRatio != null) {
            valuationStats.push({ label: 'PEG', value: indicator.pegRatio.toFixed(2), tip: 'Price/Earnings to Growth ratio; lower is better' });
        }
        if (indicator.priceToSalesTrailing12Months != null) {
            valuationStats.push({ label: 'P/S', value: indicator.priceToSalesTrailing12Months.toFixed(1), tip: 'Price divided by revenue per share over the last year' });
        }
        if (indicator.priceToBook != null) {
            valuationStats.push({ label: 'P/B', value: indicator.priceToBook.toFixed(1), tip: 'Price divided by book value per share' });
        }
        if (indicator.targetMeanPrice != null) {
            const rec = indicator.recommendationKey ? ` ${indicator.recommendationKey.toUpperCase()}` : '';
            valuationStats.push({ label: 'Target', value: `$${indicator.targetMeanPrice.toFixed(0)}${rec}`, tip: 'Consensus analyst price target and recommendation' });
        }
        if (indicator.targetLowPrice != null && indicator.targetHighPrice != null) {
            valuationStats.push({ label: 'Target Range', value: `$${indicator.targetLowPrice.toFixed(0)}–$${indicator.targetHighPrice.toFixed(0)}`, tip: 'Lowest and highest analyst price targets' });
        }
        if (indicator.targetMedianPrice != null) {
            valuationStats.push({ label: 'Target Median', value: `$${indicator.targetMedianPrice.toFixed(0)}`, tip: 'Median analyst price target' });
        }
        if (indicator.latestPrice != null && indicator.targetMeanPrice != null && indicator.targetMeanPrice !== 0) {
            const upside = ((indicator.targetMeanPrice - indicator.latestPrice) / indicator.latestPrice) * 100;
            valuationStats.push({ label: 'To Target', value: `${upside >= 0 ? '+' : ''}${upside.toFixed(0)}%`, tip: 'Upside/downside to the consensus mean price target' });
        }
        if (indicator.numberOfAnalystOpinions != null) {
            const recLabels = { 1: 'Strong Buy', 2: 'Buy', 3: 'Hold', 4: 'Sell', 5: 'Strong Sell' };
            const recLabel = indicator.recommendationMean != null
                ? (recLabels[Math.round(indicator.recommendationMean)] || '')
                : (indicator.recommendationKey && indicator.recommendationKey !== 'none' ? indicator.recommendationKey.toUpperCase() : '');
            const analystValue = recLabel ? `${indicator.numberOfAnalystOpinions} · ${recLabel}` : `${indicator.numberOfAnalystOpinions}`;
            valuationStats.push({ label: 'Analysts', value: analystValue, tip: 'Number of analyst opinions and the consensus recommendation' });
        }

        // Profitability metrics
        if (indicator.grossMargins != null) {
            profitabilityStats.push({ label: 'Gross Marg', value: `${(indicator.grossMargins * 100).toFixed(1)}%`, tip: 'Gross profit divided by revenue' });
        }
        if (indicator.operatingMargins != null) {
            profitabilityStats.push({ label: 'Op Marg', value: `${(indicator.operatingMargins * 100).toFixed(1)}%`, tip: 'Operating profit divided by revenue' });
        }
        if (indicator.profitMargins != null) {
            profitabilityStats.push({ label: 'Profit Marg', value: `${(indicator.profitMargins * 100).toFixed(1)}%`, tip: 'Net profit divided by revenue' });
        }
        if (indicator.returnOnEquity != null) {
            profitabilityStats.push({ label: 'ROE', value: `${(indicator.returnOnEquity * 100).toFixed(1)}%`, tip: 'Net income divided by shareholder equity' });
        }
        if (indicator.returnOnAssets != null) {
            profitabilityStats.push({ label: 'ROA', value: `${(indicator.returnOnAssets * 100).toFixed(1)}%`, tip: 'Net income divided by total assets' });
        }

        // Cash Flow metrics
        if (indicator.freeCashflow != null) {
            cashFlowStats.push({ label: 'FCF', value: formatAmount(indicator.freeCashflow), tip: 'Operating cash flow minus capital expenditures' });
        }
        if (indicator.operatingCashflow != null) {
            cashFlowStats.push({ label: 'Op CF', value: formatAmount(indicator.operatingCashflow), tip: 'Cash generated from operating activities' });
        }
        if (indicator.totalCash != null && indicator.totalDebt != null) {
            cashFlowStats.push({ label: 'Cash/Debt', value: `${formatAmount(indicator.totalCash)} / ${formatAmount(indicator.totalDebt)}`, tip: 'Total cash vs total debt on balance sheet' });
        }
        if (indicator.debtToEquity != null) {
            cashFlowStats.push({ label: 'D/E', value: indicator.debtToEquity.toFixed(1), tip: 'Total debt divided by shareholder equity, as reported' });
        }

        // Market data
        if (indicator.fiftyDayAverage != null) {
            marketStats.push({ label: '50D Avg', value: `$${indicator.fiftyDayAverage.toFixed(2)}`, tip: '50-day moving average share price' });
        }
        if (indicator.twoHundredDayAverage != null) {
            marketStats.push({ label: '200D Avg', value: `$${indicator.twoHundredDayAverage.toFixed(2)}`, tip: '200-day moving average share price' });
        }
        if (indicator.beta != null) {
            marketStats.push({ label: 'Beta', value: indicator.beta.toFixed(2), tip: '5-year monthly beta versus the market' });
        }
        if (indicator.averageVolume != null) {
            marketStats.push({ label: 'Avg Vol', value: formatCount(indicator.averageVolume), tip: 'Average daily share volume' });
        }
        if (indicator.sharesShort != null) {
            marketStats.push({ label: 'Short Int', value: `${formatCount(indicator.sharesShort)} sh`, tip: 'Shares currently sold short' });
        }
        if (indicator.fullTimeEmployees != null) {
            marketStats.push({ label: 'Employees', value: indicator.fullTimeEmployees.toLocaleString('en-US'), tip: 'Full-time employees' });
        }
        if (indicator.fiftyTwoWeekLow != null && indicator.fiftyTwoWeekHigh != null) {
            marketStats.push({ label: '52W Range', value: `$${indicator.fiftyTwoWeekLow.toFixed(0)}–$${indicator.fiftyTwoWeekHigh.toFixed(0)}`, tip: '52-week low and high stock price' });
        }

        // Other metrics
        if (indicator.currentRatio != null) {
            otherStats.push({ label: 'Curr Ratio', value: indicator.currentRatio.toFixed(2), tip: 'Current assets divided by current liabilities' });
        }
        if (indicator.quickRatio != null) {
            otherStats.push({ label: 'Quick Ratio', value: indicator.quickRatio.toFixed(2), tip: 'Liquidity ratio excluding inventories' });
        }
        if (indicator.dividendYield != null && indicator.dividendYield > 0) {
            otherStats.push({ label: 'Div Yield', value: `${indicator.dividendYield.toFixed(2)}%`, tip: 'Annual dividend yield' });
        }
        if (indicator.dividendRate != null) {
            otherStats.push({ label: 'Div Rate', value: `$${indicator.dividendRate.toFixed(2)}/sh`, tip: 'Annual dividend per share' });
        }
        if (indicator.payoutRatio != null) {
            otherStats.push({ label: 'Payout', value: `${(indicator.payoutRatio * 100).toFixed(0)}%`, tip: 'Proportion of earnings paid out as dividends' });
        }
        if (indicator.exDividendDate) {
            const exDate = new Date(indicator.exDividendDate + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
            otherStats.push({ label: 'Ex-Div', value: exDate, tip: 'Ex-dividend date' });
        }

        const renderStatsGroup = (stats, groupName) => {
            if (stats.length === 0) return '';
            const statsHtml = stats.map(s => `
                <div class="stat-item" title="${escAttr(s.tip)}" aria-label="${escAttr(s.label + ': ' + s.value)}">
                    <span class="stat-label">${esc(s.label)}</span>
                    <span class="stat-value">${esc(s.value)}</span>
                </div>
            `).join('');
            return `<div class="earnings-subheading">${groupName}</div><div class="earnings-stats-grid">${statsHtml}</div>`;
        };

        if (valuationStats.length > 0 || profitabilityStats.length > 0 || cashFlowStats.length > 0 || marketStats.length > 0 || otherStats.length > 0) {
            hasHistory = true;
            historyDataHtml += renderStatsGroup(valuationStats, 'Valuation');
            historyDataHtml += renderStatsGroup(profitabilityStats, 'Profitability');
            historyDataHtml += renderStatsGroup(cashFlowStats, 'Cash Flow');
            historyDataHtml += renderStatsGroup(marketStats, 'Market Data');
            historyDataHtml += renderStatsGroup(otherStats, 'Other');
        }

        return { latestDataHtml, historyDataHtml, hasHistory };
    }

    /* Expanded sections (quarterly table, S-1 blocks, fundamentals) are heavy
       and hidden until the card is expanded, so render() returns a placeholder
       and the built HTML is injected on first expand via ensureHistory(). */
    const pendingHistoryHtml = new Map();
    const LAZY_HISTORY_HTML = '<div class="earnings-lazy-history" data-lazy-history="1"></div>';

    function render(indicator) {
        const { latestDataHtml, historyDataHtml, hasHistory } = renderEarnings(indicator);
        if (hasHistory) pendingHistoryHtml.set(indicator.name, historyDataHtml);
        return {
            latestDataHtml,
            historyDataHtml: hasHistory ? LAZY_HISTORY_HTML : '',
            hasHistory
        };
    }

    function ensureHistory(cardEl) {
        if (!cardEl || !cardEl.querySelector('[data-lazy-history]')) return;
        const name = cardEl.getAttribute('data-indicator-name');
        const html = name ? pendingHistoryHtml.get(name) : null;
        if (html == null) return;
        const container = cardEl.querySelector('.data-rows-container');
        if (container) container.innerHTML = html;
        pendingHistoryHtml.delete(name);
    }

    // --- Card-level hooks used by indicators.js ---
    // indicators.js owns the shared card shell; everything earnings-specific
    // (detection, badges, sparkline, change buttons, links, naming) lives here.

    function handles(indicator) {
        return !!(indicator && indicator.category === 'Earnings');
    }

    function isNew(indicator) {
        return indicator.isNew;
    }

    function sparklineValues(indicator) {
        if (!Array.isArray(indicator.priceHistory)) return [];
        const closes = indicator.priceHistory
            .map(entry => entry && parseFloat(entry.close))
            .filter(value => !Number.isNaN(value));
        // ~250 daily closes serialize into every card's data attribute; the
        // canvas sparkline is visually identical at ~64 points.
        const MAX_POINTS = 64;
        if (closes.length <= MAX_POINTS) return closes;
        const step = closes.length / MAX_POINTS;
        const sampled = [];
        for (let i = 0; i < MAX_POINTS; i++) sampled.push(closes[Math.floor(i * step)]);
        sampled.push(closes[closes.length - 1]);
        return sampled;
    }

    function changeIndicators(indicator) {
        const quarterly = indicator.quarterlyFinancials || [];
        let result = '';
        if (quarterly.length >= 2 && quarterly[0].totalRevenue && quarterly[1].totalRevenue
            && periodTypeOf(quarterly[0]) === 'quarter' && periodTypeOf(quarterly[1]) === 'quarter') {
            const r0 = quarterly[0].totalRevenue;
            const r1 = quarterly[1].totalRevenue;
            const qoq = ((r0 - r1) / Math.abs(r1)) * 100;
            const qoqInfo = formatChangeIndicator(qoq);
            result += buildChangeMetricButton('QoQ', qoqInfo, 'Quarter-over-Quarter Revenue (SEC)');
        }
        if (quarterly.length >= 1 && quarterly[0].quarterEnd && quarterly[0].totalRevenue) {
            const d0 = new Date(quarterly[0].quarterEnd + 'T00:00:00Z');
            const r0 = quarterly[0].totalRevenue;
            let yoyPast = null;
            for (let i = 1; i < quarterly.length; i++) {
                const past = quarterly[i];
                if (periodTypeOf(past) !== periodTypeOf(quarterly[0])) continue;
                if (past.quarterEnd && past.totalRevenue) {
                    const dp = new Date(past.quarterEnd + 'T00:00:00Z');
                    const diffDays = Math.abs((d0.getTime() - dp.getTime()) / (24 * 3600 * 1000) - 365);
                    if (diffDays <= 50) {
                        yoyPast = past;
                        break;
                    }
                }
            }
            // A quarter taken from an earnings release carries its own
            // prior-year comparative, because no 10-Q exists for it yet.
            if (!yoyPast && periodTypeOf(quarterly[0]) === 'quarter' && quarterly[0].priorYear && quarterly[0].priorYear.totalRevenue) {
                yoyPast = quarterly[0].priorYear;
            }
            if (yoyPast) {
                const yoy = ((r0 - yoyPast.totalRevenue) / Math.abs(yoyPast.totalRevenue)) * 100;
                const yoyInfo = formatChangeIndicator(yoy);
                const yoyTitle = isAnnualPeriod(quarterly[0])
                    ? 'Year-over-Year Revenue (annual, SEC)'
                    : 'Year-over-Year Revenue (SEC)';
                result += buildChangeMetricButton('YoY', yoyInfo, yoyTitle);
            }
        }
        return result;
    }

    function cleanCompanyName(name) {
        if (!name) return '';
        if (name.includes('Space') && name.includes('Exploration')) return 'SpaceX';
        let c = name.replace(/,?\s*(?:Inc\.?|Corp\.?|Corporation|Co\.?|Company|Holdings|Technologies|LLC|Ltd\.?)\b.*$/i, '').trim();
        c = c.replace(/^The\s+/i, '');
        return c;
    }

    function displayName(indicator) {
        return cleanCompanyName(indicator.company);
    }

    function whyHtml(indicator, explanation) {
        return indicator.company
            ? `<div class="indicator-explanation-header">About</div><div class="indicator-explanation-body">${sanitize(explanation)}</div>`
            : '';
    }

    function quickLinksHtml(indicator, url, sourceLinks) {
        const quickActions = [];
        if (indicator.ticker) {
            quickActions.push(`<a href="https://www.perplexity.ai/finance/${escAttr(encodeURIComponent(indicator.ticker))}" target="_blank" rel="noopener noreferrer" class="quick-action-link">Perplexity</a>`);
        }
        if (url) {
            quickActions.push(`<a href="${safeHref(url)}" target="_blank" rel="noopener noreferrer" class="quick-action-link">Yahoo</a>`);
        }
        if (indicator.ticker) {
            const googleUrl = indicator.googleFinanceUrl || `https://www.google.com/finance/quote/${encodeURIComponent(indicator.ticker)}`;
            quickActions.push(`<a href="${safeHref(googleUrl)}" target="_blank" rel="noopener noreferrer" class="quick-action-link">Google</a>`);
        }
        if (indicator.transcriptUrl) {
            quickActions.push(`<a href="${safeHref(indicator.transcriptUrl)}" target="_blank" rel="noopener noreferrer" class="quick-action-link">Transcript</a>`);
        }
        // SEC link: use CIK browse page (shows all filings, including latest) when available,
        // otherwise fall back to the latest quarterly filing URL
        if (indicator.cik) {
            const secUrl = `https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(String(indicator.cik).padStart(10, '0'))}`;
            quickActions.push(`<a href="${safeHref(secUrl)}" target="_blank" rel="noopener noreferrer" class="quick-action-link">SEC</a>`);
        } else if (indicator.quarterlyFinancials && indicator.quarterlyFinancials.length > 0 && indicator.quarterlyFinancials[0].filingUrl) {
            quickActions.push(`<a href="${safeHref(indicator.quarterlyFinancials[0].filingUrl)}" target="_blank" rel="noopener noreferrer" class="quick-action-link">SEC</a>`);
        }

        const actionsHtml = quickActions.length > 0 ? quickActions.join('<span class="quick-action-sep">·</span>') : sourceLinks;
        return `<div class="indicator-explanation-body">${actionsHtml}</div>`;
    }

    function wrapFrontRows(html) {
        return `<div class="earnings-front-grid">${html}</div>`;
    }

    function cardClass() {
        return ' earnings-card';
    }

    return {
        render,
        ensureHistory,
        handles,
        isNew,
        sparklineValues,
        changeIndicators,
        displayName,
        whyHtml,
        quickLinksHtml,
        wrapFrontRows,
        cardClass,
        suppressMonthBadge: true
    };
})();
