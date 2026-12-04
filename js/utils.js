// Utility functions for formatting and data manipulation

const DEFAULT_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// Helper: Check if a value contains valid data
function isValidData(value) {
    return value && value !== '' && !value.startsWith('TBD');
}

// Helper: Format Y-axis tick values with K/M/B suffix
function formatYAxisTick(value) {
    if (value >= 1000000000) return (value / 1000000000).toFixed(1) + 'B';
    if (value >= 1000000) return (value / 1000000).toFixed(1) + 'M';
    if (value >= 1000) return (value / 1000).toFixed(1) + 'K';
    return value.toLocaleString();
}

function formatChangeIndicator(percentChange) {
    if (percentChange === null || percentChange === undefined || Math.abs(percentChange) < 0.05) {
        return { formatted: '—', cssClass: 'change-neutral', direction: 0 };
    }
    const formatted = `${percentChange >= 0 ? '+' : ''}${percentChange.toFixed(1)}%`;
    const isPositive = percentChange > 0;
    return {
        formatted,
        cssClass: isPositive ? 'change-positive' : 'change-negative',
        direction: isPositive ? 1 : -1
    };
}

function extractNumericValue(value) {
    if (!value || value === '' || value.startsWith('TBD') || value === '—') return null;
    let cleanValue = value.toString().replace(/\$/g, '').replace(/^\+/g, '').replace(/[A-Za-z]/g, '').trim().replace(/,/g, '');
    const num = parseFloat(cleanValue);
    return isNaN(num) ? null : num;
}

function formatCompactNumber(num) {
    if (num === null || num === undefined) return '—';
    const absNum = Math.abs(num);
    if (absNum >= 1000000000) return (num >= 0 ? '+' : '') + (absNum / 1000000000).toFixed(1) + 'B';
    if (absNum >= 1000000) return (num >= 0 ? '+' : '') + (absNum / 1000000).toFixed(1) + 'M';
    if (absNum >= 1000) {
        const kValue = num / 1000;
        if (absNum < 100000) return (num >= 0 ? '+' : '') + kValue.toFixed(1).replace(/\.0$/, '') + 'K';
        return (num >= 0 ? '+' : '') + Math.round(kValue) + 'K';
    }
    return (num >= 0 ? '+' : '') + num.toFixed(2).replace('.00', '');
}

// Returns sorted year keys (newest first) for year-nested indicator data
function getYearKeys(indicator) {
    return Object.keys(indicator)
        .filter(key => /^\d{4}$/.test(key))
        .map(key => parseInt(key, 10))
        .sort((a, b) => b - a);
}

// Calculate days since approximate release date
function calcDaysOld(year, monthIndex, releaseDay) {
    const releaseDate = new Date(year, monthIndex, releaseDay);
    const daysOld = Math.floor((Date.now() - releaseDate) / (1000 * 60 * 60 * 24));
    return daysOld >= 0 ? daysOld : 9999;
}

// Get latest data point from indicator (handles year-nested and flat)
function getLatestDataPoint(indicator, MONTHS = DEFAULT_MONTHS) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = getYearKeys(indicator);
    const releaseDay = indicator.releaseDay && indicator.releaseDay > 0 ? indicator.releaseDay : 15;

    for (const year of yearKeys) {
        const yearData = indicator[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            for (let qi = QUARTERS.length - 1; qi >= 0; qi--) {
                const value = yearData[QUARTERS[qi]];
                if (isValidData(value)) {
                    const monthIndex = qi * 3; // approximate month for days-old calc
                    return { value, numeric: extractNumericValue(value), year, month: QUARTERS[qi], monthIndex, daysOld: calcDaysOld(year, monthIndex, releaseDay) };
                }
            }
        } else {
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const month = MONTHS[i];
                const value = yearData[month];
                if (isValidData(value)) {
                    return { value, numeric: extractNumericValue(value), year, month, monthIndex: i, daysOld: calcDaysOld(year, i, releaseDay) };
                }
            }
        }
    }
    // Flat fallback
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    for (let i = MONTHS.length - 1; i >= 0; i--) {
        const month = MONTHS[i];
        const value = indicator[month];
        if (isValidData(value)) {
            const dataYear = i > currentMonth ? currentYear - 1 : currentYear;
            return { value, numeric: extractNumericValue(value), year: dataYear, month, monthIndex: i, daysOld: calcDaysOld(dataYear, i, releaseDay) };
        }
    }
    return null;
}

function calculatePercentChange(currentValue, previousValue) {
    if (previousValue === 0) return null;
    const numberChange = currentValue - previousValue;
    const denominator = previousValue < 0 ? Math.abs(previousValue) : previousValue;
    return { percentChange: (numberChange / denominator) * 100, numberChange };
}

function calculateMoMChange(indicator, MONTHS = DEFAULT_MONTHS) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = getYearKeys(indicator);
    const points = [];
    const coveredFlatMonths = new Set();

    for (const year of yearKeys) {
        for (let i = MONTHS.length - 1; i >= 0; i--) {
            const month = MONTHS[i];
            const value = indicator[year]?.[month];
            if (isValidData(value)) coveredFlatMonths.add(month);
        }
    }

    // Build one point per year, using quarterly keys (q1-q4) when a year has
    // them and monthly keys otherwise. This lets a single indicator mix an
    // annual/monthly history with newer quarterly releases.
    for (const year of yearKeys) {
        const yearData = indicator[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            QUARTERS.forEach((quarter, qi) => {
                const value = yearData[quarter];
                if (isValidData(value)) points.push({ value, numeric: extractNumericValue(value), year, periodIndex: qi, kind: 'quarter' });
            });
        } else {
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const month = MONTHS[i];
                const value = yearData[month];
                if (isValidData(value)) points.push({ value, numeric: extractNumericValue(value), year, periodIndex: i, kind: 'month' });
            }
        }
    }

    for (let i = MONTHS.length - 1; i >= 0; i--) {
        const month = MONTHS[i];
        if (coveredFlatMonths.has(month)) continue;
        const value = indicator[month];
        if (isValidData(value)) points.push({ value, numeric: extractNumericValue(value), year: null, periodIndex: i, kind: 'month' });
    }

    if (points.length < 2) return null;
    points.sort((a, b) => {
        const ya = a.year !== null ? a.year : 2025;
        const yb = b.year !== null ? b.year : 2025;
        if (ya !== yb) return ya - yb;
        return a.periodIndex - b.periodIndex;
    });
    const current = points[points.length - 1];
    const previous = points[points.length - 2];
    if (current.numeric === null || previous.numeric === null || previous.numeric === 0) return null;

    const { percentChange, numberChange } = calculatePercentChange(current.numeric, previous.numeric);
    return { percentChange, numberChange, currentRawValue: current.value };
}

function calculateYoYChange(indicator, MONTHS = DEFAULT_MONTHS) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = getYearKeys(indicator);

    // Find the latest point, quarter-aware.
    let latest = null;
    for (const year of yearKeys) {
        const yearData = indicator[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            for (let qi = QUARTERS.length - 1; qi >= 0; qi--) {
                const value = yearData[QUARTERS[qi]];
                if (isValidData(value)) { latest = { kind: 'quarter', year, quarter: QUARTERS[qi], value, numeric: extractNumericValue(value) }; break; }
            }
        } else if (!latest) {
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const value = yearData[MONTHS[i]];
                if (isValidData(value)) { latest = { kind: 'month', year, month: MONTHS[i], monthIndex: i, value, numeric: extractNumericValue(value) }; break; }
            }
        }
        if (latest) break;
    }
    if (!latest || latest.numeric === null) return null;

    if (latest.kind === 'quarter') {
        const previousYearData = indicator[latest.year - 1];
        const yearBackValue = previousYearData ? previousYearData[latest.quarter] : undefined;
        const yearBackNumeric = extractNumericValue(yearBackValue);
        if (!isValidData(yearBackValue) || yearBackNumeric === null || yearBackNumeric === 0) return null;
        const changeResult = calculatePercentChange(latest.numeric, yearBackNumeric);
        return changeResult ? { percentChange: changeResult.percentChange, numberChange: changeResult.numberChange, currentRawValue: latest.value } : null;
    }

    // Monthly path: try the latest month first, then fall back to previous months.
    for (let offset = 0; offset < MONTHS.length; offset++) {
        const monthIndex = (latest.monthIndex - offset + MONTHS.length) % MONTHS.length;
        const checkMonth = MONTHS[monthIndex];

        let checkYear = latest.year;
        if (monthIndex > latest.monthIndex) {
            checkYear = latest.year - 1;
        }

        const value = indicator[checkYear]?.[checkMonth];
        if (!isValidData(value)) continue;
        const currentNumeric = extractNumericValue(value);
        if (currentNumeric === null) continue;

        const previousYearData = indicator[checkYear - 1];
        const yearBackValue = (previousYearData && previousYearData[checkMonth] !== undefined) ? previousYearData[checkMonth] : indicator[checkMonth];
        const yearBackNumeric = extractNumericValue(yearBackValue);
        if (!isValidData(yearBackValue) || yearBackNumeric === null || yearBackNumeric === 0) continue;

        const changeResult = calculatePercentChange(currentNumeric, yearBackNumeric);
        if (changeResult) {
            return { percentChange: changeResult.percentChange, numberChange: changeResult.numberChange, currentRawValue: value };
        }
    }

    return null;
}

function calculateAllMonthlyChanges(indicator, MONTHS = DEFAULT_MONTHS) {
    const changes = [];
    const seen = new Set();
    const yearKeys = getYearKeys(indicator).sort((a, b) => a - b);

    const nestedMonths = new Set();
    for (const year of yearKeys) for (let i = 0; i < MONTHS.length; i++) {
        const month = MONTHS[i];
        const value = indicator[year]?.[month];
        if (isValidData(value) && extractNumericValue(value) !== null) nestedMonths.add(`${year}-${month}`);
    }
    const nestedMonthNames = new Set([...nestedMonths].map(k => k.split('-')[1]));

    const allValues = [];
    for (let i = 0; i < MONTHS.length; i++) {
        const month = MONTHS[i];
        if (nestedMonthNames.has(month)) continue;
        const value = extractNumericValue(indicator[month]);
        if (value !== null && !seen.has(`flat-${month}`)) { seen.add(`flat-${month}`); allValues.push({ value, month, year: null, monthIndex: i }); }
    }
    for (const year of yearKeys) for (let i = 0; i < MONTHS.length; i++) {
        const month = MONTHS[i], key = `${year}-${month}`;
        if (!nestedMonths.has(key)) continue;
        const value = extractNumericValue(indicator[year]?.[month]);
        if (value !== null && !seen.has(key)) { seen.add(key); allValues.push({ value, month, year, monthIndex: i }); }
    }

    for (let i = 1; i < allValues.length; i++) {
        const change = allValues[i].value - allValues[i - 1].value;
        changes.push({ month: allValues[i].month, change, formatted: formatCompactNumber(change) });
    }
    return changes;
}

// Export to global scope for use in other modules
window.DataUtils = {
    getLatestMonthForIndicator: (indicator, MONTHS) => {
        const dp = getLatestDataPoint(indicator, MONTHS);
        return dp ? { monthIndex: dp.monthIndex, monthName: dp.month, daysOld: dp.daysOld } : { monthIndex: -1, monthName: 'none', daysOld: 99999 };
    },
    calculateMoMChange,
    calculateYoYChange,
    calculateAllMonthlyChanges,
    DEFAULT_MONTHS,
    TEAM_COLORS: {
        'ARI': '#97233F', 'ATL': '#A71930', 'BAL': '#241773', 'BUF': '#00338D',
        'CAR': '#0085CA', 'CHI': '#0B162A', 'CIN': '#FB4F14', 'CLE': '#311D00',
        'DAL': '#003594', 'DEN': '#FB4F14', 'DET': '#0076B6', 'GB': '#203731',
        'HOU': '#03202F', 'IND': '#002C5F', 'JAX': '#006778', 'KC': '#E31837',
        'LAC': '#0080C6', 'LAR': '#003594', 'LA': '#003594', 'LV': '#000000', 'MIA': '#008E97',
        'MIN': '#4F2683', 'NE': '#002244', 'NO': '#D3BC8D', 'NYG': '#0B2265',
        'NYJ': '#125740', 'PHI': '#004C54', 'PIT': '#FFB612', 'SEA': '#002244',
        'SF': '#AA0000', 'TB': '#D50A0A', 'TEN': '#4B925E', 'WAS': '#5A1414'
    }
};