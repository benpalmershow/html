// TypeScript declarations for window.HtmlUtils HTML/sanitization module
// Generated from js/html-utils.js - escapeHtml, escapeAttr, safeUrl, sanitizeHtml,
// parseFrontmatter, formatRelativeDate, titleCaseCategory, formatDate, formatDateShort,
// formatTimeAgoCompact, parseNumericValue, getBinaryPair, getBinaryProbabilityEntries,
// probabilityPercent, and other HTML/text helpers.

export interface HtmlUtils {
    escapeHtml(text: string | null | undefined): string;
    escapeAttr(text: string | null | undefined): string;
    safeUrl(url: string): string;
    sanitizeHtml(html: string, options?: { dompurify?: any }): string;
    parseFrontmatter(md: string): { metadata: Record<string, string>; contentMd: string };
    formatRelativeDate(dateString: string): string;
    titleCaseCategory(category: string): string;
    formatDate(dateString: string, formatType?: 'short' | 'full'): string;
    formatDateShort(date: string): string;
    formatTimeAgoCompact(dateString: string): string;
    parseNumericValue(value: string | number): number | null;
    getBinaryPair(entry: Record<string, any> | null): { yes: number | null; no: number | null } | null;
    getBinaryProbabilityEntries(indicator: Record<string, any> | null): Array<[date: string, pair: { yes: number | null; no: number | null }]>;
    probabilityPercent(value: number | string | null): number;
    waitForMarked(): Promise<void>;
    loadComponentHtml(path: string): Promise<string>;
    loadComponentToElement(path: string, selector: Element | string): void;
    injectHeadElements(path: string): Promise<void>;
    injectScriptsFromComponent(path: string): void;
    loadScriptOnce(src: string): Promise<void>;
}

// Browser global declarations
declare global {
    interface Window {
        HtmlUtils: HtmlUtils;
        DataUtils: DataUtils;
        MarkdownUtils: {
            escapeHtml: (value: string) => string;
            escapeAttr: (value: string) => string;
            sanitizeHtml: (html: string) => string;
            slugify: (text: string) => string;
            stripFrontmatter: (md: string) => string;
            getAttr: (tag: string, name: string) => string;
            imageSize: (src: string) => [number, number] | null;
            knownImageSize: (src: string) => [number, number] | null;
            renderTableRows: (rows: string) => string;
            renderTitle: (title: string, link?: string) => string;
            parseInline: (text: string, autolink: boolean) => string;
            parseMarkdown: (markdown: string, options?: {}) => string;
            normalizeImages: (html: string) => string;
            normalizeIframes: (html: string) => string;
            normalizeVideoLinks: (html: string) => string;
            normalizeAnchors: (html: string) => string;
            normalizeContent: (html: string) => string;
            rewriteLinks: (html: string, rewrite: (url: string) => string) => string;
            fetchMarkdown: (path: string) => Promise<string>;
            videoEmbedUrl: (url: string) => string;
            withEmbedClientParams: (src: string, origin?: string) => string;
        };
    }
}
export {};