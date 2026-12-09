// Color scale utilities for dynamic indicator coloring

/**
 * CPI YoY color scale: deflation blue, low green, target yellow, high orange/red
 * @param {number} pct - Year-over-year percentage change
 * @returns {string} Hex color
 */
function getCpiYoyColor(pct) {
    if (pct < 0) return 'var(--signal-blue, #1d4ed8)';         // blue - deflation
    if (pct <= 2) return 'var(--signal-positive, #15803d)';    // green - low inflation
    if (pct <= 3) return 'var(--signal-amber, #92400e)';       // amber - target range
    if (pct <= 4) return 'var(--signal-orange, #c2410c)';      // orange - above target
    if (pct <= 5) return 'var(--signal-negative, #c81e1e)';    // red - high
    return 'var(--signal-red-deep, #991b1b)';                   // dark red - very high
}

/**
 * Real GDP growth (SAAR) color scale: contraction blue, weak growth green,
 * accelerating growth warms through yellow/orange to red for very hot prints.
 * @param {number} pct - Annualized quarterly growth rate
 * @returns {string} CSS color value
 */
function getGdpGrowthColor(pct) {
    if (pct < 0) return 'var(--signal-blue, #1d4ed8)';         // blue - contraction
    if (pct < 2) return 'var(--signal-positive, #15803d)';     // green - weak
    if (pct < 3) return 'var(--signal-lime, #3f6212)';         // lime-green
    if (pct < 4) return 'var(--signal-amber, #92400e)';        // amber
    if (pct < 5) return 'var(--signal-orange, #c2410c)';       // orange
    if (pct < 6) return 'var(--signal-negative, #c81e1e)';     // red
    return 'var(--signal-red-deep, #991b1b)';                   // dark red - very hot
}

/**
 * SCE Inflation Expectations (1-Year) color scale: below 2% blue (deflation risk),
 * 2-3% green (Fed target range), 3-4% yellow (above target), 4-5% orange, 5-6% red, above 6% dark red.
 * @param {number} pct - Expected inflation rate (1-year ahead)
 * @returns {string} CSS color value
 */
function getSceInflationColor(pct) {
    if (pct < 2) return 'var(--signal-blue, #1d4ed8)';         // blue - below target
    if (pct <= 3) return 'var(--signal-positive, #15803d)';    // green - target range
    if (pct <= 4) return 'var(--signal-amber, #92400e)';       // amber - above target
    if (pct <= 5) return 'var(--signal-orange, #c2410c)';      // orange
    if (pct <= 6) return 'var(--signal-negative, #c81e1e)';    // red
    return 'var(--signal-red-deep, #991b1b)';                   // dark red - very high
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