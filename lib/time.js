'use strict';

/**
 * 날짜·숫자 표기 (한국어, Asia/Seoul 기준)
 */

const KST = 'Asia/Seoul';

function isoKst(date = new Date()) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: KST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(' ', 'T');
  return `${parts}+09:00`;
}

function kstStamp(date = new Date()) {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '-';
  const fmt = new Intl.DateTimeFormat('ko-KR', {
    timeZone: KST,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return fmt.format(d).replace(/\.$/, '');
}

function kstDate(date) {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (!d || Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: KST }).format(d);
}

/** 'YYYY-MM-DD' (KST) — GitHub 검색 쿼리에 사용 */
function kstDateOnly(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: KST }).format(date);
}

function daysBetween(fromIso, to = Date.now()) {
  const from = new Date(fromIso).getTime();
  if (Number.isNaN(from)) return 0;
  return Math.max(0, Math.round((to - from) / 86400000));
}

function compact(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  if (num === 0) return '0';
  if (num >= 1e8) return `${(num / 1e8).toFixed(num >= 1e9 ? 1 : 2)}억`;
  if (num >= 1e4) return `${(num / 1e4).toFixed(1)}만`;
  return num.toLocaleString('ko-KR');
}

function compactPerDay(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1e4) return `${(num / 1e4).toFixed(1)}만`;
  if (num >= 100) return Math.round(num).toLocaleString('ko-KR');
  if (num >= 10) return num.toFixed(0);
  return num.toFixed(1);
}

function bytes(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = num;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)}${units[i]}`;
}

module.exports = { KST, isoKst, kstStamp, kstDate, kstDateOnly, daysBetween, compact, compactPerDay, bytes };
