'use strict';

/**
 * GET /api/repos            → 저장소 풀 (스타 TOP · 신규 · 최근 활동)
 * GET /api/repos?section=downloads → 릴리즈 자산 · npm · PyPI 다운로드 보드
 *
 * · 모든 수치는 GitHub / npm / pypistats 의 실제 응답값
 * · GitHub 한도(에러 403/429)에 걸리면 기준시각이 찍힌 스냅샷으로 폴백
 * · CDN 캐시(s-maxage)로 서버리스 콜드 스타트 빈도를 줄인다
 */

const gh = require('../lib/github');
const downloads = require('../lib/downloads');
const snapshot = require('../lib/snapshot');
const { isoKst } = require('../lib/time');
const { CATEGORY_PUBLIC } = require('../lib/classify');

function send(res, status, payload, cacheControl) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function poolResponse(pool, extra = {}) {
  const repos = pool.repos.map((repo) => ({
    ...repo,
    // 다운로드 수치는 별도 보드 API 가 실제 값과 함께 채운다. 여기서는 비워 둔다.
    downloads: repo.downloads || null,
  }));
  const stars = repos.reduce((sum, r) => sum + (r.stars || 0), 0);
  const languages = new Set(repos.map((r) => r.language).filter(Boolean));
  const categories = new Set(repos.map((r) => r.category));

  return {
    ok: true,
    section: 'repos',
    source: pool.source || 'github-live',
    generatedAt: isoKst(),
    capturedAt: pool.capturedAt || isoKst(new Date(pool.fetchedAt || Date.now())),
    repos,
    queries: pool.queries || [],
    errors: pool.errors || [],
    totals: {
      repos: repos.length,
      stars,
      languages: languages.size,
      categories: categories.size,
    },
    categories: CATEGORY_PUBLIC,
    rate: gh.getRateState(),
    ...extra,
  };
}

async function handleRepos(res) {
  const started = Date.now();
  try {
    const entry = await gh.getPool();
    const pool = { ...entry.value, source: 'github-live', capturedAt: entry.value.fetchedAt };
    return send(
      res,
      200,
      poolResponse(pool, {
        cached: entry.cached,
        cacheAgeSeconds: Math.round(entry.ageMs / 1000),
        elapsedMs: Date.now() - started,
        notice: null,
      }),
      'public, s-maxage=240, stale-while-revalidate=900'
    );
  } catch (err) {
    const snap = snapshot.getPoolSnapshot();
    if (!snap) {
      return send(
        res,
        502,
        {
          ok: false,
          section: 'repos',
          error: 'GitHub API 응답을 받지 못했고 스냅샷도 없습니다.',
          detail: err.message,
          generatedAt: isoKst(),
        },
        'no-store'
      );
    }
    return send(
      res,
      200,
      poolResponse(
        { ...snap, repos: snap.repos, queries: snap.queries },
        {
          cached: false,
          elapsedMs: Date.now() - started,
          notice: `GitHub API 가 일시 제한되어 ${snap.capturedAt} (KST) 기준 스냅샷을 표시합니다.`,
          staleReason: err.message,
        }
      ),
      'public, s-maxage=60, stale-while-revalidate=300'
    );
  }
}

function mergeBoardSnapshot(live) {
  const snap = snapshot.getBoardSnapshot();
  if (!snap) return { board: live, snapshotMerged: 0 };
  let merged = 0;
  const snapByName = new Map((snap.items || []).map((item) => [item.fullName.toLowerCase(), item]));
  const liveNames = new Set(live.items.map((item) => item.fullName.toLowerCase()));

  const items = live.items.map((item) => {
    if (item.total !== null && item.total !== undefined) return item;
    const prev = snapByName.get(item.fullName.toLowerCase());
    if (!prev || !prev.total) return item;
    merged += 1;
    return {
      ...item,
      total: prev.total,
      available: true,
      origin: 'snapshot',
      measuredAt: snap.capturedAt,
      note: `실시간 조회 불가 · ${snap.capturedAt} (KST) 스냅샷 값`,
      latestTag: item.latestTag || prev.latestTag,
      snapshotTotal: prev.total,
    };
  });

  // 실시간에서 아예 빠진 저장소(호출 실패)도 스냅샷 값으로 채운다.
  for (const prev of snap.items || []) {
    if (!liveNames.has(prev.fullName.toLowerCase()) && prev.total) {
      merged += 1;
      items.push({
        ...prev,
        origin: 'snapshot',
        measuredAt: snap.capturedAt,
        note: `실시간 조회 불가 · ${snap.capturedAt} (KST) 스냅샷 값`,
      });
    }
  }

  items.sort((a, b) => (b.total || 0) - (a.total || 0));
  return { board: { ...live, items }, snapshotMerged: merged, snapshotAt: snap.capturedAt };
}

async function handleDownloads(res) {
  const started = Date.now();
  let entry = null;
  let error = null;
  try {
    entry = await downloads.getBoard();
  } catch (err) {
    error = err;
  }

  if (!entry) {
    const snap = snapshot.getBoardSnapshot();
    if (!snap) {
      return send(
        res,
        502,
        {
          ok: false,
          section: 'downloads',
          error: '다운로드 수치를 가져오지 못했고 스냅샷도 없습니다.',
          detail: error ? error.message : null,
          generatedAt: isoKst(),
        },
        'no-store'
      );
    }
    return send(
      res,
      200,
      {
        ok: true,
        section: 'downloads',
        source: 'github-snapshot',
        capturedAt: snap.capturedAt,
        generatedAt: isoKst(),
        items: snap.items,
        counts: snap.counts,
        failures: snap.failures || [],
        notice: `GitHub API 가 일시 제한되어 ${snap.capturedAt} (KST) 기준 스냅샷 수치를 표시합니다.`,
        rate: gh.getRateState(),
      },
      'public, s-maxage=60, stale-while-revalidate=300'
    );
  }

  const { board, snapshotMerged, snapshotAt } = mergeBoardSnapshot(entry.value);
  const measured = board.items.filter((i) => typeof i.total === 'number');

  return send(
    res,
    200,
    {
      ok: true,
      section: 'downloads',
      source: 'github-live',
      capturedAt: board.capturedAt,
      generatedAt: isoKst(),
      items: board.items,
      counts: {
        ...board.counts,
        measured: measured.length,
        snapshotMerged: snapshotMerged || 0,
      },
      failures: board.failures || [],
      notice: snapshotMerged
        ? `${snapshotMerged}건은 실시간 조회가 막혀 ${snapshotAt} (KST) 스냅샷 값으로 표시합니다.`
        : null,
      cached: entry.cached,
      cacheAgeSeconds: Math.round(entry.ageMs / 1000),
      elapsedMs: Date.now() - started,
      rate: gh.getRateState(),
    },
    'public, s-maxage=900, stale-while-revalidate=1800'
  );
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, { ok: false, error: 'GET 만 지원합니다.' }, 'no-store');
  }
  const url = new URL(req.url, 'http://local');
  const section = url.searchParams.get('section') || 'repos';
  if (section === 'downloads') return handleDownloads(res);
  if (section !== 'repos') {
    return send(res, 400, { ok: false, error: `알 수 없는 section: ${section}` }, 'no-store');
  }
  return handleRepos(res);
};
