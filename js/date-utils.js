// Shared date formatting utilities used across the site
// Consolidates MONTHS array and date helpers from html-utils.js, financials.js, one-pager.js

'use strict';

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Format relative date (e.g., "today", "3 days ago", "in 2 weeks", "Jan 5")
function formatRelativeDate(dateString) {
  if (!dateString) return '';

  const parsedDate = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) return dateString;

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const articleDay = new Date(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate());
  const diffDays = Math.round((articleDay.getTime() - today.getTime()) / 86400000);
  const absDays = Math.abs(diffDays);

  if (diffDays === 0) return 'today';
  if (diffDays === -1) return '1 day ago';
  if (diffDays === 1) return 'tomorrow';
  if (absDays < 30) return diffDays < 0 ? `${absDays} days ago` : `in ${absDays} days`;

  const diffMonths = (articleDay.getFullYear() - today.getFullYear()) * 12 + (articleDay.getMonth() - today.getMonth());
  const absMonths = Math.abs(diffMonths);

  if (absMonths < 12) {
    if (absMonths === 0) return diffDays < 0 ? `${absDays} days ago` : `in ${absDays} days`;
    return diffMonths < 0 ? `${absMonths} month${absMonths === 1 ? '' : 's'} ago` : `in ${absMonths} month${absMonths === 1 ? '' : 's'}`;
  }

  const diffYears = articleDay.getFullYear() - today.getFullYear();
  const absYears = Math.abs(diffYears);
  return diffYears < 0 ? `${absYears} year${absYears === 1 ? '' : 's'} ago` : `in ${absYears} year${absYears === 1 ? '' : 's'}`;
}

// Format date in various styles
function formatDate(dateString, formatType = 'full') {
  const parsedDate = new Date(dateString);
  if (Number.isNaN(parsedDate.getTime())) return '';

  switch (formatType) {
    case 'short':
      return parsedDate.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' });
    case 'full':
    default:
      return parsedDate.toLocaleDateString('en-US', {
        year: 'numeric', month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
  }
}

// Format date short (time-only)
function formatDateShort(date) {
  const dateStr = date.includes('T') ? date : date + 'T00:00:00Z';
  const parsedDate = new Date(dateStr);
  const now = new Date();
  const result = parsedDate.toDateString() === now.toDateString()
    ? parsedDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'
    : parsedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return result;
}

// Format time ago in compact format
function formatTimeAgoCompact(dateString) {
  const postDate = new Date(dateString);
  if (Number.isNaN(postDate.getTime())) return '';

  const now = new Date();
  const diffMins = Math.floor((now - postDate) / 60000);
  if (diffMins < 1) return 'now';
  if (diffMins < 60) return `${diffMins}m`;
  if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h`;
  if (diffMins < 10080) return `${Math.floor(diffMins / 1440)}d`;
  return postDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

module.exports = { MONTHS, MONTH_LABELS, formatRelativeDate, formatDate, formatDateShort, formatTimeAgoCompact };

// For browser global
if (typeof window !== 'undefined') {
  window.DateUtils = {
    formatRelativeDate,
    formatDate,
    formatDateShort,
    formatTimeAgoCompact
  };
}