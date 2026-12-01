'use strict';

/**
 * 빌드 시점에 실제 GitHub API 로 만들어 둔 기준시각 스냅샷(data/snapshot.js).
 * GitHub API 가 일시 제한(429/403)에 걸렸을 때 그대로 대신 내려보내되,
 * 언제 받은 데이터인지(capturedAt)를 응답에 반드시 함께 담는다.
 * → 가짜 수치를 만들지 않기 위한 장치.
 */

let cached = null;
let loaded = false;

function reshape(snapshot) {
  const poolByFullName = new Map();
  for (const repo of (snapshot.pool && snapshot.pool.repos) || []) {
    poolByFullName.set(repo.fullName.toLowerCase(), repo);
  }
  const releasesByFullName = new Map();
  for (const [fullName, data] of Object.entries(snapshot.releases || {})) {
    releasesByFullName.set(fullName.toLowerCase(), data);
  }
  return { snapshot, poolByFullName, releasesByFullName };
}

function load() {
  if (loaded) return cached;
  loaded = true;
  try {
    // 스냅샷이 없으면(개발 초기) null 로 두고 호출부가 에러를 처리한다.
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const snapshot = require('../data/snapshot.js');
    cached = reshape(snapshot);
  } catch (err) {
    cached = null;
  }
  return cached;
}

function getSnapshot() {
  return load();
}

function getPoolSnapshot() {
  const snap = load();
  if (!snap) return null;
  return {
    repos: snap.snapshot.pool.repos,
    queries: snap.snapshot.pool.queries || [],
    capturedAt: snap.snapshot.capturedAt,
    source: 'github-snapshot',
  };
}

function getBoardSnapshot() {
  const snap = load();
  if (!snap) return null;
  return { ...snap.snapshot.board, capturedAt: snap.snapshot.capturedAt, source: 'github-snapshot' };
}

function getReleasesSnapshot(fullName) {
  const snap = load();
  if (!snap) return null;
  return snap.releasesByFullName.get(String(fullName).toLowerCase()) || null;
}

function getRepoSnapshot(fullName) {
  const snap = load();
  if (!snap) return null;
  const key = String(fullName).toLowerCase();
  const fromPool = snap.poolByFullName.get(key);
  if (fromPool) return fromPool;
  const item = (snap.snapshot.board.items || []).find((entry) => entry.fullName.toLowerCase() === key);
  return (item && item.repo) || null;
}

module.exports = { getSnapshot, getPoolSnapshot, getBoardSnapshot, getReleasesSnapshot, getRepoSnapshot };
