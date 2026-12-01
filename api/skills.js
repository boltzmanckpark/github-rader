'use strict';

/**
 * GET /api/skills                     → 🧩 인기 Skills 목록 (skills.sh 실측 설치 수 + GitHub 실측)
 * GET /api/skills?source=owner/repo   → 저장소 상세 (포함 스킬·설치 명령·클론 명령)
 * GET /api/skills?skill=owner/repo/id → 스킬 상세 (SKILL.md 요약·분류·보안 감사)
 *
 * · 설치 수: skills.sh 공개 리더보드(익명 텔레메트리 집계) — 우리가 만들지 않는다.
 * · 스타·포크·설명: GitHub REST API. 실시간 호출이 막히면 기준시각이 찍힌 스냅샷으로 폴백.
 * · 숫자가 없는 항목은 null 로 두고 사유를 표기한다.
 */

const gh = require('../lib/github');
const skills = require('../lib/skills');
const catalog = require('../lib/skills-catalog');
const { isoKst } = require('../lib/time');

const NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const LIVE_LIMIT = 6;
const LIVE_STALE_MS = 24 * 60 * 60 * 1000;

let snapshotCache = null;
let snapshotLoaded = false;

function snapshot() {
  if (snapshotLoaded) return snapshotCache;
  snapshotLoaded = true;
  try {
    // eslint-disable-next-line global-require, import-only-dynamic-require
    snapshotCache = require('../data/skills-snapshot.js');
  } catch (err) {
    snapshotCache = null;
  }
  return snapshotCache;
}

function send(res, status, payload, cacheControl) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

/* ------------------------------------------------------------------ */
/* GitHub 저장소 메타 — 스냅샷 + 제한적 실시간                          */
/* ------------------------------------------------------------------ */

const liveRepoCache = new Map();

function snapshotRepo(fullName) {
  const snap = snapshot();
  if (!snap) return null;
  return (snap.repos && snap.repos[fullName]) || null;
}

function repoIsStale() {
  const snap = snapshot();
  if (!snap || !snap.capturedAt) return true;
  return Date.now() - new Date(snap.capturedAt).getTime() > LIVE_STALE_MS;
}

/**
 * 목록에 필요한 저장소 메타를 모은다.
 * 스냅샷이 24시간보다 오래됐을 때만 상위 LIVE_LIMIT 개를 실시간으로 다시 받는다
 * (익명 GitHub 한도 60/시간을 /api/detail 같은 다른 기능과 나눠 쓰기 위한 상한).
 */
async function loadRepoMeta(fullNames, installedOrder) {
  const meta = new Map();
  const missing = [];
  const snap = snapshot();
  const snapCapturedAt = snap ? snap.capturedAt : null;
  for (const fullName of fullNames) {
    const entry = snapshotRepo(fullName);
    if (entry) meta.set(fullName, { ...entry, githubSource: 'snapshot', capturedAt: snapCapturedAt });
    else missing.push(fullName);
  }

  const liveTargets = [];
  if (repoIsStale()) {
    for (const fullName of installedOrder.slice(0, LIVE_LIMIT)) {
      if (!liveTargets.includes(fullName)) liveTargets.push(fullName);
    }
  }
  for (const fullName of missing.slice(0, LIVE_LIMIT)) {
    if (!liveTargets.includes(fullName)) liveTargets.push(fullName);
  }

  await Promise.all(
    liveTargets.map(async (fullName) => {
      const cached = liveRepoCache.get(fullName);
      if (cached && Date.now() - cached.at < 30 * 60 * 1000) return;
      try {
        const repo = await gh.getRepo(fullName);
        liveRepoCache.set(fullName, { at: Date.now(), value: repo });
        meta.set(fullName, {
          fullName: repo.fullName,
          stars: repo.stars,
          forks: repo.forks,
          description: repo.description,
          topics: repo.topics,
          license: repo.license ? repo.license.key || repo.license.name : null,
          language: repo.language,
          homepage: repo.homepage,
          url: repo.url,
          createdAt: repo.createdAt,
          updatedAt: repo.updatedAt,
          pushedAt: repo.pushedAt,
          archived: repo.archived,
          ownerAvatar: repo.ownerAvatar,
          githubSource: 'live',
          capturedAt: new Date().toISOString(),
        });
      } catch (err) {
        /* 실패하면 스냅샷 값(있다면)을 그대로 쓴다 */
      }
    })
  );

  for (const [fullName, entry] of liveRepoCache) {
    if (!meta.has(fullName) && Date.now() - entry.at < 30 * 60 * 1000) {
      meta.set(fullName, {
        fullName: entry.value.fullName,
        stars: entry.value.stars,
        forks: entry.value.forks,
        description: entry.value.description,
        topics: entry.value.topics,
        license: entry.value.license ? entry.value.license.key || entry.value.license.name : null,
        language: entry.value.language,
        homepage: entry.value.homepage,
        url: entry.value.url,
        createdAt: entry.value.createdAt,
        updatedAt: entry.value.updatedAt,
        pushedAt: entry.value.pushedAt,
        archived: entry.value.archived,
        ownerAvatar: entry.value.ownerAvatar,
        githubSource: 'live',
        capturedAt: new Date(entry.at).toISOString(),
      });
    }
  }

  return meta;
}

/* ------------------------------------------------------------------ */
/* 리더보드                                                             */
/* ------------------------------------------------------------------ */

function readLeaderboard() {
  const snap = snapshot();
  return (snap && snap.leaderboard && snap.leaderboard.skills) || [];
}

async function leaderboard() {
  try {
    const entry = await skills.getLeaderboard();
    return {
      skills: entry.value.skills,
      capturedAt: entry.value.capturedAt,
      source: 'skills.sh-live',
      cached: entry.cached,
      stale: Boolean(entry.stale),
      error: entry.error || null,
    };
  } catch (err) {
    const snap = snapshot();
    const rows = readLeaderboard();
    if (!rows.length) throw err;
    return {
      skills: rows,
      capturedAt: (snap.leaderboard && snap.leaderboard.capturedAt) || snap.capturedAt,
      source: 'skills.sh-snapshot',
      cached: true,
      stale: true,
      error: err.message,
    };
  }
}

/* ------------------------------------------------------------------ */
/* 항목 만들기                                                          */
/* ------------------------------------------------------------------ */

function skillDetailSnapshot(source, skillId) {
  const snap = snapshot();
  if (!snap || !snap.detail) return null;
  return snap.detail[`${source}/${skillId}`] || null;
}

function buildSkillItem(skill, repo, summary) {
  const detail = skillDetailSnapshot(skill.source, skill.skillId);
  const isGithub = skill.sourceType === 'github';
  const shortSummary = detail && (detail.summaryShort || (detail.summary ? detail.summary.slice(0, 150) : ''));
  const description = shortSummary || (repo && repo.description) || '';
  const cls = catalog.classifySkill({
    name: skill.name,
    description,
    topics: (repo && repo.topics) || [],
    skillsShCategory: detail ? detail.category : null,
    isOfficial: skill.isOfficial,
    source: skill.source,
  });
  return {
    id: skill.id,
    kind: 'skill',
    name: skill.name,
    skillId: skill.skillId,
    source: skill.source,
    owner: isGithub ? skill.source.split('/')[0] : skill.source,
    sourceType: skill.sourceType,
    description,
    descriptionSource: shortSummary ? 'skills.sh' : repo && repo.description ? 'github' : 'none',
    installs: skill.installs,
    weeklyLatest: skill.weeklyLatest,
    weeklyChange: skill.weeklyChange,
    isOfficial: skill.isOfficial,
    category: cls.primary,
    categoryLabel: catalog.categoryLabel(cls.primary),
    categories: cls.categories,
    categorySource: cls.source,
    stars: repo && Number.isFinite(repo.stars) ? repo.stars : null,
    forks: repo && Number.isFinite(repo.forks) ? repo.forks : null,
    repoUrl: repo ? repo.url : isGithub ? `https://github.com/${skill.source}` : null,
    repoPushedAt: repo ? repo.pushedAt : null,
    repoUpdatedAt: repo ? repo.updatedAt : null,
    repoArchived: repo ? Boolean(repo.archived) : false,
    skillsShUrl: isGithub ? catalog.skillsShUrl(skill.source, skill.skillId) : null,
    installCommand: isGithub ? catalog.installCommand(skill.source, skill.skillId) : null,
    installCommandNote: isGithub ? null : 'well-known 소스 — skills.sh 에 개별 페이지·설치 명령이 없습니다',
    agents: isGithub ? 'cli' : null,
    githubSource: repo ? repo.githubSource : 'none',
    githubCapturedAt: repo ? repo.capturedAt || null : null,
    sourceBadges: isGithub ? ['skills.sh', 'GitHub API'] : ['skills.sh'],
    firstSeen: detail ? detail.firstSeen : null,
    audits: detail ? detail.audits : [],
  };
}

function buildRepoItem(fullName, repo, kind, forcedCategory, origin) {
  const cls = catalog.classifySkill({
    name: fullName,
    description: repo ? repo.description : '',
    topics: (repo && repo.topics) || [],
    isOfficial: false,
    source: fullName,
  });
  const category = forcedCategory && catalog.SKILL_CATEGORIES.some((c) => c.key === forcedCategory)
    ? forcedCategory
    : cls.primary;
  const categories = forcedCategory ? [forcedCategory, ...cls.categories.filter((k) => k !== forcedCategory)] : cls.categories;
  return {
    id: fullName,
    kind: kind === 'collection' ? 'collection' : 'repo',
    name: fullName.split('/')[1] || fullName,
    skillId: null,
    source: fullName,
    owner: fullName.split('/')[0],
    sourceType: 'github',
    description: (repo && repo.description) || '',
    descriptionSource: repo && repo.description ? 'github' : 'none',
    installs: null,
    weeklyLatest: null,
    weeklyChange: null,
    isOfficial: category === 'official' || (repo ? catalog.OFFICIAL_OWNERS.has(fullName.split('/')[0]) : false),
    category,
    categoryLabel: catalog.categoryLabel(category),
    categories,
    categorySource: 'rule',
    stars: repo && Number.isFinite(repo.stars) ? repo.stars : null,
    forks: repo && Number.isFinite(repo.forks) ? repo.forks : null,
    repoUrl: repo ? repo.url : `https://github.com/${fullName}`,
    repoPushedAt: repo ? repo.pushedAt : null,
    repoUpdatedAt: repo ? repo.updatedAt : null,
    repoArchived: repo ? Boolean(repo.archived) : false,
    skillsShUrl: catalog.skillsShUrl(fullName, null),
    installCommand: kind === 'collection' ? null : `npx skills add https://github.com/${fullName}`,
    installCommandNote: kind === 'collection' ? '큐레이션 목록 — 모아 둔 스킬을 골라 설치' : null,
    agents: kind === 'collection' ? null : 'cli',
    githubSource: repo ? repo.githubSource : 'none',
    githubCapturedAt: repo ? repo.capturedAt || null : null,
    sourceBadges: ['GitHub API'],
    firstSeen: null,
    audits: [],
    origin,
  };
}

function aggregateRepos(skillItems) {
  const map = new Map();
  for (const item of skillItems) {
    if (!map.has(item.source)) {
      map.set(item.source, {
        fullName: item.source,
        skills: 0,
        installs: 0,
        officialSkills: 0,
        stars: item.stars,
        forks: item.forks,
        description: item.description,
        pushedAt: item.repoPushedAt,
        topSkill: null,
      });
    }
    const row = map.get(item.source);
    row.skills += 1;
    row.installs += item.installs || 0;
    if (item.isOfficial) row.officialSkills += 1;
    if (!row.topSkill || (item.installs || 0) > (row.topSkill.installs || 0)) {
      row.topSkill = { name: item.name, skillId: item.skillId, installs: item.installs };
    }
  }
  return [...map.values()].sort((a, b) => b.installs - a.installs);
}

/* ------------------------------------------------------------------ */
/* 목록                                                                 */
/* ------------------------------------------------------------------ */

async function handleList(req, res) {
  const started = Date.now();
  let board = null;
  let boardError = null;
  try {
    board = await leaderboard();
  } catch (err) {
    boardError = err;
  }

  const snap = snapshot();
  if (!board) {
    return send(
      res,
      502,
      {
        ok: false,
        section: 'skills',
        error: 'skills.sh 리더보드와 스냅샷을 모두 읽지 못했습니다.',
        detail: boardError ? boardError.message : null,
        generatedAt: isoKst(),
      },
      'no-store'
    );
  }

  const skillsInBoard = board.skills;
  const sourceOrder = [];
  const perSourceInstalls = new Map();
  for (const skill of skillsInBoard) {
    perSourceInstalls.set(skill.source, (perSourceInstalls.get(skill.source) || 0) + skill.installs);
  }
  for (const [source] of [...perSourceInstalls.entries()].sort((a, b) => b[1] - a[1])) sourceOrder.push(source);

  const githubSources = [...new Set(skillsInBoard.filter((s) => s.sourceType === 'github').map((s) => s.source))];
  const seedNames = catalog.SEED_REPOS.map((s) => s.fullName);
  const topicNames = Object.keys((snap && snap.topicRepos) || {});
  const allNames = [...new Set([...githubSources, ...seedNames, ...topicNames])];
  const repoMeta = await loadRepoMeta(allNames, sourceOrder);
  const githubCapturedAt = snap ? snap.capturedAt : null;

  const items = skillsInBoard.map((skill) =>
    buildSkillItem(skill, repoMeta.get(skill.source) || null)
  );

  // 리더보드에 없는 brief 지정 저장소·토픽 검색 결과를 저장소 단위 항목으로 더한다.
  const seen = new Set(githubSources.map((name) => name.toLowerCase()));
  for (const seed of catalog.SEED_REPOS) {
    if (seen.has(seed.fullName.toLowerCase())) continue;
    seen.add(seed.fullName.toLowerCase());
    const repo = repoMeta.get(seed.fullName) || (snap && snap.repos && snap.repos[seed.fullName]) || null;
    items.push(buildRepoItem(seed.fullName, repo, seed.kind, seed.category, 'seed'));
  }
  for (const fullName of topicNames) {
    if (seen.has(fullName.toLowerCase())) continue;
    seen.add(fullName.toLowerCase());
    const repo = repoMeta.get(fullName) || (snap.topicRepos && snap.topicRepos[fullName]) || null;
    if (!repo) continue;
    items.push(buildRepoItem(fullName, { ...repo, githubSource: 'snapshot', capturedAt: githubCapturedAt }, 'repo', null, 'topic'));
  }

  const repoRows = aggregateRepos(items.filter((item) => item.kind === 'skill'));
  const totalInstalls = skillsInBoard.reduce((sum, s) => sum + (s.installs || 0), 0);
  const official = items.filter((item) => item.isOfficial).length;
  const withStars = items.filter((item) => Number.isFinite(item.stars) && item.stars > 0);

  const notices = [];
  if (board.source === 'skills.sh-snapshot') {
    notices.push(
      `skills.sh 리더보드가 일시 응답하지 않아 ${board.capturedAt} (KST) 기준 스냅샷을 표시합니다.`
    );
  }
  if (board.stale && board.source !== 'skills.sh-snapshot') {
    notices.push('skills.sh 응답이 지연되어 직전에 받아 둔 리더보드를 표시합니다.');
  }
  if (items.some((item) => item.githubSource === 'none')) {
    notices.push('일부 저장소는 GitHub 실측값이 없어 스타·포크를 비워 두었습니다.');
  }

  return send(
    res,
    200,
    {
      ok: true,
      section: 'skills',
      source: board.source,
      generatedAt: isoKst(),
      capturedAt: board.capturedAt,
      skillsShCapturedAt: board.capturedAt,
      githubCapturedAt,
      items,
      repos: repoRows,
      categories: catalog.SKILL_CATEGORIES,
      agents: catalog.AGENTS,
      counts: {
        skills: items.filter((item) => item.kind === 'skill').length,
        repos: repoRows.length,
        collections: items.filter((item) => item.kind === 'collection').length,
        topicRepos: items.filter((item) => item.origin === 'topic').length,
        official,
        withStars: withStars.length,
        totalInstalls,
        measuredSheets: items.filter((item) => item.kind === 'skill' && item.installs > 0).length,
      },
      notice: notices.length ? notices.join(' ') : null,
      cached: board.cached,
      elapsedMs: Date.now() - started,
      rate: gh.getRateState(),
    },
    'public, s-maxage=600, stale-while-revalidate=1800'
  );
}

/* ------------------------------------------------------------------ */
/* 저장소 상세                                                          */
/* ------------------------------------------------------------------ */

function skillRowsForSource(source) {
  const rows = readLeaderboard().filter((skill) => skill.source.toLowerCase() === source.toLowerCase());
  return rows
    .sort((a, b) => b.installs - a.installs)
    .map((skill) => {
      const detail = skillDetailSnapshot(skill.source, skill.skillId);
      const cls = catalog.classifySkill({
        name: skill.name,
        description: (detail && detail.summary) || '',
        skillsShCategory: detail ? detail.category : null,
        isOfficial: skill.isOfficial,
        source: skill.source,
      });
      return {
        skillId: skill.skillId,
        name: skill.name,
        installs: skill.installs,
        weeklyInstalls: skill.weeklyInstalls,
        weeklyLatest: skill.weeklyLatest,
        weeklyChange: skill.weeklyChange,
        isOfficial: skill.isOfficial,
        category: cls.primary,
        categoryLabel: catalog.categoryLabel(cls.primary),
        summary: detail ? detail.summary : '',
        installCommand: catalog.installCommand(skill.source, skill.skillId),
        skillsShUrl: catalog.skillsShUrl(skill.source, skill.skillId),
      };
    });
}

async function handleRepoDetail(res, fullName) {
  const started = Date.now();
  const snap = snapshot();
  let repo = null;
  let source = 'snapshot';
  let error = null;
  try {
    const fresh = await gh.getRepo(fullName);
    repo = {
      fullName: fresh.fullName,
      stars: fresh.stars,
      forks: fresh.forks,
      openIssues: fresh.openIssues,
      description: fresh.description,
      topics: fresh.topics,
      license: fresh.license ? fresh.license.key || fresh.license.name : null,
      language: fresh.language,
      homepage: fresh.homepage,
      url: fresh.url,
      createdAt: fresh.createdAt,
      updatedAt: fresh.updatedAt,
      pushedAt: fresh.pushedAt,
      archived: fresh.archived,
      ownerAvatar: fresh.ownerAvatar,
      defaultBranch: fresh.defaultBranch,
    };
    source = 'live';
  } catch (err) {
    error = err;
    const fallback = (snap && snap.repos && snap.repos[fullName]) || snapshotRepo(fullName);
    const topic = snap && snap.topicRepos && snap.topicRepos[fullName];
    repo = fallback || topic || null;
    source = repo ? 'snapshot' : 'unavailable';
  }

  const skillsList = skillRowsForSource(fullName);
  const board = await leaderboard().catch(() => null);
  const skillFromBoard = board
    ? board.skills.filter((skill) => skill.source.toLowerCase() === fullName.toLowerCase())
    : [];
  if (!skillsList.length && skillFromBoard.length) {
    for (const skill of skillFromBoard) {
      skillsList.push({
        skillId: skill.skillId,
        name: skill.name,
        installs: skill.installs,
        weeklyInstalls: skill.weeklyInstalls,
        weeklyLatest: skill.weeklyLatest,
        weeklyChange: skill.weeklyChange,
        isOfficial: skill.isOfficial,
        category: 'other',
        categoryLabel: catalog.categoryLabel('other'),
        summary: '',
        installCommand: catalog.installCommand(skill.source, skill.skillId),
        skillsShUrl: catalog.skillsShUrl(skill.source, skill.skillId),
      });
    }
  }

  const totalInstalls = skillsList.reduce((sum, row) => sum + (row.installs || 0), 0);
  const cls = catalog.classifySkill({
    name: fullName,
    description: repo ? repo.description : '',
    topics: (repo && repo.topics) || [],
    source: fullName,
  });

  return send(
    res,
    200,
    {
      ok: true,
      section: 'skills',
      kind: 'repo',
      repo: repo || { fullName, url: `https://github.com/${fullName}` },
      repoSource: source,
      error: error ? error.message : null,
      skills: skillsList,
      totals: {
        skills: skillsList.length,
        installs: totalInstalls,
        officialSkills: skillsList.filter((row) => row.isOfficial).length,
      },
      category: cls.primary,
      categoryLabel: catalog.categoryLabel(cls.primary),
      installCommand: `npx skills add https://github.com/${fullName}`,
      cloneCommand: `git clone https://github.com/${fullName}.git`,
      skillsShUrl: catalog.skillsShUrl(fullName, null),
      agents: catalog.AGENTS,
      capturedAt: source === 'live' ? isoKst() : (snap && snap.capturedAt) || null,
      installsCapturedAt: (board && board.capturedAt) || null,
      generatedAt: isoKst(),
      elapsedMs: Date.now() - started,
      rate: gh.getRateState(),
    },
    'public, s-maxage=900, stale-while-revalidate=1800'
  );
}

/* ------------------------------------------------------------------ */
/* 스킬 상세                                                            */
/* ------------------------------------------------------------------ */

async function handleSkillDetail(res, source, skillId) {
  const started = Date.now();
  const snap = snapshot();
  const board = await leaderboard().catch(() => null);
  const row = board
    ? board.skills.find(
        (skill) =>
          skill.source.toLowerCase() === source.toLowerCase() && skill.skillId.toLowerCase() === skillId.toLowerCase()
      )
    : null;

  let page = null;
  let pageError = null;
  let noPage = false;
  if (source.includes('/')) {
    try {
      const entry = await skills.getSkillDetail(source, skillId);
      page = entry.value;
    } catch (err) {
      pageError = err.message;
    }
  } else {
    noPage = true;
  }
  const cachedDetail = skillDetailSnapshot(source, skillId);

  const repo = snapshotRepo(source) || (snap && snap.topicRepos && snap.topicRepos[source]) || null;
  const summary = (page && page.summary) || (cachedDetail && cachedDetail.summary) || '';
  const cls = catalog.classifySkill({
    name: (page && page.name) || (row && row.name) || skillId,
    description: summary || (repo && repo.description) || '',
    topics: (repo && repo.topics) || [],
    skillsShCategory: (page && page.category) || (cachedDetail && cachedDetail.category) || null,
    isOfficial: row ? row.isOfficial : false,
    source,
  });

  return send(
    res,
    200,
    {
      ok: true,
      section: 'skills',
      kind: 'skill',
      skill: {
        source,
        skillId,
        name: (row && row.name) || skillId,
        installs: row ? row.installs : null,
        weeklyInstalls: row ? row.weeklyInstalls : [],
        weeklyLatest: row ? row.weeklyLatest : null,
        weeklyChange: row ? row.weeklyChange : null,
        isOfficial: row ? row.isOfficial : false,
        summary,
        readme: page ? page.readme : '',
        category: cls.primary,
        categoryLabel: catalog.categoryLabel(cls.primary),
        categoryText: (page && page.category) || (cachedDetail && cachedDetail.category) || null,
        firstSeen: (page && page.firstSeen) || (cachedDetail && cachedDetail.firstSeen) || null,
        audits: (page && page.audits && page.audits.length ? page.audits : cachedDetail ? cachedDetail.audits : []) || [],
        installCommand: catalog.installCommand(source, skillId),
        skillsShUrl: catalog.skillsShUrl(source, skillId),
      },
      repo: repo
        ? {
            fullName: source,
            stars: repo.stars,
            forks: repo.forks,
            description: repo.description,
            url: repo.url || `https://github.com/${source}`,
            pushedAt: repo.pushedAt,
            topics: repo.topics || [],
            license: repo.license || null,
          }
        : null,
      cloneCommand: source.includes('/') ? `git clone https://github.com/${source}.git` : null,
      agents: catalog.AGENTS,
      pageError,
      noPage,
      notice: noPage
        ? 'well-known 소스는 skills.sh 에 개별 스킬 페이지가 없어 리더보드 설치 집계만 표시합니다.'
        : pageError
          ? `skills.sh 스킬 페이지를 읽지 못해 ${cachedDetail ? '스냅샷' : '리더보드'} 정보로 표시합니다 (${pageError}).`
          : null,
      installsCapturedAt: board ? board.capturedAt : null,
      githubCapturedAt: snap ? snap.capturedAt : null,
      generatedAt: isoKst(),
      elapsedMs: Date.now() - started,
      rate: gh.getRateState(),
    },
    'public, s-maxage=1800, stale-while-revalidate=3600'
  );
}

/* ------------------------------------------------------------------ */
/* 라우터                                                               */
/* ------------------------------------------------------------------ */

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, { ok: false, error: 'GET 만 지원합니다.' }, 'no-store');
  }
  const url = new URL(req.url, 'http://local');

  const skillParam = url.searchParams.get('skill');
  if (skillParam) {
    const parts = String(skillParam).split('/');
    if (parts.length < 3) {
      return send(res, 400, { ok: false, error: 'skill=owner/repo/skill 형식이어야 합니다.' }, 'no-store');
    }
    const skillId = parts.pop();
    const source = parts.join('/');
    if (!NAME_PATTERN.test(source) && !source.includes('.')) {
      return send(res, 400, { ok: false, error: `잘못된 저장소: ${source}` }, 'no-store');
    }
    return handleSkillDetail(res, source, skillId);
  }

  const sourceParam = url.searchParams.get('source');
  if (sourceParam) {
    if (!NAME_PATTERN.test(sourceParam)) {
      return send(res, 400, { ok: false, error: `잘못된 저장소: ${sourceParam}` }, 'no-store');
    }
    return handleRepoDetail(res, sourceParam);
  }

  const view = url.searchParams.get('view');
  if (view && view !== 'list') {
    return send(res, 400, { ok: false, error: `알 수 없는 view: ${view}` }, 'no-store');
  }

  return handleList(req, res);
};
