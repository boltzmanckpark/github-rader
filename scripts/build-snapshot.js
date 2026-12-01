'use strict';

/**
 * data/snapshot.js 생성 — 실제 GitHub / npm / pypistats 응답으로 만든다.
 *   node scripts/build-snapshot.js
 *
 * 이 파일은 GitHub API 가 일시 제한(403/429)될 때 '기준시각이 찍힌' 폴백으로만 쓰인다.
 * 어떤 수치도 여기서 만들어내지 않는다. 전부 방금 받은 실응답이다.
 */

const fs = require('fs');
const path = require('path');
const gh = require('../lib/github');
const downloads = require('../lib/downloads');

const OUT = path.join(__dirname, '..', 'data', 'snapshot.js');

function trimReleases(data) {
  return {
    fullName: data.fullName,
    fetchedAt: data.fetchedAt,
    releases: (data.releases || []).slice(0, 3).map((release) => {
      const clone = { ...release };
      delete clone.body;
      return clone;
    }),
  };
}

async function main() {
  const startedAt = Date.now();
  console.log('1/3 저장소 풀 수집…');
  const pool = await gh.buildPool();
  console.log(`   → ${pool.repos.length}개 (쿼리 ${pool.queries.length}건, 실패 ${(pool.errors || []).length}건)`);

  console.log('2/3 다운로드 보드 수집…');
  const board = await downloads.buildBoard();
  const measured = board.items.filter((item) => typeof item.total === 'number');
  console.log(`   → 측정 ${measured.length}건 / 실패 ${board.failures.length}건`);

  console.log('3/3 릴리즈 스냅샷 정리…');
  const releases = {};
  for (const fullName of downloads.WATCHLIST) {
    try {
      const entry = await gh.getReleases(fullName);
      releases[fullName] = trimReleases(entry.value);
    } catch (err) {
      console.warn(`   · ${fullName} 릴리즈 실패: ${err.message}`);
    }
  }

  const snapshot = {
    generatedAt: new Date().toISOString(),
    capturedAt: new Date().toISOString(),
    generator: 'scripts/build-snapshot.js',
    source: 'GitHub Search API · GitHub Releases API · api.npmjs.org · pypistats.org',
    note: '실제 API 응답을 그대로 저장한 기준시각 스냅샷입니다. 추정치를 넣지 않습니다.',
    pool: { repos: pool.repos, queries: pool.queries, errors: pool.errors || [] },
    board: {
      capturedAt: board.capturedAt,
      items: board.items,
      counts: board.counts,
      failures: board.failures,
      metaMs: board.metaMs,
    },
    releases,
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const body = `'use strict';\n\n/* 자동 생성 파일 — scripts/build-snapshot.js */\nmodule.exports = ${JSON.stringify(snapshot)};\n`;
  fs.writeFileSync(OUT, body);
  const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
  console.log(`\n저장: ${OUT} (${kb}KB, ${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
  console.log(`기준시각: ${snapshot.capturedAt}`);
}

main().catch((err) => {
  console.error('스냅샷 생성 실패:', err.message);
  process.exit(1);
});
