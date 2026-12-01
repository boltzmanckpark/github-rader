'use strict';

/**
 * 배포된 인스턴스(또는 로컬 서버)가 방금 수집한 실데이터로 스냅샷을 만든다.
 *   BASE_URL=https://xxx.vercel.app node scripts/build-snapshot-from-live.js
 *
 * GitHub 익명 한도(60/시간)를 아껴야 할 때, 이미 실 API 로 만들어진 응답을
 * 그대로 스냅샷으로 굳힌다. 수치는 전부 실제 응답값이고 capturedAt 도 그 응답의 값이다.
 * (릴리즈 상세 스냅샷은 기존 data/snapshot.js 의 releases 를 이어받는다)
 */

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'data', 'snapshot.js');
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8791').replace(/\/$/, '');

function readExistingReleases() {
  try {
    const existing = require(OUT);
    return existing.releases || {};
  } catch (err) {
    return {};
  }
}

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

async function main() {
  console.log(`원본: ${BASE}`);
  const pool = await getJson(`${BASE}/api/repos`);
  if (!pool.ok || !Array.isArray(pool.repos) || pool.repos.length < 100) {
    throw new Error(`풀 응답이 부족합니다 (${(pool.repos || []).length}개)`);
  }
  console.log(`  풀: ${pool.repos.length}개 · ${pool.source} · ${pool.capturedAt}`);

  const board = await getJson(`${BASE}/api/repos?section=downloads`);
  if (!board.ok || !Array.isArray(board.items)) throw new Error('다운로드 보드 응답이 이상합니다');
  const measured = board.items.filter((item) => typeof item.total === 'number');
  console.log(`  보드: ${board.items.length}항목 · 측정 ${measured.length}건 · ${board.capturedAt}`);

  const releases = readExistingReleases();
  const { WATCHLIST } = require('../lib/downloads');
  const missing = WATCHLIST.filter((fullName) => !releases[fullName]);
  console.log(`  릴리즈 상세: ${Object.keys(releases).length}개 이어받음 · ${missing.length}개 보충 조회`);

  for (const fullName of missing) {
    try {
      const detail = await getJson(`${BASE}/api/detail?repo=${encodeURIComponent(fullName)}`);
      if (detail.ok && Array.isArray(detail.releases) && detail.releases.length) {
        releases[fullName] = {
          fullName,
          fetchedAt: detail.capturedAt || new Date().toISOString(),
          releases: detail.releases.slice(0, 3).map((release) => {
            const clone = { ...release };
            delete clone.body;
            return clone;
          }),
        };
        console.log(`    + ${fullName} (${detail.releases.length}건)`);
      }
    } catch (err) {
      console.warn(`    ! ${fullName}: ${err.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  const capturedAt = [pool.capturedAt, board.capturedAt].filter(Boolean).sort().pop() || new Date().toISOString();

  const snapshot = {
    generatedAt: new Date().toISOString(),
    capturedAt,
    generator: 'scripts/build-snapshot-from-live.js',
    source: 'GitHub Search API · GitHub Releases API · api.npmjs.org · pypistats.org',
    note: '실제 API 응답을 그대로 저장한 기준시각 스냅샷입니다. 추정치를 넣지 않습니다.',
    pool: { repos: pool.repos, queries: pool.queries || [], errors: pool.errors || [] },
    board: {
      capturedAt: board.capturedAt || capturedAt,
      items: board.items,
      counts: board.counts || null,
      failures: board.failures || [],
    },
    releases,
  };

  const body = `'use strict';\n\n/* 자동 생성 파일 — scripts/build-snapshot-from-live.js */\nmodule.exports = ${JSON.stringify(snapshot)};\n`;
  fs.writeFileSync(OUT, body);
  console.log(`\n저장: ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)}KB) · 기준시각 ${capturedAt}`);
}

main().catch((err) => {
  console.error('스냅샷 생성 실패:', err.message);
  process.exit(1);
});
