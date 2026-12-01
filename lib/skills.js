'use strict';

/**
 * skills.sh (오픈 에이전트 스킬 생태계 리더보드) 리더·파서.
 *
 * skills.sh 의 공개 API(/api/v1)는 Vercel OIDC 토큰이 있어야 응답하므로(익명 401),
 * 서버리스 환경에서 그대로 쓸 수 없다. 대신 공개 페이지(robots.txt Allow: /)에
 * 서버가 실어 보내는 리더보드 페이로드를 읽어 실제 설치 수치를 얻는다.
 *
 *  · 홈(https://www.skills.sh/) : 상위 600개 스킬 · 실제 누적 설치 수 · 최근 8주 주간 설치 수
 *  · 스킬 상세 페이지            : 설치 명령 · 요약 · 분류 · 보안 감사 · 첫 등장일
 *
 * 수치는 skills CLI 익명 텔레메트리의 집계값이며, 우리가 만들어 내지 않는다.
 */

const cache = require('./cache');

const SKILLS_SH = 'https://www.skills.sh';

const TTL = {
  leaderboard: 20 * 60 * 1000,
  skillPage: 30 * 60 * 1000,
};

/* ------------------------------------------------------------------ */
/* HTML → Next.js RSC 페이로드                                          */
/* ------------------------------------------------------------------ */

/**
 * 서버 컴포넌트가 self.__next_f.push([1,"…"]) 로 흘려보낸 문자열을 순서대로 이어 붙인다.
 * @returns {string} 이어 붙인 페이로드 (없으면 '')
 */
function extractRscPayload(html) {
  const chunks = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let match = re.exec(html);
  while (match) {
    try {
      chunks.push(JSON.parse(match[1]));
    } catch (err) {
      /* 깨진 조각은 버리고 계속 읽는다 */
    }
    match = re.exec(html);
  }
  return chunks.join('');
}

/** 문자열 안의 대괄호를 무시하면서 균형 잡힌 첫 배열을 잘라낸다. */
function sliceJsonArray(text, startIndex) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return text.slice(startIndex, i + 1);
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 네트워크                                                            */
/* ------------------------------------------------------------------ */

async function fetchText(url, timeout = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'github-radar/1.0 (+skills leaderboard reader)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`skills.sh 응답 ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* 리더보드                                                            */
/* ------------------------------------------------------------------ */

function normalizeLeaderboard(raw) {
  return raw
    .filter((row) => row && typeof row.source === 'string' && typeof row.skillId === 'string')
    .map((row) => {
      const weekly = Array.isArray(row.weeklyInstalls)
        ? row.weeklyInstalls.map((n) => Number(n) || 0)
        : [];
      const installs = Number(row.installs) || 0;
      const lastWeek = weekly.length ? weekly[weekly.length - 1] : null;
      const prevWeek = weekly.length > 1 ? weekly[weekly.length - 2] : null;
      return {
        id: `${row.source}/${row.skillId}`,
        source: row.source,
        skillId: row.skillId,
        name: row.name || row.skillId,
        installs,
        weeklyInstalls: weekly,
        weeklyLatest: lastWeek,
        weeklyChange: lastWeek !== null && prevWeek !== null ? lastWeek - prevWeek : null,
        isOfficial: Boolean(row.isOfficial),
        sourceType: row.source.includes('/') ? 'github' : 'well-known',
      };
    })
    .sort((a, b) => b.installs - a.installs);
}

async function fetchLeaderboard() {
  const html = await fetchText(`${SKILLS_SH}/`, 15000);
  const payload = extractRscPayload(html);
  const marker = payload.indexOf('"initialSkills":');
  if (marker < 0) {
    throw new Error('skills.sh 리더보드 페이로드를 찾지 못했습니다 (페이지 구조 변경 가능성)');
  }
  const start = payload.indexOf('[', marker);
  const slice = sliceJsonArray(payload, start);
  if (!slice) throw new Error('skills.sh 리더보드 배열을 해석하지 못했습니다');
  const rows = JSON.parse(slice);
  const skills = normalizeLeaderboard(rows);
  if (!skills.length) throw new Error('skills.sh 리더보드가 비어 있습니다');
  return { skills, capturedAt: new Date().toISOString() };
}

async function getLeaderboard() {
  return cache.memo('skills:leaderboard', TTL.leaderboard, fetchLeaderboard);
}

/* ------------------------------------------------------------------ */
/* 스킬 상세 페이지                                                     */
/* ------------------------------------------------------------------ */

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|li|div|h[1-6]|br|section)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x3C;/g, '<')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAudits(text) {
  const section = text.match(/Security Audits ([\s\S]{0,240}?) Browse/);
  const auditors = ['Gen Agent Trust Hub', 'Socket', 'Snyk', 'Aikido'];
  const out = [];
  if (!section) return out;
  const lower = section[1];
  for (const auditor of auditors) {
    const re = new RegExp(`${auditor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(Pass|Warn|Fail|Pending)`);
    const hit = lower.match(re);
    if (hit) out.push({ auditor, status: hit[1] });
  }
  return out;
}

const SKILLS_SH_CATEGORY_TEXT = [
  'Agent workflows',
  'Design & UI',
  'React',
  'Next.js',
  'Mobile',
  'Databases',
  'Testing',
  'Marketing',
  'Documentation',
  'Dev tools',
  'Security',
];

function parseCategory(text) {
  for (const label of SKILLS_SH_CATEGORY_TEXT) {
    if (text.includes(`More in ${label} `) || text.includes(`${label} Installation`)) return label;
  }
  const fallback = text.match(/More in ([A-Za-z&]+(?: [A-Za-z&]+)?)\s+/);
  return fallback ? fallback[1].trim() : null;
}

function parseSkillPage(html) {
  const text = htmlToText(html);
  const commandMatch = text.match(/npx skills add (\S+?)(?:\s+--skill\s+(\S+))?(?=\s|$)/);
  const installsMatch = text.match(/Installs ([\d.,]+[KMB]?)/);
  const starsMatch = text.match(/GitHub Stars ([\d.,]+[KMB]?)/);
  const firstSeenMatch = text.match(/First Seen ([A-Z][a-z]{2} \d{1,2}, \d{4})/);
  const category = parseCategory(text);

  const summaryStart = text.indexOf(' Summary ');
  const skillStart = text.indexOf(' SKILL.md ');
  let summary = '';
  if (summaryStart >= 0) {
    const end = skillStart > summaryStart ? skillStart : summaryStart + 800;
    summary = text.slice(summaryStart + 9, end).trim();
  }

  let readme = '';
  if (skillStart >= 0) {
    const rest = text.slice(skillStart + 10);
    const endMarkers = ['Show more', 'Related skills', 'Browse All skills'];
    let end = rest.length;
    for (const marker of endMarkers) {
      const at = rest.indexOf(marker);
      if (at >= 0 && at < end) end = at;
    }
    readme = rest.slice(0, Math.min(end, 4000)).trim();
  }

  return {
    installCommand: commandMatch ? `npx skills add ${commandMatch[1]}${commandMatch[2] ? ` --skill ${commandMatch[2]}` : ''}` : null,
    installsLabel: installsMatch ? installsMatch[1] : null,
    starsLabel: starsMatch ? starsMatch[1] : null,
    firstSeen: firstSeenMatch ? firstSeenMatch[1] : null,
    category,
    summary: summary ? summary.slice(0, 900) : '',
    readme: readme || '',
    audits: parseAudits(text),
    capturedAt: new Date().toISOString(),
  };
}

async function fetchSkillDetail(source, skillId) {
  if (!source.includes('/')) {
    const err = new Error('well-known 소스는 skills.sh 개별 스킬 페이지가 없습니다');
    err.code = 'NO_PAGE';
    throw err;
  }
  const url = `${SKILLS_SH}/${source.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(skillId)}`;
  const html = await fetchText(url, 12000);
  const parsed = parseSkillPage(html);
  return { source, skillId, url, ...parsed };
}

async function getSkillDetail(source, skillId) {
  const key = `skills:page:${source}/${skillId}`.toLowerCase();
  return cache.memo(key, TTL.skillPage, () => fetchSkillDetail(source, skillId));
}

module.exports = {
  SKILLS_SH,
  TTL,
  extractRscPayload,
  sliceJsonArray,
  fetchText,
  htmlToText,
  normalizeLeaderboard,
  fetchLeaderboard,
  getLeaderboard,
  parseSkillPage,
  fetchSkillDetail,
  getSkillDetail,
};
