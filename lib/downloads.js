'use strict';

/**
 * 릴리즈 다운로드 보드.
 *
 * 원칙: 수치는 실제 공개 API 가 돌려준 값만 쓴다.
 *  · 바이너리 배포 저장소  → GitHub Releases 에셋의 actual download_count 합계
 *  · npm 패키지            → api.npmjs.org 최근 30일 다운로드
 *  · PyPI 패키지           → pypistats.org 최근 30일 다운로드
 *  · 아무 데도 없으면      → 숫자를 만들지 않고 '릴리즈 에셋 없음' 으로 표기
 */

const { getReleases, latestReleaseSummary, mapLimit, getPool, getRepo, getRateState } = require('./github');
const { fetchJson, sleep } = require('./http');
const { searchOnce, normalizeRepo } = require('./github');
const cache = require('./cache');
const snapshot = require('./snapshot');
const { TTL } = require('./github');

const WATCHLIST = [
  'ollama/ollama',
  'cli/cli',
  'denoland/deno',
  'oven-sh/bun',
  'astral-sh/uv',
  'microsoft/vscode',
  'neovim/neovim',
  'microsoft/terminal',
  'zed-industries/zed',
  'sharkdp/bat',
  'BurntSushi/ripgrep',
  'jesseduffield/lazygit',
  'starship/starship',
  'JanDeDobbeleer/oh-my-posh',
  'helix-editor/helix',
  'wezterm/wezterm',
  'rustdesk/rustdesk',
  'localsend/localsend',
  'obsproject/obs-studio',
  'qBittorrent/qBittorrent',
  'keepassxreboot/keepassxc',
  'syncthing/syncthing',
  'restic/restic',
  'gohugoio/hugo',
  'prometheus/prometheus',
  'tauri-apps/tauri',
];

/** 저장소 → npm 패키지 (이름이 같다고 자동 매칭하지 않는다. 명시된 것만) */
const NPM_MAP = {
  'react/react': 'react',
  'vuejs/core': 'vue',
  'vercel/next.js': 'next',
  'vitejs/vite': 'vite',
  'sveltejs/svelte': 'svelte',
  'axios/axios': 'axios',
  'expressjs/express': 'express',
  'microsoft/TypeScript': 'typescript',
  'tailwindlabs/tailwindcss': 'tailwindcss',
  'lodash/lodash': 'lodash',
  'prisma/orm': 'prisma',
  'nestjs/nest': '@nestjs/core',
  'microsoft/playwright': 'playwright',
  'pmndrs/zustand': 'zustand',
  'colinhacks/zod': 'zod',
  'webpack/webpack': 'webpack',
  'angular/angular': '@angular/core',
  'mui/material-ui': '@mui/material',
  'react/react-native': 'react-native',
  'nuxt/nuxt': 'nuxt',
  'chartjs/Chart.js': 'chart.js',
  'mrdoob/three.js': 'three',
  'socketio/socket.io': 'socket.io',
  'eslint/eslint': 'eslint',
  'prettier/prettier': 'prettier',
  'vercel/turborepo': 'turbo',
};

/** 저장소 → PyPI 패키지 */
const PYPI_MAP = {
  'pallets/flask': 'flask',
  'django/django': 'django',
  'fastapi/fastapi': 'fastapi',
  'psf/requests': 'requests',
  'pandas-dev/pandas': 'pandas',
  'numpy/numpy': 'numpy',
  'pytorch/pytorch': 'torch',
  'huggingface/transformers': 'transformers',
  'langchain-ai/langchain': 'langchain',
  'pydantic/pydantic': 'pydantic',
  'streamlit/streamlit': 'streamlit',
  'python-poetry/poetry': 'poetry',
  'ultralytics/ultralytics': 'ultralytics',
};

function uniqueNames(list) {
  const seen = new Set();
  const out = [];
  for (const name of list) {
    const key = String(name).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * `repo:a/b repo:c/d ...` 검색으로 여러 저장소 메타데이터를 한 번에 받는다.
 * (코어 API 60/시간 한도를 아끼기 위한 방법 — 검색은 10회/분)
 */
async function fetchRepoMeta(fullNames) {
  const map = new Map();
  const batches = [];
  for (let i = 0; i < fullNames.length; i += 20) batches.push(fullNames.slice(i, i + 20));
  const failures = [];

  for (const [index, batch] of batches.entries()) {
    if (index > 0) await sleep(600);
    const q = batch.map((name) => `repo:${name}`).join(' ');
    try {
      const { items } = await searchOnce(q, null, 100);
      for (const item of items) {
        map.set(item.full_name.toLowerCase(), normalizeRepo(item));
      }
    } catch (err) {
      failures.push({ batch: batch.join(','), error: err.message, code: err.code || 'UPSTREAM' });
    }
  }
  return { map, failures };
}

/** 풀에 이미 있는 저장소는 다시 검색하지 않고, 모자란 것만 search 의 repo: 쿼리로 보충한다. */
async function getMetaFor(candidates) {
  const map = new Map();
  const failures = [];

  try {
    const pool = await getPool();
    for (const repo of pool.value.repos) map.set(repo.fullName.toLowerCase(), repo);
  } catch (err) {
    failures.push({ batch: 'pool', error: err.message, code: err.code || 'UPSTREAM' });
  }

  const missing = candidates.filter((name) => !map.has(name.toLowerCase()));
  if (missing.length) {
    const extra = await fetchRepoMeta(missing);
    for (const [key, repo] of extra.map) map.set(key, repo);
    failures.push(...extra.failures);
  }

  // 그래도 없는 것은 빌드 시점 스냅샷 메타데이터로 채운다(카드 표시용, 수치 아님).
  for (const name of candidates) {
    const key = name.toLowerCase();
    if (map.has(key)) continue;
    const snapRepo = snapshot.getRepoSnapshot(name);
    if (snapRepo) map.set(key, snapRepo);
  }

  return { map, failures };
}

function normalizeNpm(pkg, entry) {
  return {
    total: entry.downloads,
    periodStart: entry.start,
    periodEnd: entry.end,
    packageName: entry.package || pkg,
  };
}

async function fetchNpm(pkg) {
  const url = `https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(pkg)}`;
  const res = await fetchJson(url, { timeout: 8000, attempts: 3, retryDelay: 1500, headers: { Accept: 'application/json' } });
  if (!res.ok || !res.data || typeof res.data.downloads !== 'number') {
    throw new Error(res.error || 'npm 응답 없음');
  }
  return normalizeNpm(pkg, res.data);
}

/**
 * npm 벌크 조회 — 스코프 패키지(@scope/name)는 지원하지 않으므로 일반 패키지만 묶는다.
 * (26개를 개별 호출하면 npm 이 429 를 주므로 8개씩 묶는다)
 */
async function fetchNpmBulk(pkgs) {
  const url = `https://api.npmjs.org/downloads/point/last-month/${pkgs.map((pkg) => encodeURIComponent(pkg)).join(',')}`;
  const res = await fetchJson(url, { timeout: 12000, attempts: 3, retryDelay: 1500, headers: { Accept: 'application/json' } });
  if (!res.ok || !res.data) throw new Error(res.error || `npm 벌크 응답 ${res.status}`);
  const out = new Map();
  for (const pkg of pkgs) {
    const entry = res.data[pkg];
    if (entry && typeof entry.downloads === 'number') out.set(pkg, normalizeNpm(pkg, entry));
    else out.set(pkg, { error: entry === null ? 'npm 패키지 없음' : 'npm 응답에 없음' });
  }
  return out;
}

async function fetchPypi(pkg) {
  const url = `https://pypistats.org/api/packages/${encodeURIComponent(pkg)}/recent`;
  const res = await fetchJson(url, { timeout: 8000, attempts: 2, headers: { Accept: 'application/json' } });
  if (!res.ok || !res.data || !res.data.data || typeof res.data.data.last_month !== 'number') {
    throw new Error(res.error || 'pypistats 응답 없음');
  }
  return { total: res.data.data.last_month, packageName: pkg };
}

async function buildBoard() {
  const candidates = uniqueNames([...WATCHLIST, ...Object.keys(NPM_MAP), ...Object.keys(PYPI_MAP)]);
  const metaStarted = Date.now();
  const { map: metaMap, failures: metaFailures } = await getMetaFor(candidates);
  const metaMs = Date.now() - metaStarted;

  const failures = [...metaFailures.map((f) => ({ kind: 'meta', ...f }))];
  const now = new Date().toISOString();
  const items = [];

  /* 1~3) GitHub Releases · npm · PyPI 를 동시에 수집한다. */
  const coreState = getRateState().core;
  let releaseCallsBlocked = Boolean(coreState && coreState.remaining <= 0);
  let rateLimitHits = 0;

  const releaseTask = mapLimit(WATCHLIST, 6, async (fullName) => {
    if (releaseCallsBlocked) return { fullName, skipped: true, error: '코어 한도 소진 — 스냅샷 사용', code: 'RATE_LIMITED' };
    try {
      const entry = await getReleases(fullName);
      const summary = latestReleaseSummary(entry.value);
      return {
        fullName,
        summary,
        origin: entry.stale ? 'stale' : 'live',
        measuredAt: entry.value.fetchedAt,
        cachedAgeMs: entry.ageMs,
      };
    } catch (err) {
      if (err.code === 'RATE_LIMITED') {
        rateLimitHits += 1;
        if (rateLimitHits >= 3) releaseCallsBlocked = true;
      }
      return { fullName, error: err.message, code: err.code || 'UPSTREAM', status: err.status || 0 };
    }
  });

  const npmTask = (async () => {
    const entries = Object.entries(NPM_MAP).map(([fullName, pkg]) => ({ fullName, pkg }));
    const unscoped = entries.filter((item) => !item.pkg.startsWith('@'));
    const scoped = entries.filter((item) => item.pkg.startsWith('@'));
    const results = [];

    for (let i = 0; i < unscoped.length; i += 8) {
      const batch = unscoped.slice(i, i + 8);
      try {
        const data = await fetchNpmBulk(batch.map((item) => item.pkg));
        for (const item of batch) {
          const value = data.get(item.pkg);
          results.push(value && !value.error ? { ...item, data: value } : { ...item, error: (value && value.error) || 'npm 응답 없음' });
        }
      } catch (err) {
        for (const item of batch) results.push({ ...item, error: err.message });
      }
      await sleep(200);
    }

    for (const item of scoped) {
      try {
        results.push({ ...item, data: await fetchNpm(item.pkg) });
      } catch (err) {
        results.push({ ...item, error: err.message });
      }
      await sleep(250);
    }
    return results;
  })();

  const pypiTask = mapLimit(Object.keys(PYPI_MAP), 4, async (fullName) => {
    const pkg = PYPI_MAP[fullName];
    try {
      const data = await fetchPypi(pkg);
      return { fullName, pkg, data };
    } catch (err) {
      return { fullName, pkg, error: err.message };
    }
  });

  const [releaseResults, npmResults, pypiResults] = await Promise.all([releaseTask, npmTask, pypiTask]);

  for (const result of releaseResults) {
    const repo = metaMap.get(result.fullName.toLowerCase()) || null;
    if (result.error) {
      failures.push({ kind: 'release', fullName: result.fullName, error: result.error, code: result.code, status: result.status });
      continue;
    }
    const summary = result.summary;
    if (!summary.available) {
      items.push({
        fullName: result.fullName,
        repo,
        source: 'github-release',
        available: false,
        total: null,
        latestTag: summary.latestTag,
        releaseCount: summary.releaseCount,
        measuredAt: result.measuredAt,
        origin: result.origin,
        note: summary.note,
      });
      continue;
    }
    items.push({
      fullName: result.fullName,
      repo,
      source: 'github-release',
      available: true,
      total: summary.total,
      latestTag: summary.latestTag,
      publishedAt: summary.publishedAt,
      assetCount: summary.assetCount,
      releaseCount: summary.releaseCount,
      allTimeTotal: summary.allTimeTotal,
      measuredAt: result.measuredAt,
      origin: result.origin,
      period: '최신 릴리즈 자산 합계',
      note: summary.note,
    });
  }

  for (const result of npmResults) {
    const repo = metaMap.get(result.fullName.toLowerCase()) || null;
    if (result.error) {
      failures.push({ kind: 'npm', fullName: result.fullName, package: result.pkg, error: result.error });
      continue;
    }
    items.push({
      fullName: result.fullName,
      repo,
      source: 'npm',
      available: true,
      total: result.data.total,
      packageName: result.data.packageName,
      period: '최근 30일',
      periodStart: result.data.periodStart,
      periodEnd: result.data.periodEnd,
      measuredAt: now,
      origin: 'live',
    });
  }

  for (const result of pypiResults) {
    const repo = metaMap.get(result.fullName.toLowerCase()) || null;
    if (result.error) {
      failures.push({ kind: 'pypi', fullName: result.fullName, package: result.pkg, error: result.error });
      continue;
    }
    items.push({
      fullName: result.fullName,
      repo,
      source: 'pypi',
      available: true,
      total: result.data.total,
      packageName: result.data.packageName,
      period: '최근 30일',
      measuredAt: now,
      origin: 'live',
    });
  }

  // 이름이 바뀐 저장소(repo: 검색이 실패하는 경우)는 코어 API 단건 조회로 정식 이름을 확인한다.
  const orphanItems = items.filter((item) => !item.repo);
  const coreRate = getRateState().core;
  const coreAvailable = !coreRate || coreRate.remaining > 0;
  if (orphanItems.length && coreAvailable) {
    await mapLimit(orphanItems, 3, async (item) => {
      try {
        const entry = await getRepo(item.fullName);
        item.repo = entry.value;
        item.renamedFrom = item.fullName;
        item.fullName = entry.value.fullName;
        metaMap.set(entry.value.fullName.toLowerCase(), entry.value);
      } catch (err) {
        failures.push({ kind: 'meta-single', fullName: item.fullName, error: err.message });
      }
    });
  }

  // 한 저장소에 GitHub 릴리즈와 npm 이 모두 있으면 GitHub 릴리즈를 대표값으로
  const byFullName = new Map();
  for (const item of items) {
    const key = item.fullName.toLowerCase();
    const existing = byFullName.get(key);
    if (!existing) {
      byFullName.set(key, item);
      continue;
    }
    if (item.source === 'github-release' && existing.source !== 'github-release') {
      item.alternates = [existing, ...(existing.alternates || [])];
      byFullName.set(key, item);
    } else {
      existing.alternates = [...(existing.alternates || []), item];
    }
  }

  const merged = [...byFullName.values()];
  merged.sort((a, b) => (b.total || 0) - (a.total || 0));

  return {
    capturedAt: now,
    items: merged,
    failures,
    metaMs,
    counts: {
      total: merged.length,
      githubRelease: merged.filter((i) => i.source === 'github-release' && i.available).length,
      npm: merged.filter((i) => i.source === 'npm').length,
      pypi: merged.filter((i) => i.source === 'pypi').length,
      noAssets: merged.filter((i) => i.source === 'github-release' && !i.available).length,
    },
  };
}

async function getBoard() {
  return cache.memo('board', TTL.releases, buildBoard);
}

module.exports = { WATCHLIST, NPM_MAP, PYPI_MAP, buildBoard, getBoard, fetchRepoMeta };
