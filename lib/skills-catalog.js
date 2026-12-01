'use strict';

/**
 * 인기 Skills 카탈로그 구성 규칙.
 *
 * · skills.sh 리더보드(실제 설치 수) + GitHub 저장소 실측(스타·포크·설명·활동)
 *   + awesome 큐레이션 저장소(GitHub 실측만)를 하나의 항목 목록으로 합친다.
 * · 분류는 skills.sh 가 준 분류가 있으면 그것을 우선하고, 없으면 이름·설명·토픽 규칙으로 나눈다.
 * · 설치 명령은 skills.sh 가 공개한 표기(`npx skills add <저장소 URL> --skill <스킬>`)를 그대로 쓴다.
 */

const SKILL_CATEGORIES = [
  { key: 'all', label: '전체', emoji: '🧩' },
  { key: 'official', label: '공식·큐레이션', emoji: '🏅' },
  { key: 'dev', label: '개발·코딩', emoji: '🛠️' },
  { key: 'browser', label: '브라우저·자동화', emoji: '🌐' },
  { key: 'design', label: '디자인·프론트', emoji: '🎨' },
  { key: 'docs', label: '문서·오피스', emoji: '📄' },
  { key: 'agent', label: '에이전트·워크플로우', emoji: '🤖' },
  { key: 'data', label: '데이터·DB', emoji: '📊' },
  { key: 'other', label: '기타·실험', emoji: '🧪' },
];

const CATEGORY_BY_KEY = new Map(SKILL_CATEGORIES.map((c) => [c.key, c]));

/** skills CLI 가 설치 대상을 고를 수 있는 에이전트 목록 (skills.sh 문서·CLI 안내 기준) */
const AGENTS = [
  'Claude Code',
  'Cursor',
  'Codex',
  'GitHub Copilot',
  'Windsurf',
  'Gemini',
  'Cline',
  'AMP',
  'Antigravity',
  'OpenClaw',
];

/**
 * brief 에서 지정한 큐레이션 저장소(리더보드에 없어도 항상 노출).
 * 설치 명령이 없는 모음(awesome list)이므로 GitHub 실측만 표시한다.
 */
const SEED_REPOS = [
  { fullName: 'ComposioHQ/awesome-claude-skills', kind: 'collection', category: 'official' },
  { fullName: 'VoltAgent/awesome-agent-skills', kind: 'collection', category: 'official' },
  { fullName: 'travisvn/awesome-claude-skills', kind: 'collection', category: 'official' },
  { fullName: 'anthropics/skills', kind: 'skills', category: 'official' },
  { fullName: 'vercel-labs/agent-skills', kind: 'skills', category: 'official' },
  { fullName: 'vercel-labs/agent-browser', kind: 'skills', category: 'browser' },
  { fullName: 'obra/superpowers', kind: 'skills', category: 'agent' },
  { fullName: 'mattpocock/skills', kind: 'skills', category: 'dev' },
  { fullName: 'heygen-com/hyperframes', kind: 'skills', category: 'design' },
];

/** GitHub 토픽 검색으로 보강할 주제 */
const TOPICS = ['agent-skills', 'claude-skills', 'agent-skill'];

/* ------------------------------------------------------------------ */
/* 분류                                                                */
/* ------------------------------------------------------------------ */

const RULES = [
  {
    key: 'browser',
    words: [
      'browser', 'playwright', 'puppeteer', 'selenium', 'scraping', 'scrape', 'crawl', 'crawler',
      'web automation', 'web-automation', 'screenshot', 'chrome', 'headless', 'web scraping',
      'browser-use', 'browseract', 'anti-detect',
    ],
  },
  {
    key: 'design',
    words: [
      'design', 'ui', 'ux', 'frontend', 'front-end', 'css', 'tailwind', 'react', 'next.js', 'nextjs',
      'animation', 'animate', 'motion', 'gsap', 'figma', 'theme', 'layout', 'typography', 'color',
      'shadcn', 'component', 'visual', 'remotion', 'video', 'image generation', 'svg', 'landing',
      'style', 'styling', 'web design', 'interface', 'taste',
    ],
  },
  {
    key: 'docs',
    words: [
      'doc', 'docs', 'documentation', 'readme', 'pdf', 'excel', 'sheet', 'spreadsheet', 'slides',
      'powerpoint', 'word', 'notion', 'obsidian', 'markdown', 'office', 'email', 'calendar',
      'feishu', 'lark', 'workspace', 'writing', 'notes', 'memo', 'report', 'translate',
    ],
  },
  {
    key: 'data',
    words: [
      'database', 'sql', 'postgres', 'postgresql', 'supabase', 'prisma', 'firebase', 'data',
      'analytics', 'bigquery', 'warehouse', 'etl', 'pipeline', 'vector', 'search index', 'redis',
      'convex', 'neon', 'd1', 'duckdb', 'excel data',
    ],
  },
  {
    key: 'agent',
    words: [
      'subagent', 'subagents', 'multi-agent', 'agent workflow', 'agentic', 'orchestration', 'orchestrator',
      'memory', 'planning', 'mcp', 'autonomous', 'brainstorm', 'ideation', 'handoff', 'superpowers',
      'prd', 'spec-driven', 'workflow', 'research', 'deep research', 'task loop', 'background agent',
      'context engineering', 'prompt engineering',
    ],
  },
  {
    key: 'dev',
    words: [
      'code', 'coding', 'developer', 'typescript', 'javascript', 'python', 'rust', 'go', 'git',
      'github', 'pull request', 'review', 'test', 'testing', 'tdd', 'debug', 'refactor', 'lint',
      'build', 'ci', 'devops', 'deploy', 'docker', 'api', 'backend', 'cli', 'terminal', 'shell',
      'security', 'audit', 'performance', 'refactoring', 'monorepo', 'nx', 'typesafe', 'sdk',
    ],
  },
];

/** skills.sh 가 분류를 알려줄 때의 매핑 */
const SKILLS_SH_CATEGORY_MAP = {
  'agent workflows': 'agent',
  'design & ui': 'design',
  react: 'design',
  'next.js': 'design',
  mobile: 'design',
  databases: 'data',
  testing: 'dev',
  marketing: 'agent',
  'dev tools': 'dev',
  'developer tools': 'dev',
  documentation: 'docs',
  security: 'dev',
};

const OFFICIAL_OWNERS = new Set([
  'anthropics', 'vercel', 'vercel-labs', 'microsoft', 'google', 'googleworkspace', 'googlechrome',
  'firebase', 'cloudflare', 'supabase', 'prisma', 'stripe', 'expo', 'remotion-dev', 'greensock',
  'convex', 'neondatabase', 'mastra-ai', 'sentry', 'shadcn', 'shadcn-ui', 'nrwl', 'better-auth',
  'solana-foundation', 'openai', 'larksuite', 'github', 'notion', 'figma', 'playwright',
]);

function tokenize(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[-_/]/g, ' ')
      .split(/[^a-z0-9+#.]+/)
      .filter(Boolean)
  );
}

/**
 * @param {{name?:string, description?:string, topics?:string[], skillsShCategory?:string|null, isOfficial?:boolean, source?:string}} input
 * @returns {{primary:string, categories:string[], source:'skills.sh'|'rule'}}
 */
function classifySkill(input) {
  const categories = [];
  const mapped = input.skillsShCategory
    ? SKILLS_SH_CATEGORY_MAP[String(input.skillsShCategory).toLowerCase()]
    : null;
  if (mapped) categories.push(mapped);

  const topics = new Set((input.topics || []).map((t) => String(t).toLowerCase()));
  const nameText = String(input.name || '').toLowerCase().replace(/[-_/]/g, ' ');
  const descText = String(input.description || '').toLowerCase();
  const nameTokens = tokenize(nameText);
  const descTokens = tokenize(descText);
  const topicText = [...topics].join(' ');

  const scored = [];
  for (const rule of RULES) {
    let score = 0;
    for (const word of rule.words) {
      if (word.includes(' ') || word.includes('-')) {
        if (nameText.includes(word)) score += 3;
        else if (descText.includes(word)) score += 1;
        if (topicText.includes(word)) score += 2;
      } else {
        if (nameTokens.has(word)) score += 3;
        else if (descTokens.has(word)) score += 1;
        if (topics.has(word)) score += 2;
      }
    }
    if (score > 0) scored.push({ key: rule.key, score });
  }
  scored.sort((a, b) => b.score - a.score);

  for (const row of scored) {
    if (!categories.includes(row.key) && categories.length < 3) categories.push(row.key);
  }

  const official =
    Boolean(input.isOfficial) || (input.source ? OFFICIAL_OWNERS.has(String(input.source).split('/')[0]) : false);
  if (official && !categories.includes('official')) categories.unshift('official');

  if (!categories.length) categories.push('other');
  const primary = mapped || (categories.find((key) => key !== 'official') || categories[0]);
  return { primary, categories: categories.slice(0, 4), source: mapped ? 'skills.sh' : 'rule' };
}

function categoryLabel(key) {
  const found = CATEGORY_BY_KEY.get(key);
  return found ? found.label : '기타·실험';
}

/** skills.sh 가 보여주는 설치 명령 표기 그대로 */
function installCommand(source, skillId) {
  if (!source) return null;
  if (source.includes('/')) {
    return `npx skills add https://github.com/${source}${skillId ? ` --skill ${skillId}` : ''}`;
  }
  return `npx skills add ${source}${skillId ? ` --skill ${skillId}` : ''}`;
}

function skillsShUrl(source, skillId) {
  if (!source) return null;
  const base = `https://www.skills.sh/${source.split('/').map(encodeURIComponent).join('/')}`;
  return skillId ? `${base}/${encodeURIComponent(skillId)}` : base;
}

module.exports = {
  SKILL_CATEGORIES,
  AGENTS,
  SEED_REPOS,
  TOPICS,
  OFFICIAL_OWNERS,
  classifySkill,
  categoryLabel,
  installCommand,
  skillsShUrl,
};
