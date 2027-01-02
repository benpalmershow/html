// TypeScript declarations for window.DataUtils financial/indicator math module
// Generated from js/html-utils.js - numeric parsing, MoM/YoY/change calculations,
// indicator data-point lookup, and Y-axis tick formatting.

export interface DataUtils {
    isValidData(value: string | number | null | undefined): boolean;
    formatYAxisTick(value: number): string;
    formatChangeIndicator(percentChange: number): {
        formatted: string;
        cssClass: 'change-positive' | 'change-negative' | 'change-neutral';
        direction: 1 | -1 | 0;
    };
    extractNumericValue(value: string | number): number | null;
    formatCompactNumber(num: number | null | undefined): string;
    getYearKeys(indicator: Record<string, any>): number[];
    calcDaysOld(year: number, monthIndex: number, releaseDay: number): number;
    getLatestDataPoint(indicator: Record<string, any>, MONTHS?: string[]): {
        value: string | null;
        numeric: number | null;
        year: number;
        month: string;
        monthIndex: number;
        daysOld: number;
    } | null;
    calculatePercentChange(currentValue: number, previousValue: number): {
        percentChange: number | null;
        numberChange: number;
    };
    calculateMoMChange(indicator: Record<string, any>, MONTHS?: string[]): {
        percentChange: number | null;
        numberChange: number | null;
        currentRawValue: string | null;
    } | null;
    calculateYoYChange(indicator: Record<string, any>, MONTHS?: string[]): {
        percentChange: number | null;
        numberChange: number | null;
        currentRawValue: string | null;
    } | null;
    calculateAllMonthlyChanges(indicator: Record<string, any>, MONTHS?: string[]): Array<{
        month: string;
        change: number;
        formatted: string;
    }> | null;
    DEFAULT_MONTHS: string[];
    TEAM_COLORS: Record<string, string>;
}