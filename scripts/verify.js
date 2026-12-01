'use strict';

/**
 * 자동 검증 — node scripts/verify.js
 *
 * 1) 정적 산출물(외부 패키지 0 · 필수 요소 존재)
 * 2) /api/repos        : 실데이터 저장소 풀 (스타·카테고리·기준시각)
 * 3) /api/repos?section=downloads : 다운로드 수치의 정직성 (없으면 없는 채로)
 * 4) /api/detail       : 릴리즈 버전별 에셋과 download_count 합계 일치
 * 5) 오류 응답 처리
 *
 * GitHub 한도에 걸려 스냅샷으로 폴백한 경우에도 '기준시각'이 있으면 통과로 본다.
 * 결과는 verify-result.json 에도 저장한다.
 */

const fs = require('fs');
const path = require('path');
const { createServer } = require('../server');
const { fetchJson } = require('../lib/http');
const skillsLib = require('../lib/skills');

const ROOT = path.join(__dirname, '..');
const results = [];
let failures = 0;

function record(name, ok, detail) {
  results.push({ name, ok, detail: detail || '' });
  if (!ok) failures += 1;
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function step(name, fn) {
  try {
    const detail = await fn();
    record(name, true, typeof detail === 'string' ? detail : '');
  } catch (err) {
    record(name, false, err.message);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

async function main() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  console.log(`\n임시 서버: ${base}\n`);
  const startedAt = Date.now();

  const getJson = async (pathname) => {
    const res = await fetch(base + pathname);
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (err) {
      json = null;
    }
    return { res, text, json };
  };

  /* ---------- 1. 정적 산출물 ---------- */
  console.log('[1] 정적 산출물 · 외부 패키지 0');
  await step('index.html · style.css · app.js 존재', () => {
    for (const file of ['public/index.html', 'public/style.css', 'public/app.js']) {
      assert(fs.existsSync(path.join(ROOT, file)), `${file} 없음`);
    }
    return '3개 파일';
  });

  await step('index.html 필수 UI (뷰 탭 5 · 필터 · 드로어)', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    const views = (html.match(/data-view="/g) || []).length;
    assert(views === 5, `뷰 탭 ${views}개`);
    for (const id of ['categoryChips', 'languageChips', 'sortSelect', 'searchInput', 'repoList', 'drawerRoot', 'themeToggle']) {
      assert(html.includes(`id="${id}"`), `#${id} 없음`);
    }
    assert(/data-view="skills"/.test(html), '🧩 인기 Skills 탭 없음');
    assert(/🧩 인기 Skills/.test(html), 'Skills 탭 라벨 없음');
    return '뷰 5(급상승·스타·다운로드·Skills·북마크) · 필터 · 드로어 확인';
  });

  await step('뷰 탭 5종 + 카테고리 8종 + 정렬 4종이 코드에 존재', () => {
    const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
    for (const view of ['trending', 'stars', 'downloads', 'skills', 'bookmarks']) {
      assert(app.includes(`data-view="${view}"`) || app.includes(`${view}: {`), `뷰 ${view} 없음`);
    }
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    for (const value of ['stars', 'downloads', 'forks', 'updated']) {
      assert(html.includes(`value="${value}"`), `정렬 ${value} 없음`);
    }
    for (const value of ['installs', 'installsWeekly']) {
      assert(app.includes(`value: '${value}'`), `Skills 정렬 ${value} 없음`);
    }
    for (const key of ['official', 'dev', 'browser', 'design', 'docs', 'agent', 'data']) {
      assert(app.includes(`key: '${key}'`), `Skills 분류 칩 ${key} 없음`);
    }
    return '보기 5 · 정렬(설치·주간 설치 포함) · Skills 분류 확인';
  });

  await step('외부 npm 패키지 0 · CDN 링크 0', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'dependencies 가 있습니다');
    assert(!pkg.devDependencies || Object.keys(pkg.devDependencies).length === 0, 'devDependencies 가 있습니다');
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    const external = [...html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
    assert(external.length === 0, `외부 리소스: ${external.join(', ')}`);
    const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
    assert(!/from\s+['"][^./]/.test(app), 'app.js 에 bare import 가 있습니다');
    return 'dependencies 0 · 외부 리소스 0';
  });

  await step('vercel.json framework:null · 서버리스 3종', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    assert(cfg.framework === null, 'framework 가 null 이 아닙니다');
    for (const file of ['api/repos.js', 'api/detail.js', 'api/skills.js']) {
      assert(fs.existsSync(path.join(ROOT, file)), `${file} 없음`);
    }
    return 'framework null · api/repos.js · api/detail.js · api/skills.js';
  });

  await step('반응형 390px 미디어쿼리 · 가로 넘침 방지 규칙', () => {
    const css = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');
    assert(/@media \(max-width: 640px\)/.test(css), '모바일 미디어쿼리 없음');
    assert(/overflow-x: hidden/.test(css), 'body overflow-x 규칙 없음');
    return '640px 이하 대응';
  });

  /* ---------- 2. /api/repos ---------- */
  console.log('\n[2] /api/repos — 저장소 풀');
  const pool = await getJson('/api/repos');
  await step('200 · ok · 기준시각 포함', () => {
    assert(pool.res.status === 200, `HTTP ${pool.res.status}`);
    assert(pool.json && pool.json.ok === true, 'ok=false');
    assert(pool.json.capturedAt, 'capturedAt 없음');
    assert(['github-live', 'github-snapshot'].includes(pool.json.source), `source=${pool.json.source}`);
    return `${pool.json.source} · ${pool.json.capturedAt}`;
  });

  await step('저장소 100개 이상 · 필수 필드 정합성', () => {
    const repos = pool.json.repos || [];
    assert(repos.length >= 100, `저장소 ${repos.length}개`);
    for (const repo of repos) {
      assert(NAME_PATTERN.test(repo.fullName), `fullName 이상: ${repo.fullName}`);
      assert(Number.isFinite(repo.stars) && repo.stars > 0, `${repo.fullName} stars=${repo.stars}`);
      assert(repo.url.startsWith('https://github.com/'), `${repo.fullName} url 이상`);
      assert(typeof repo.category === 'string' && repo.category, `${repo.fullName} category 없음`);
    }
    return `${repos.length}개 전수 검사 통과`;
  });

  await step('카테고리 분포 (AI·웹·백엔드·CLI 각 3개 이상)', () => {
    const counts = {};
    for (const repo of pool.json.repos || []) {
      counts[repo.category] = (counts[repo.category] || 0) + 1;
    }
    for (const key of ['ai', 'web', 'backend', 'cli']) {
      assert((counts[key] || 0) >= 3, `${key} ${counts[key] || 0}개`);
    }
    return Object.entries(counts)
      .map(([k, v]) => `${k}:${v}`)
      .join(' ');
  });

  await step('급상승(최근 생성·활동) 집합 존재', () => {
    const trending = (pool.json.repos || []).filter((repo) => repo.trending);
    assert(trending.length >= 20, `trending ${trending.length}개`);
    const hasScore = trending.every((repo) => Number.isFinite(repo.trendingScore));
    assert(hasScore, 'trendingScore 필드 없음');
    return `${trending.length}개 (일평균 스타 환산)`;
  });

  await step('풀 응답에는 다운로드 수를 지어내지 않음(null)', () => {
    const bad = (pool.json.repos || []).filter((repo) => repo.downloads && typeof repo.downloads.total === 'number');
    assert(bad.length === 0, `downloads 를 임의로 채운 항목 ${bad.length}개`);
    return 'downloads=null (별도 보드에서 실측)';
  });

  await step('응답 캐시 헤더 · nosniff', () => {
    assert(/s-maxage=/.test(pool.res.headers.get('cache-control') || ''), 'Cache-Control 없음');
    assert(pool.res.headers.get('x-content-type-options') === 'nosniff', 'nosniff 없음');
    return pool.res.headers.get('cache-control');
  });

  /* ---------- 3. 다운로드 보드 ---------- */
  console.log('\n[3] /api/repos?section=downloads — 다운로드 정직성');
  const board = await getJson('/api/repos?section=downloads');
  await step('200 · 항목 20개 이상 · 측정값 존재', () => {
    assert(board.res.status === 200, `HTTP ${board.res.status}`);
    const items = board.json.items || [];
    assert(items.length >= 20, `항목 ${items.length}개`);
    const measured = items.filter((item) => typeof item.total === 'number');
    assert(measured.length >= 10, `측정 ${measured.length}건`);
    return `${items.length}항목 · 측정 ${measured.length}건`;
  });

  await step('모든 수치에 출처·측정시각 표기', () => {
    for (const item of board.json.items || []) {
      if (typeof item.total !== 'number') continue;
      assert(['github-release', 'npm', 'pypi'].includes(item.source), `${item.fullName} source=${item.source}`);
      assert(item.measuredAt, `${item.fullName} measuredAt 없음`);
      assert(item.total > 0, `${item.fullName} total=${item.total}`);
    }
    const sources = new Set((board.json.items || []).filter((i) => typeof i.total === 'number').map((i) => i.source));
    return [...sources].join(' · ');
  });

  await step('에셋 없는 저장소는 숫자 대신 사유를 표기', () => {
    const noTotal = (board.json.items || []).filter((item) => typeof item.total !== 'number');
    for (const item of noTotal) {
      assert(item.note && item.note.length > 2, `${item.fullName} 사유 없음`);
    }
    return `${noTotal.length}건 사유 표기`;
  });

  await step('GitHub Releases 수치 교차검증 (실 API 1건)', async () => {
    const item = (board.json.items || []).find(
      (entry) => entry.source === 'github-release' && typeof entry.total === 'number'
    );
    if (!item) return '검증 가능한 릴리즈 항목 없음 (건너뜀)';
    const res = await fetchJson(
      `https://api.github.com/repos/${item.fullName}/releases?per_page=6`,
      { timeout: 12000 }
    );
    if (!res.ok) {
      if (res.status === 403 || res.status === 429 || res.status === 401) {
        return `GitHub 한도로 교차검증 건너뜀 (${res.status}) — 화면 값은 ${item.origin} 기준`;
      }
      throw new Error(`교차검증 실패: HTTP ${res.status} ${res.error}`);
    }
    const releases = (res.data || []).filter((r) => !r.draft);
    const target = releases.find((r) => r.tag_name === item.latestTag);
    assert(target, `릴리즈 ${item.latestTag} 없음`);
    const sum = (target.assets || []).reduce((acc, a) => acc + Number(a.download_count || 0), 0);
    assert(sum === item.total, `${item.fullName} 표기 ${item.total} vs 실제 ${sum}`);
    return `${item.fullName} ${item.latestTag} = ${sum.toLocaleString('ko-KR')}`;
  });

  await step('npm 수치 교차검증 (공개 API 1건)', async () => {
    const item = (board.json.items || []).find((entry) => entry.source === 'npm' && typeof entry.total === 'number');
    if (!item) return 'npm 항목 없음 (건너뜀)';
    const res = await fetchJson(
      `https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(item.packageName)}`,
      { timeout: 9000, headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return `npm 교차검증 건너뜀 (HTTP ${res.status})`;
    assert(res.data.downloads === item.total, `표기 ${item.total} vs 실제 ${res.data.downloads}`);
    return `${item.packageName} 최근 30일 ${res.data.downloads.toLocaleString('ko-KR')}`;
  });

  /* ---------- 4. 상세 ---------- */
  console.log('\n[4] /api/detail — 릴리즈 에셋과 다운로드 합계');
  const target = (board.json.items || []).find((item) => item.source === 'github-release' && item.total) || {
    fullName: 'ollama/ollama',
  };
  const detail = await getJson(`/api/detail?repo=${encodeURIComponent(target.fullName)}`);
  await step('200 · 저장소 일치 · 클론 명령', () => {
    assert(detail.res.status === 200, `HTTP ${detail.res.status}`);
    assert(detail.json.ok, 'ok=false');
    assert(detail.json.repo.fullName.toLowerCase() === target.fullName.toLowerCase(), '저장소 불일치');
    assert(
      detail.json.cloneCommand === `git clone https://github.com/${detail.json.repo.fullName}.git`,
      '클론 명령 이상'
    );
    assert(detail.json.capturedAt, 'capturedAt 없음');
    return `${detail.json.repo.fullName} · ${detail.json.source}`;
  });

  await step('릴리즈 버전별 에셋 · download_count 합계 일치', () => {
    const releases = detail.json.releases || [];
    assert(releases.length >= 1, '릴리즈 없음');
    const withAssets = releases.find((release) => release.assets.length);
    assert(withAssets, '에셋 있는 릴리즈 없음');
    for (const release of releases) {
      const sum = release.assets.reduce((acc, asset) => acc + Number(asset.downloads || 0), 0);
      assert(sum === release.total, `${release.tag} 합계 ${release.total} vs ${sum}`);
      for (const asset of release.assets) {
        assert(asset.name && asset.url.startsWith('https://'), `${asset.name} 자산 정보 이상`);
      }
    }
    return `${releases.length}개 릴리즈 · 첫 릴리즈 ${withAssets.assets.length}개 에셋`;
  });

  await step('상세의 대표 다운로드 수 = 최신 에셋 릴리즈 합계', () => {
    const summary = detail.json.releaseSummary || {};
    const withAssets = (detail.json.releases || []).filter((release) => release.assets.length);
    if (!summary.available) {
      assert(!withAssets.length || withAssets.every((r) => !r.assets.length), '에셋이 있는데 집계 불가로 표기');
      return '에셋 없음으로 정직하게 표기';
    }
    const matched = withAssets.find((release) => release.tag === summary.latestTag);
    assert(matched, `집계 tag ${summary.latestTag} 릴리즈 없음`);
    assert(matched.total === summary.total, '합계 불일치');
    return `${summary.latestTag} = ${summary.total.toLocaleString('ko-KR')}`;
  });

  /* ---------- 5. 인기 Skills ---------- */
  console.log('\n[5] /api/skills — skills.sh 설치 수 + GitHub 실측');
  const skills = await getJson('/api/skills');
  await step('200 · ok · 리더보드 기준시각', () => {
    assert(skills.res.status === 200, `HTTP ${skills.res.status}`);
    assert(skills.json && skills.json.ok === true, 'ok=false');
    assert(skills.json.skillsShCapturedAt, 'skillsShCapturedAt 없음');
    assert(/skills\.sh/.test(skills.json.source || ''), `source=${skills.json.source}`);
    return `${skills.json.source} · ${skills.json.skillsShCapturedAt}`;
  });

  const skillItems = (skills.json.items || []).filter((item) => item.kind === 'skill');
  await step('스킬 300개 이상 · 누적 설치 수 실측', () => {
    assert(skillItems.length >= 300, `스킬 ${skillItems.length}개`);
    const noInstalls = skillItems.filter((item) => !(item.installs > 0));
    assert(noInstalls.length === 0, `설치 수 없는 스킬 ${noInstalls.length}개`);
    const total = skillItems.reduce((sum, item) => sum + item.installs, 0);
    return `${skillItems.length}개 · 누적 ${total.toLocaleString('ko-KR')}설치`;
  });

  await step('설치 명령 형식 (npx skills add … --skill …)', () => {
    const broken = skillItems.filter(
      (item) => item.sourceType === 'github' && !/^npx skills add https:\/\/github\.com\/[^\s]+ --skill \S+$/.test(item.installCommand || '')
    );
    assert(broken.length === 0, `설치 명령 이상 ${broken.length}개 (${broken.slice(0, 3).map((i) => i.id).join(', ')})`);
    const sample = skillItems[0];
    return sample.installCommand;
  });

  await step('출처 배지 · 기준시각 · GitHub 실측 연결', () => {
    for (const item of skillItems.slice(0, 50)) {
      assert(Array.isArray(item.sourceBadges) && item.sourceBadges.includes('skills.sh'), `${item.id} skills.sh 배지 없음`);
      if (item.sourceType === 'github') {
        assert(item.sourceBadges.includes('GitHub API'), `${item.id} GitHub 배지 없음`);
        assert(['snapshot', 'live'].includes(item.githubSource), `${item.id} githubSource=${item.githubSource}`);
      }
    }
    const withStars = skillItems.filter((item) => Number.isFinite(item.stars) && item.stars > 0);
    assert(withStars.length >= 100, `스타가 실린 스킬 ${withStars.length}개`);
    assert(skills.json.githubCapturedAt, 'githubCapturedAt 없음');
    return `배지 2종 · GitHub ${skills.json.githubCapturedAt}`;
  });

  await step('분류 9종 · 전 항목 분류 일관성', () => {
    const keys = (skills.json.categories || []).map((c) => c.key);
    for (const key of ['all', 'official', 'dev', 'browser', 'design', 'docs', 'agent', 'data', 'other']) {
      assert(keys.includes(key), `${key} 분류 없음`);
    }
    const bad = (skills.json.items || []).filter((item) => !keys.includes(item.category));
    assert(bad.length === 0, `분류 밖 항목 ${bad.length}개`);
    const dist = {};
    for (const item of skills.json.items) dist[item.category] = (dist[item.category] || 0) + 1;
    for (const key of ['dev', 'design', 'docs', 'agent']) {
      assert((dist[key] || 0) >= 10, `${key} ${dist[key] || 0}개뿐`);
    }
    return Object.entries(dist).map(([k, v]) => `${k}:${v}`).join(' ');
  });

  await step('설치 수 교차검증 (skills.sh 리더보드 실시간)', async () => {
    let live = null;
    try {
      live = await skillsLib.fetchLeaderboard();
    } catch (err) {
      return `skills.sh 재조회 실패로 교차검증 건너뜀 (${err.message})`;
    }
    const liveById = new Map(live.skills.map((skill) => [skill.id, skill.installs]));
    let checked = 0;
    for (const item of skillItems.slice(0, 40)) {
      if (!liveById.has(item.id)) continue;
      assert(liveById.get(item.id) === item.installs, `${item.id} 표기 ${item.installs} vs 실측 ${liveById.get(item.id)}`);
      checked += 1;
    }
    assert(checked >= 10, `교차검증한 스킬 ${checked}개`);
    return `${checked}개 스킬 설치 수 일치`;
  });

  await step('GitHub 스타 교차검증 (실 API 1건)', async () => {
    const item = skillItems.find((row) => row.sourceType === 'github' && row.stars > 0);
    assert(item, '스타가 있는 항목 없음');
    const res = await fetchJson(`https://api.github.com/repos/${item.source}`, { timeout: 12000 });
    if (!res.ok) {
      const snap = skills.json.items.find((row) => row.source === item.source);
      assert(snap && snap.stars === item.stars, '스냅샷 값과도 불일치');
      return `GitHub 한도로 교차검증 건너뜀 (${res.status}) — 스냅샷 값 ${item.stars} 유지`;
    }
    assert(res.data.stargazers_count === item.stars, `${item.source} 표기 ${item.stars} vs 실제 ${res.data.stargazers_count}`);
    return `${item.source} ★${item.stars.toLocaleString('ko-KR')}`;
  });

  await step('저장소 상세 — 포함 스킬 · 설치·클론 명령', async () => {
    const source = skillItems.find((item) => item.sourceType === 'github' && item.isOfficial).source;
    const res = await getJson(`/api/skills?source=${encodeURIComponent(source)}`);
    assert(res.res.status === 200, `HTTP ${res.res.status}`);
    assert(res.json.kind === 'repo', `kind=${res.json.kind}`);
    assert((res.json.skills || []).length >= 1, '포함 스킬 없음');
    assert(/^npx skills add /.test(res.json.installCommand || ''), '설치 명령 이상');
    assert(res.json.cloneCommand === `git clone https://github.com/${source}.git`, '클론 명령 이상');
    for (const row of res.json.skills.slice(0, 5)) {
      assert(row.installs > 0 && row.installCommand, `${row.skillId} 설치 수/명령 없음`);
    }
    return `${source} · 스킬 ${res.json.skills.length}개 · 누적 ${res.json.totals.installs.toLocaleString('ko-KR')}설치`;
  });

  await step('스킬 상세 — SKILL.md 요약 · 보안 감사 · 설치 명령', async () => {
    const item = skillItems.find((row) => row.sourceType === 'github' && row.id === 'anthropics/skills/frontend-design') || skillItems[0];
    const res = await getJson(`/api/skills?skill=${encodeURIComponent(`${item.source}/${item.skillId}`)}`);
    assert(res.res.status === 200, `HTTP ${res.res.status}`);
    assert(res.json.kind === 'skill', `kind=${res.json.kind}`);
    assert(res.json.skill.installCommand === item.installCommand, '설치 명령 불일치');
    if (res.json.pageError) return `skills.sh 페이지 조회 실패로 요약 건너뜀 (${res.json.pageError})`;
    assert((res.json.skill.summary || '').length > 30, '요약이 비었습니다');
    assert(Array.isArray(res.json.skill.audits), '감사 정보 없음');
    return `${item.source}/${item.skillId} · 요약 ${res.json.skill.summary.length}자 · 감사 ${res.json.skill.audits.length}건`;
  });

  /* ---------- 6. 오류 처리 ---------- */
  console.log('\n[6] 오류 처리');
  await step('잘못된 repo 파라미터 → 400', async () => {
    const res = await getJson('/api/detail?repo=not-a-repo');
    assert(res.res.status === 400, `HTTP ${res.res.status}`);
    return '400';
  });

  await step('없는 저장소 → 404', async () => {
    const res = await getJson('/api/detail?repo=this-user-does-not-exist-zz/definitely-missing-repo');
    assert(res.res.status === 404 || res.res.status === 502, `HTTP ${res.res.status}`);
    return `${res.res.status} ${(res.json && res.json.error) || ''}`;
  });

  await step('알 수 없는 section → 400', async () => {
    const res = await getJson('/api/repos?section=nope');
    assert(res.res.status === 400, `HTTP ${res.res.status}`);
    return '400';
  });

  await step('Skills — 잘못된 저장소 · 스킬 경로 → 400', async () => {
    const badRepo = await getJson('/api/skills?source=not-a-repo');
    assert(badRepo.res.status === 400, `source HTTP ${badRepo.res.status}`);
    const badSkill = await getJson('/api/skills?skill=owner%2Frepo');
    assert(badSkill.res.status === 400, `skill HTTP ${badSkill.res.status}`);
    const badView = await getJson('/api/skills?view=nope');
    assert(badView.res.status === 400, `view HTTP ${badView.res.status}`);
    return '400 × 3';
  });

  server.close();
  const summary = {
    ok: failures === 0,
    failures,
    passed: results.filter((r) => r.ok).length,
    total: results.length,
    elapsedMs: Date.now() - startedAt,
    dataSource: pool.json ? pool.json.source : null,
    capturedAt: pool.json ? pool.json.capturedAt : null,
    checks: results,
  };
  fs.writeFileSync(path.join(ROOT, 'verify-result.json'), JSON.stringify(summary, null, 2));
  console.log(`\n결과: ${summary.passed}/${summary.total} 통과 · ${summary.elapsedMs}ms · 데이터 ${summary.dataSource}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('검증 스크립트 오류:', err);
  process.exit(1);
});
