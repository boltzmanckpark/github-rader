'use strict';

/**
 * GET /api/detail?repo=owner/name
 *  · 저장소 상세 + 최근 릴리즈 버전별 에셋과 실제 download_count
 *  · 릴리즈 에셋이 없으면 다운로드 수를 만들지 않고 그대로 알린다.
 *  · 실시간 호출이 막히면 기준시각 스냅샷(빌드 시 실제 API로 수집)으로 폴백.
 */

const gh = require('../lib/github');
const downloads = require('../lib/downloads');
const snapshot = require('../lib/snapshot');
const { isoKst } = require('../lib/time');

const NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function send(res, status, payload, cacheControl) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

const packageCache = new Map();

async function packageDownloads(fullName) {
  const key = fullName.toLowerCase();
  const npmPkg = downloads.NPM_MAP[fullName] || downloads.NPM_MAP[key];
  const pypiPkg = downloads.PYPI_MAP[fullName] || downloads.PYPI_MAP[key];
  if (!npmPkg && !pypiPkg) return null;
  if (packageCache.has(key)) return packageCache.get(key);

  const result = { source: null, packageName: null, total: null, period: null, note: null, measuredAt: null };
  try {
    if (npmPkg) {
      const res = await fetch(`https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(npmPkg)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'github-radar/1.0' },
        signal: AbortSignal.timeout(7000),
      });
      const data = await res.json();
      if (res.ok && typeof data.downloads === 'number') {
        Object.assign(result, {
          source: 'npm',
          packageName: data.package || npmPkg,
          total: data.downloads,
          period: '최근 30일',
          measuredAt: new Date().toISOString(),
        });
        packageCache.set(key, result);
        return result;
      }
      result.note = `npm 응답 ${res.status}`;
    }
    if (pypiPkg) {
      const res = await fetch(`https://pypistats.org/api/packages/${encodeURIComponent(pypiPkg)}/recent`, {
        headers: { Accept: 'application/json', 'User-Agent': 'github-radar/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      const data = await res.json();
      if (res.ok && data.data && typeof data.data.last_month === 'number') {
        Object.assign(result, {
          source: 'pypi',
          packageName: pypiPkg,
          total: data.data.last_month,
          period: '최근 30일',
          note: null,
          measuredAt: new Date().toISOString(),
        });
        packageCache.set(key, result);
        return result;
      }
      result.note = result.note || `PyPI 집계 응답 ${res.status}`;
    }
  } catch (err) {
    result.note = `패키지 다운로드 조회 실패: ${err.message}`;
  }
  if (result.total === null) {
    result.source = npmPkg ? 'npm' : 'pypi';
    result.packageName = npmPkg || pypiPkg;
    result.note = result.note || '공개 집계 API 응답 없음';
  }
  packageCache.set(key, result);
  return result;
}

/** 코어 한도가 이미 바닥인지 (불필요한 403 왕복을 줄인다) */
function coreExhausted() {
  const core = gh.getRateState().core;
  return Boolean(core && core.remaining <= 0);
}

async function findRepo(fullName) {
  // 1) 이미 받아 둔 풀에서 (추가 호출 없이)
  try {
    const pool = await gh.getPool();
    const hit = pool.value.repos.find((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
    if (hit) return { repo: hit, from: 'pool' };
  } catch (err) {
    // 풀 조회 실패는 아래로 넘어간다.
  }
  // 2) 한도가 바닥이면 단건 조회를 건너뛰고 스냅샷으로 (없으면 502)
  if (coreExhausted()) {
    const snapRepo = snapshot.getRepoSnapshot(fullName);
    if (snapRepo) return { repo: snapRepo, from: 'snapshot' };
    throw Object.assign(new Error('GitHub 코어 한도 소진'), { code: 'RATE_LIMITED', status: 403 });
  }
  // 3) 단건 조회
  const entry = await gh.getRepo(fullName);
  return { repo: entry.value, from: 'repo' };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, { ok: false, error: 'GET 만 지원합니다.' }, 'no-store');
  }
  const url = new URL(req.url, 'http://local');
  const raw = (url.searchParams.get('repo') || '').trim();
  if (!NAME_PATTERN.test(raw)) {
    return send(res, 400, { ok: false, error: 'repo 파라미터가 owner/name 형식이 아닙니다.' }, 'no-store');
  }
  const fullName = raw;

  let repo = null;
  let repoSource = 'live';
  let repoError = null;
  try {
    const found = await findRepo(fullName);
    repo = found.repo;
    if (found.from === 'snapshot') repoSource = 'github-snapshot';
  } catch (err) {
    repoError = err;
    const snapRepo = snapshot.getRepoSnapshot(fullName);
    if (snapRepo) {
      repo = snapRepo;
      repoSource = 'github-snapshot';
    }
  }

  if (!repo) {
    return send(
      res,
      repoError && repoError.code === 'NOT_FOUND' ? 404 : 502,
      {
        ok: false,
        section: 'detail',
        error:
          repoError && repoError.code === 'NOT_FOUND'
            ? '저장소를 찾을 수 없습니다.'
            : 'GitHub API 응답을 받지 못했습니다.',
        detail: repoError ? repoError.message : null,
        generatedAt: isoKst(),
      },
      'no-store'
    );
  }

  let releases = [];
  let releaseSource = 'live';
  let releaseNote = null;
  let releasesFetchedAt = null;
  const snapReleases = snapshot.getReleasesSnapshot(fullName);

  if (coreExhausted() && snapReleases) {
    // 코어 한도가 바닥이면 403 왕복 없이 즉시 스냅샷 (기준시각 명시)
    releases = snapReleases.releases;
    releasesFetchedAt = snapReleases.fetchedAt;
    releaseSource = 'github-snapshot';
    releaseNote = `GitHub 코어 한도 소진 · ${isoKst(new Date(snapReleases.fetchedAt))} 기준 스냅샷입니다.`;
  } else {
    try {
      const entry = await gh.getReleases(fullName.toLowerCase());
      releases = entry.value.releases;
      releasesFetchedAt = entry.value.fetchedAt;
      if (entry.stale) releaseNote = '한도 보호를 위해 이전에 받아 둔 릴리즈 정보를 표시합니다.';
    } catch (err) {
      if (snapReleases) {
        releases = snapReleases.releases;
        releasesFetchedAt = snapReleases.fetchedAt;
        releaseSource = 'github-snapshot';
        releaseNote = `GitHub API 가 일시 제한되어 ${isoKst(new Date(snapReleases.fetchedAt))} 기준 스냅샷을 표시합니다.`;
      } else {
        releaseNote = `릴리즈 정보를 불러오지 못했습니다: ${err.message}`;
        releaseSource = 'unavailable';
      }
    }
  }

  const summary = gh.latestReleaseSummary({ releases });
  const pkg = await packageDownloads(fullName);

  const payload = {
    ok: true,
    section: 'detail',
    source: repoSource === 'github-snapshot' || releaseSource === 'github-snapshot' ? 'github-snapshot' : 'github-live',
    generatedAt: isoKst(),
    capturedAt: releasesFetchedAt || isoKst(),
    repo: {
      ...repo,
      downloads: summary.available
        ? {
            available: true,
            total: summary.total,
            source: 'github-release',
            latestTag: summary.latestTag,
            period: '최신 릴리즈 자산 합계',
            measuredAt: releasesFetchedAt,
          }
        : {
            available: false,
            total: null,
            source: 'github-release',
            note: summary.note,
            measuredAt: releasesFetchedAt,
          },
    },
    releases,
    releaseSummary: summary,
    packageDownloads: pkg,
    license: repo.license,
    cloneCommand: `git clone https://github.com/${repo.fullName}.git`,
    note: releaseNote,
    releaseSource,
    rate: gh.getRateState(),
  };

  return send(res, 200, payload, 'public, s-maxage=600, stale-while-revalidate=1200');
};
