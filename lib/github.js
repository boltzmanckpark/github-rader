'use strict';

/**
 * GitHub 공개 API 클라이언트.
 *  · 검색 API: 저장소 풀(스타 TOP · 신규 급상승 · 최근 활동) 3회 호출
 *  · 코어 API: 릴리즈/에셋 다운로드 수, 저장소 단건 조회
 *  · 인증 토큰은 선택(process.env.GITHUB_TOKEN). 없으면 익명 한도(코어 60/시간,
 *    검색 10/분) 안에서만 동작하고, 한도에 걸리면 호출부가 스냅샷으로 폴백한다.
 */

const { fetchJson, mapLimit } = require('./http');
const cache = require('./cache');
const { daysBetween, kstDateOnly } = require('./time');
const { classify, categoryLabel } = require('./classify');

const API = 'https://api.github.com';

const TTL = {
  pool: 12 * 60 * 1000,
  releases: 6 * 60 * 60 * 1000,
  repo: 30 * 60 * 1000,
  npm: 6 * 60 * 60 * 1000,
  pypi: 6 * 60 * 60 * 1000,
};

const rateState = { core: null, search: null, lastError: null, lastErrorAt: null };
let tokenDisabled = false;

function authHeaders() {
  // 선택 사항: 배포 환경에 GITHUB_TOKEN 이 있으면 한도를 넓혀 쓴다(없어도 동작).
  // 토큰이 만료·무효(401)면 즉시 익명 모드로 되돌린다.
  if (tokenDisabled) return {};
  const token = process.env.GITHUB_TOKEN || '';
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** 401(잘못된 토큰)이면 토큰을 끄고 익명으로 한 번 더 시도한다. */
async function apiGet(url, options = {}) {
  let res = await fetchJson(url, { ...options, headers: { ...authHeaders(), ...(options.headers || {}) } });
  if (!res.ok && res.status === 401 && !tokenDisabled) {
    tokenDisabled = true;
    noteError('GITHUB_TOKEN 이 유효하지 않아 익명 호출로 전환했습니다.');
    res = await fetchJson(url, { ...options, headers: { ...(options.headers || {}) } });
  }
  return res;
}

function noteRate(kind, rate) {
  if (rate && rate.remaining !== undefined) {
    rateState[kind] = { ...rate, at: new Date().toISOString() };
  }
}

function noteError(message) {
  rateState.lastError = message;
  rateState.lastErrorAt = new Date().toISOString();
}

function getRateState() {
  return {
    core: rateState.core,
    search: rateState.search,
    authenticated: Boolean(process.env.GITHUB_TOKEN) && !tokenDisabled,
    tokenDisabled,
    lastError: rateState.lastError,
    lastErrorAt: rateState.lastErrorAt,
  };
}

/* ------------------------------------------------------------------ */
/* 저장소 정규화                                                       */
/* ------------------------------------------------------------------ */

const KEEP = [
  'id', 'full_name', 'name', 'html_url', 'homepage', 'description', 'stargazers_count',
  'forks_count', 'open_issues_count', 'subscribers_count', 'watchers_count', 'language',
  'topics', 'license', 'created_at', 'updated_at', 'pushed_at', 'archived', 'fork',
  'is_template', 'default_branch', 'size', 'owner', 'disabled', 'visibility',
];

function pick(source) {
  const out = {};
  for (const key of KEEP) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

function normalizeRepo(raw) {
  const stars = Number(raw.stargazers_count || 0);
  const ageDays = Math.max(1, daysBetween(raw.created_at));
  const pushedDays = daysBetween(raw.pushed_at);
  const starsPerDay = stars / ageDays;
  const recency = Math.max(0, Math.min(1, 1 - pushedDays / 30));
  const trendingScore = starsPerDay * (0.6 + 0.9 * recency) * (1 + Math.log10(Math.max(stars, 1)) / 4);
  const cls = classify({ name: raw.name, description: raw.description, topics: raw.topics, language: raw.language });

  return {
    id: raw.id,
    fullName: raw.full_name,
    owner: (raw.owner && raw.owner.login) || String(raw.full_name || '').split('/')[0],
    ownerAvatar: (raw.owner && raw.owner.avatar_url) || null,
    name: raw.name,
    url: raw.html_url,
    homepage: raw.homepage || null,
    description: raw.description || '',
    stars,
    forks: Number(raw.forks_count || 0),
    watchers: Number(raw.subscribers_count || 0),
    openIssues: Number(raw.open_issues_count || 0),
    language: raw.language || null,
    topics: Array.isArray(raw.topics) ? raw.topics.slice(0, 12) : [],
    license: raw.license
      ? { key: raw.license.spdx_id || raw.license.key || null, name: raw.license.name || null }
      : null,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    pushedAt: raw.pushed_at,
    archived: Boolean(raw.archived),
    ageDays,
    pushedDays,
    starsPerDay: Math.round(starsPerDay * 10) / 10,
    trendingScore: Math.round(trendingScore * 10) / 10,
    trending: ageDays <= 180 || pushedDays <= 7,
    isNew: ageDays <= 180,
    category: cls.key,
    categoryLabel: cls.label,
    categories: cls.categories.length ? cls.categories : [cls.key],
    defaultBranch: raw.default_branch || 'main',
    cloneUrl: `https://github.com/${raw.full_name}.git`,
  };
}

/* ------------------------------------------------------------------ */
/* 검색                                                                */
/* ------------------------------------------------------------------ */

async function searchOnce(query, sort, perPage = 100) {
  const sortPart = sort ? `&sort=${encodeURIComponent(sort)}&order=desc` : '';
  const url = `${API}/search/repositories?q=${encodeURIComponent(query)}${sortPart}&per_page=${perPage}`;
  const res = await apiGet(url, { timeout: 12000 });
  noteRate('search', res.rate);
  if (!res.ok) {
    noteError(`검색 실패: ${res.error}`);
    const err = new Error(res.error || 'GitHub 검색 실패');
    err.code = res.status === 403 || res.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM';
    err.status = res.status;
    throw err;
  }
  const items = (res.data && res.data.items) || [];
  return { items, totalCount: (res.data && res.data.total_count) || 0 };
}

/** 오늘 기준 n일 전 날짜 (KST) */
function daysAgoDate(n) {
  return kstDateOnly(new Date(Date.now() - n * 86400000));
}

const POOL_QUERIES = () => [
  { key: 'stars', label: '역대 스타 TOP', q: 'stars:>10000', sort: 'stars' },
  { key: 'new', label: '최근 120일 내 생성', q: `created:>${daysAgoDate(120)} stars:>80`, sort: 'stars' },
  { key: 'active', label: '최근 4일 내 활동', q: `pushed:>${daysAgoDate(4)} stars:>3000`, sort: 'updated' },
];

async function buildPool() {
  const queries = POOL_QUERIES();
  const byFullName = new Map();
  const meta = [];
  const errors = [];

  for (const query of queries) {
    try {
      let result = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          result = await searchOnce(query.q, query.sort);
          break;
        } catch (err) {
          if (err.code !== 'RATE_LIMITED' || attempt === 1) throw err;
          // 검색 한도는 분 단위로 풀린다 — 잠시 기다렸다 한 번 더.
          await new Promise((resolve) => setTimeout(resolve, 3500));
        }
      }
      const { items, totalCount } = result;
      meta.push({ key: query.key, label: query.label, q: query.q, sort: query.sort, fetched: items.length, totalCount });
      for (const item of items) {
        if (item.fork || item.archived) continue;
        if (byFullName.has(item.full_name)) {
          const existing = byFullName.get(item.full_name);
          existing.seenIn.push(query.key);
          continue;
        }
        const repo = normalizeRepo(pick(item));
        repo.seenIn = [query.key];
        byFullName.set(item.full_name, repo);
      }
    } catch (err) {
      errors.push({ key: query.key, label: query.label, error: err.message, code: err.code || 'UPSTREAM' });
    }
  }

  // 세 쿼리 중 하나만 성공한 '반쪽 풀'은 트렌드 판단에 쓸 수 없다 → 스냅샷 폴백.
  if (byFullName.size < 120 || meta.length < 2) {
    const err = new Error(`저장소 풀을 충분히 받지 못했습니다(성공 ${byFullName.size}개)`);
    err.code = 'UPSTREAM';
    err.partial = { size: byFullName.size, errors };
    throw err;
  }

  return {
    repos: [...byFullName.values()],
    queries: meta,
    errors,
    fetchedAt: new Date().toISOString(),
  };
}

async function getPool() {
  const entry = await cache.memo('pool', TTL.pool, buildPool);
  return entry;
}

/* ------------------------------------------------------------------ */
/* 릴리즈                                                              */
/* ------------------------------------------------------------------ */

function normalizeRelease(raw) {
  const assets = (raw.assets || []).map((a) => ({
    id: a.id,
    name: a.name,
    size: a.size,
    downloads: Number(a.download_count || 0),
    url: a.browser_download_url,
    contentType: a.content_type || null,
    updatedAt: a.updated_at || null,
  }));
  const total = assets.reduce((sum, a) => sum + a.downloads, 0);
  return {
    id: raw.id,
    tag: raw.tag_name,
    name: raw.name || raw.tag_name,
    url: raw.html_url,
    publishedAt: raw.published_at || raw.created_at,
    prerelease: Boolean(raw.prerelease),
    draft: Boolean(raw.draft),
    body: (raw.body || '').slice(0, 700),
    assets,
    total,
    assetCount: assets.length,
  };
}

async function fetchReleases(fullName, perPage = 6) {
  const url = `${API}/repos/${fullName}/releases?per_page=${perPage}`;
  const res = await apiGet(url, { timeout: 9000 });
  noteRate('core', res.rate);
  if (!res.ok) {
    noteError(`릴리즈 실패(${fullName}): ${res.error}`);
    const err = new Error(res.error || '릴리즈 조회 실패');
    err.code = res.status === 403 || res.status === 429 ? 'RATE_LIMITED' : res.status === 404 ? 'NOT_FOUND' : 'UPSTREAM';
    err.status = res.status;
    throw err;
  }
  const list = Array.isArray(res.data) ? res.data : [];
  return {
    fullName,
    releases: list.filter((r) => !r.draft).map(normalizeRelease),
    fetchedAt: new Date().toISOString(),
  };
}

async function getReleases(fullName, options = {}) {
  const key = `releases:${fullName.toLowerCase()}`;
  if (options.fresh) {
    const data = await fetchReleases(fullName);
    cache.write(key, data);
    return { value: data, cached: false, ageMs: 0, stale: false };
  }
  return cache.memo(key, TTL.releases, () => fetchReleases(fullName));
}

/** 최신 릴리즈 자산 다운로드 합계 (없으면 null — 절대 추정치를 만들지 않는다) */
function latestReleaseSummary(releaseData) {
  const releases = (releaseData && releaseData.releases) || [];
  const stable = releases.filter((r) => !r.prerelease);
  const latest = stable[0] || releases[0] || null;
  if (!latest) {
    return { available: false, total: null, latestTag: null, releaseCount: 0, note: '릴리즈 없음' };
  }
  // 최신 릴리즈에 에셋이 없을 수 있다(vscode 처럼 바이너리를 따로 배포).
  // 그럴 때는 '에셋이 있는 가장 최근 릴리즈'를 골라 tag 를 함께 알린다.
  const withAssets = stable.find((r) => r.assets.length) || (latest.assets.length ? latest : null);
  if (!withAssets) {
    return {
      available: false,
      total: null,
      latestTag: latest.tag,
      releaseCount: releases.length,
      note: '릴리즈 에셋 없음 (최신 릴리즈에 다운로드 파일이 없습니다)',
    };
  }
  return {
    available: true,
    total: withAssets.total,
    latestTag: withAssets.tag,
    isNewest: withAssets === latest,
    publishedAt: withAssets.publishedAt,
    assetCount: withAssets.assetCount,
    releaseCount: releases.length,
    allTimeTotal: releases.reduce((sum, r) => sum + r.total, 0),
    note: withAssets === latest ? null : `최신 릴리즈(${latest.tag})에는 에셋이 없어 ${withAssets.tag} 기준입니다`,
  };
}

/* ------------------------------------------------------------------ */
/* 저장소 단건                                                          */
/* ------------------------------------------------------------------ */

async function fetchRepo(fullName) {
  const res = await apiGet(`${API}/repos/${fullName}`, { timeout: 9000 });
  noteRate('core', res.rate);
  if (!res.ok) {
    const err = new Error(res.error || '저장소 조회 실패');
    err.code = res.status === 403 || res.status === 429 ? 'RATE_LIMITED' : res.status === 404 ? 'NOT_FOUND' : 'UPSTREAM';
    err.status = res.status;
    throw err;
  }
  return normalizeRepo(pick(res.data));
}

async function getRepo(fullName) {
  const key = `repo:${fullName.toLowerCase()}`;
  return cache.memo(key, TTL.repo, () => fetchRepo(fullName));
}

module.exports = {
  API,
  TTL,
  normalizeRepo,
  searchOnce,
  getPool,
  buildPool,
  getReleases,
  latestReleaseSummary,
  getRepo,
  getRateState,
  mapLimit,
  categoryLabel,
};
