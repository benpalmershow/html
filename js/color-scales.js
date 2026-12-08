// Color scale utilities for dynamic indicator coloring

/**
 * CPI YoY color scale: deflation blue, low green, target yellow, high orange/red
 * @param {number} pct - Year-over-year percentage change
 * @returns {string} Hex color
 */
function getCpiYoyColor(pct) {
    if (pct < 0) return '#3b82f6';         // blue - deflation
    if (pct <= 2) return '#22c55e';        // green - low inflation
    if (pct <= 3) return '#eab308';        // yellow - target range
    if (pct <= 4) return '#f97316';        // orange - above target
    if (pct <= 5) return '#ef4444';        // red - high
    return '#b91c1c';                       // dark red - very high
}

/**
 * Real GDP growth (SAAR) color scale: contraction blue, weak growth green,
 * accelerating growth warms through yellow/orange to red for very hot prints.
 * @param {number} pct - Annualized quarterly growth rate
 * @returns {string} Hex color
 */
function getGdpGrowthColor(pct) {
    if (pct < 0) return '#3b82f6';         // blue - contraction
    if (pct < 2) return '#22c55e';         // green - weak
    if (pct < 3) return '#84cc16';         // lime-green
    if (pct < 4) return '#eab308';         // yellow
    if (pct < 5) return '#f97316';         // orange
    if (pct < 6) return '#ef4444';         // red
    return '#b91c1c';                       // dark red - very hot
}

/**
 * SCE Inflation Expectations (1-Year) color scale: below 2% blue (deflation risk),
 * 2-3% green (Fed target range), 3-4% yellow (above target), 4-5% orange, 5-6% red, above 6% dark red.
 * @param {number} pct - Expected inflation rate (1-year ahead)
 * @returns {string} Hex color
 */
function getSceInflationColor(pct) {
    if (pct < 2) return '#3b82f6';         // blue - below target
    if (pct <= 3) return '#22c55e';        // green - target range
    if (pct <= 4) return '#eab308';        // yellow - above target
    if (pct <= 5) return '#f97316';        // orange
    if (pct <= 6) return '#ef4444';        // red
    return '#b91c1c';                       // dark red - very high
}

// Export for browser (window) and Node (module.exports)
if (typeof window !== 'undefined') {
    window.ColorScales = {
        getCpiYoyColor,
        getGdpGrowthColor,
        getSceInflationColor
    };
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getCpiYoyColor, getGdpGrowthColor, getSceInflationColor };
}