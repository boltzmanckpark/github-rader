'use strict';

/**
 * 인기 Skills 스냅샷 생성 — node scripts/build-skills-snapshot.js
 *
 *   data/skills-snapshot.js 에 '실제로 받아 온 값'만 담는다.
 *   1) skills.sh 공개 리더보드(상위 600개 스킬 · 누적/주간 설치 수)
 *   2) 그 스킬들의 GitHub 저장소 실측(스타·포크·설명·푸시 시각)
 *   3) brief 가 지정한 큐레이션 저장소 + GitHub 토픽 검색 보강
 *   4) 상위 스킬의 skills.sh 상세 페이지(요약·분류·보안 감사·첫 등장)
 *
 *   GITHUB_TOKEN 이 있으면 인증 한도(5,000/시간)로, 없으면 익명 한도로 시도한다.
 *   실패한 저장소는 비워 두고, 빌드 로그에 그대로 남긴다.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const skills = require('../lib/skills');
const catalog = require('../lib/skills-catalog');
const { fetchJson, mapLimit } = require('../lib/http');

const ROOT = path.join(__dirname, '..');
const API = 'https://api.github.com';
const DETAIL_LIMIT = Number(process.env.SKILL_DETAIL_LIMIT || 160);
const TOPIC_LIMIT = Number(process.env.SKILL_TOPIC_LIMIT || 30);

function authHeaders() {
  const token = process.env.GITHUB_TOKEN || '';
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * GitHub JSON 읽기.
 *  1) GITHUB_TOKEN 이 있으면 인증 REST 호출
 *  2) SKILL_BUILD_GH=1 이면 로컬 `gh api`(이미 로그인된 CLI) 경유 — 대량 수집용
 *  3) 그 외에는 익명 REST 호출 (한도 60/시간이라 일부는 실패할 수 있다)
 */
async function githubJson(pathAndQuery) {
  if (process.env.GITHUB_TOKEN) {
    const res = await fetchJson(`${API}/${pathAndQuery}`, {
      timeout: 15000,
      headers: authHeaders(),
      attempts: 2,
    });
    if (!res.ok) {
      const err = new Error(`GitHub ${pathAndQuery}: ${res.error}`);
      err.status = res.status;
      throw err;
    }
    return res.data;
  }
  if (process.env.SKILL_BUILD_GH === '1') {
    try {
      const out = execFileSync('gh', ['api', pathAndQuery], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
      return JSON.parse(out);
    } catch (err) {
      const message = String(err.stderr || err.message || '').trim().split('\n')[0];
      const failure = new Error(`GitHub ${pathAndQuery}: ${message || 'gh api 실패'}`);
      failure.status = /rate limit/i.test(message) ? 429 : 0;
      throw failure;
    }
  }
  const res = await fetchJson(`${API}/${pathAndQuery}`, {
    timeout: 15000,
    headers: { 'User-Agent': 'github-radar/1.0' },
    attempts: 2,
  });
  if (!res.ok) {
    const err = new Error(`GitHub ${pathAndQuery}: ${res.error}`);
    err.status = res.status;
    throw err;
  }
  return res.data;
}

async function fetchRepoMeta(fullName) {
  const data = await githubJson(`repos/${fullName}`);
  return {
    fullName: data.full_name || fullName,
    stars: Number(data.stargazers_count || 0),
    forks: Number(data.forks_count || 0),
    openIssues: Number(data.open_issues_count || 0),
    description: data.description || '',
    topics: Array.isArray(data.topics) ? data.topics.slice(0, 12) : [],
    license: data.license ? data.license.spdx_id || data.license.key || null : null,
    language: data.language || null,
    homepage: data.homepage || null,
    url: data.html_url || `https://github.com/${fullName}`,
    createdAt: data.created_at || null,
    updatedAt: data.updated_at || null,
    pushedAt: data.pushed_at || null,
    archived: Boolean(data.archived),
    ownerType: (data.owner && data.owner.type) || null,
    ownerAvatar: (data.owner && data.owner.avatar_url) || null,
  };
}

async function fetchTopic(topic) {
  const data = await githubJson(
    `search/repositories?q=${encodeURIComponent(`topic:${topic}`)}&sort=stars&order=desc&per_page=${TOPIC_LIMIT}`
  );
  const items = (data && data.items) || [];
  return items
    .filter((item) => !item.fork && !item.archived)
    .map((item) => ({
      fullName: item.full_name,
      stars: Number(item.stargazers_count || 0),
      forks: Number(item.forks_count || 0),
      description: item.description || '',
      topics: Array.isArray(item.topics) ? item.topics.slice(0, 12) : [],
      url: item.html_url,
      pushedAt: item.pushed_at || null,
      updatedAt: item.updated_at || null,
      createdAt: item.created_at || null,
      license: item.license ? item.license.spdx_id || item.license.key || null : null,
      language: item.language || null,
      homepage: item.homepage || null,
      archived: Boolean(item.archived),
      topic,
    }));
}

function firstSentence(text, max = 160) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const match = clean.match(/^.{10,}?[.!?](?=\s|$)/);
  const sentence = match ? match[0] : clean;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

async function main() {
  const startedAt = new Date();
  console.log('1) skills.sh 리더보드 …');
  const leaderboard = await skills.fetchLeaderboard();
  console.log(`   ${leaderboard.skills.length}개 스킬 · ${new Set(leaderboard.skills.map((s) => s.source)).size}개 저장소`);

  const sources = [...new Set(leaderboard.skills.map((s) => s.source))].filter((s) => s.includes('/'));
  const wellKnown = [...new Set(leaderboard.skills.map((s) => s.source))].filter((s) => !s.includes('/'));
  console.log(`   GitHub 소스 ${sources.length}개 · well-known 소스 ${wellKnown.length}개(${wellKnown.join(', ')})`);

  const seedNames = catalog.SEED_REPOS.map((s) => s.fullName);
  const targets = [...new Set([...sources, ...seedNames])];
  console.log(`2) GitHub 저장소 실측 ${targets.length}개 …`);

  const repos = {};
  const failures = [];
  let done = 0;
  await mapLimit(targets, 5, async (fullName) => {
    try {
      repos[fullName] = await fetchRepoMeta(fullName);
    } catch (err) {
      failures.push({ fullName, error: err.message });
      if (err.status === 403 || err.status === 429) await sleep(2500);
    }
    done += 1;
    if (done % 20 === 0) console.log(`   ${done}/${targets.length}`);
  });
  console.log(`   성공 ${Object.keys(repos).length} · 실패 ${failures.length}`);

  console.log('3) GitHub 토픽 검색 …');
  const topicRepos = {};
  const topicMeta = [];
  for (const topic of catalog.TOPICS) {
    try {
      const items = await fetchTopic(topic);
      topicMeta.push({ topic, fetched: items.length });
      for (const item of items) {
        if (!repos[item.fullName]) topicRepos[item.fullName] = { ...item, topic };
      }
      console.log(`   topic:${topic} ${items.length}개`);
    } catch (err) {
      topicMeta.push({ topic, error: err.message });
      console.log(`   topic:${topic} 실패 — ${err.message}`);
    }
  }

  console.log(`4) 상위 ${DETAIL_LIMIT}개 스킬 상세 페이지 …`);
  const detail = {};
  const detailFailures = [];
  const topSkills = leaderboard.skills.slice(0, DETAIL_LIMIT);
  await mapLimit(topSkills, 4, async (skill) => {
    try {
      const page = await skills.fetchSkillDetail(skill.source, skill.skillId);
      detail[`${skill.source}/${skill.skillId}`] = {
        installCommand: page.installCommand,
        category: page.category,
        summary: page.summary,
        summaryShort: firstSentence(page.summary),
        firstSeen: page.firstSeen,
        audits: page.audits,
        installsLabel: page.installsLabel,
        starsLabel: page.starsLabel,
      };
    } catch (err) {
      detailFailures.push({ id: `${skill.source}/${skill.skillId}`, error: err.message });
    }
  });
  console.log(`   성공 ${Object.keys(detail).length} · 실패 ${detailFailures.length}`);

  const snapshot = {
    generatedAt: new Date().toISOString(),
    capturedAt: new Date().toISOString(),
    generator: 'scripts/build-skills-snapshot.js',
    source: 'skills.sh 리더보드(누적 설치 수) · GitHub REST API(스타·포크·설명)',
    leaderboard: {
      capturedAt: leaderboard.capturedAt,
      skills: leaderboard.skills,
    },
    repos,
    topicRepos,
    topicMeta,
    detail,
    failures: { repos: failures, detail: detailFailures },
  };

  const out = path.join(ROOT, 'data', 'skills-snapshot.js');
  const body =
    "'use strict';\n\n/* 자동 생성 파일 — scripts/build-skills-snapshot.js (직접 고치지 말 것) */\n" +
    `module.exports = ${JSON.stringify(snapshot)};\n`;
  fs.writeFileSync(out, body);

  console.log(`\n저장 ${path.relative(ROOT, out)} · ${(body.length / 1024).toFixed(0)}KB · ${Date.now() - startedAt.getTime()}ms`);
  if (failures.length) console.log(`저장소 실패 ${failures.length}건: ${failures.slice(0, 5).map((f) => f.fullName).join(', ')}`);
  if (detailFailures.length) console.log(`상세 실패 ${detailFailures.length}건: ${detailFailures.slice(0, 3).map((f) => f.id).join(', ')}`);
}

main().catch((err) => {
  console.error('스냅샷 생성 실패:', err);
  process.exit(1);
});
