/* =========================================================
   GitHub Radar — 앱 로직 (vanilla ES module, 외부 패키지 0)
   ========================================================= */

const API = {
  repos: '/api/repos',
  downloads: '/api/repos?section=downloads',
  detail: (fullName) => `/api/detail?repo=${encodeURIComponent(fullName)}`,
  skills: '/api/skills',
  skillRepo: (source) => `/api/skills?source=${encodeURIComponent(source)}`,
  skillOne: (source, skillId) => `/api/skills?skill=${encodeURIComponent(`${source}/${skillId}`)}`,
};

const STORAGE = {
  theme: 'github-radar:theme:v1',
  bookmarks: 'github-radar:bookmarks:v1',
};

const VIEW_META = {
  trending: {
    title: '지금 급상승',
    sub: '최근 180일 내 생성 또는 7일 내 활동 · 누적 스타를 일평균으로 환산한 추정 순위',
    sort: 'trending',
  },
  stars: { title: '역대 스타 TOP', sub: '누적 스타 기준 상위 저장소', sort: 'stars' },
  downloads: { title: '릴리즈 다운로드', sub: '최신 릴리즈 에셋 · npm · PyPI 실측 다운로드', sort: 'downloads' },
  skills: {
    title: '인기 Skills',
    sub: 'skills.sh 실측 설치 수 · GitHub 실측 스타 (설치 수는 skills CLI 익명 텔레메트리 집계)',
    sort: 'installs',
  },
  bookmarks: { title: '내 북마크', sub: '이 브라우저에 저장한 저장소', sort: 'stars' },
};

const SORT_OPTIONS = {
  repos: [
    { value: 'trending', label: '급상승순' },
    { value: 'stars', label: '스타순' },
    { value: 'downloads', label: '다운로드순' },
    { value: 'forks', label: '포크순' },
    { value: 'updated', label: '최신 업데이트순' },
  ],
  skills: [
    { value: 'installs', label: '설치순' },
    { value: 'installsWeekly', label: '주간 설치순' },
    { value: 'stars', label: '스타순' },
    { value: 'updated', label: '최근 업데이트순' },
  ],
};

const SKILL_CATEGORY_FALLBACK = [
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

const LANG_COLORS = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572a5',
  Rust: '#dea584',
  Go: '#00add8',
  'C++': '#f34b7d',
  C: '#9c9c9c',
  'C#': '#178600',
  Java: '#b07219',
  'Jupyter Notebook': '#da5b0b',
  Shell: '#89e051',
  Swift: '#f05138',
  Kotlin: '#a97bff',
  PHP: '#4f5d95',
  Ruby: '#701516',
  Zig: '#ec915c',
  Dart: '#00b4ab',
  Lua: '#5b7bd5',
  HTML: '#e34c26',
  CSS: '#563d7c',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  Haskell: '#5e5086',
  Elixir: '#6e4a7e',
  Scala: '#c22d40',
  R: '#198ce7',
  GDScript: '#355570',
  MDX: '#fcb32c',
  Assembly: '#6e4c13',
  Objective_C: '#438eff',
  'Objective-C': '#438eff',
  Clojure: '#db5855',
  Julia: '#a270ba',
  Nix: '#7e7eff',
  TeX: '#3d6117',
  Vim_Script: '#199f4b',
  'Vim Script': '#199f4b',
  Makefile: '#427819',
  Dockerfile: '#384d54',
  PowerShell: '#012456',
  Solidity: '#aa6746',
};

const state = {
  view: 'trending',
  category: 'all',
  language: 'all',
  downloadSource: 'all',
  sort: VIEW_META.trending.sort,
  query: '',
  pool: [],
  queries: [],
  board: [],
  boardIndex: new Map(),
  boardCounts: null,
  totals: null,
  source: 'github-live',
  capturedAt: null,
  notice: null,
  bookmarks: [],
  boardError: null,
  boardReady: false,
  poolError: null,
  openRepo: null,
  detailCache: new Map(),
  skillItems: [],
  skillRepos: [],
  skillCategories: SKILL_CATEGORY_FALLBACK,
  skillAgents: [],
  skillCounts: null,
  skillSource: null,
  skillCapturedAt: null,
  skillGithubCapturedAt: null,
  skillNotice: null,
  skillReady: false,
  skillError: null,
  openSkill: null,
  skillCache: new Map(),
  skillPseudo: [],
};

const el = (id) => document.getElementById(id);

const fmtCompact = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1e8) return `${(num / 1e8).toFixed(num >= 1e9 ? 1 : 2)}억`;
  if (num >= 1e4) return `${(num / 1e4).toFixed(1)}만`;
  return num.toLocaleString('ko-KR');
};

const fmtPerDay = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1e4) return `${(num / 1e4).toFixed(1)}만`;
  if (num >= 100) return Math.round(num).toLocaleString('ko-KR');
  return num.toFixed(1);
};

const fmtBytes = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = num;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)}${units[i]}`;
};

function fmtStamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace(/\.$/, '');
}

function fmtShortStamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const day = (value) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(value);
  const time = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  if (day(d) === day(new Date())) return time;
  const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' }).format(d);
  return `${date} ${time}`;
}

function fmtRelative(iso) {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const diff = Date.now() - then;
  const min = Math.round(diff / 60000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${days}일 전`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}개월 전`;
  return `${Math.round(months / 12)}년 전`;
}

const esc = (value) =>
  String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const langColor = (lang) => LANG_COLORS[lang] || '#7d8a9d';

/* ---------------- 저장소 ---------------- */

function readBookmarks() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE.bookmarks) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => item && item.fullName).map((item) => ({
      fullName: item.fullName,
      savedAt: item.savedAt || null,
      repo: item.repo || null,
    }));
  } catch (err) {
    return [];
  }
}

function writeBookmarks() {
  try {
    localStorage.setItem(STORAGE.bookmarks, JSON.stringify(state.bookmarks));
  } catch (err) {
    /* 저장소가 막혀 있어도 화면은 동작한다 */
  }
}

const isBookmarked = (fullName) =>
  state.bookmarks.some((b) => b.fullName.toLowerCase() === String(fullName).toLowerCase());

function toggleBookmark(fullName) {
  const key = String(fullName).toLowerCase();
  const index = state.bookmarks.findIndex((b) => b.fullName.toLowerCase() === key);
  if (index >= 0) {
    state.bookmarks.splice(index, 1);
    showToast(`${fullName} 북마크에서 뺐습니다`);
  } else {
    const repo = findRepo(fullName);
    state.bookmarks.unshift({
      fullName,
      savedAt: new Date().toISOString(),
      repo: repo ? slimRepo(repo) : { fullName, name: String(fullName).split('/')[1] || fullName, owner: String(fullName).split('/')[0] },
    });
    showToast(`${fullName} 북마크에 저장했습니다`);
  }
  writeBookmarks();
  el('bookmarkCount').textContent = String(state.bookmarks.length);
  renderList();
  renderSidebar();
  if (state.openRepo && state.openRepo.fullName.toLowerCase() === key) {
    const btn = document.querySelector('#drawerBody [data-drawer-bookmark]');
    if (btn) {
      const saved = isBookmarked(fullName);
      btn.classList.toggle('is-saved', saved);
      btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
      btn.innerHTML = `${starIcon(saved)}<span>${saved ? '북마크됨' : '북마크'}</span>`;
    }
  }
}

function slimRepo(repo) {
  return {
    fullName: repo.fullName,
    owner: repo.owner,
    name: repo.name,
    url: repo.url,
    description: repo.description || '',
    stars: repo.stars || 0,
    forks: repo.forks || 0,
    language: repo.language || null,
    topics: repo.topics || [],
    license: repo.license || null,
    updatedAt: repo.updatedAt || null,
    pushedAt: repo.pushedAt || null,
    createdAt: repo.createdAt || null,
    archived: Boolean(repo.archived),
    category: repo.category || 'other',
    categoryLabel: repo.categoryLabel || '기타',
    categories: repo.categories || [],
    trendingScore: repo.trendingScore || 0,
    starsPerDay: repo.starsPerDay || 0,
    isNew: Boolean(repo.isNew),
  };
}

function findRepo(fullName) {
  const key = String(fullName).toLowerCase();
  return (
    state.pool.find((r) => r.fullName.toLowerCase() === key) ||
    (state.boardIndex.get(key) || null) ||
    null
  );
}

function repoFromBoardItem(item) {
  if (item.repo) return item.repo;
  const [owner, name] = String(item.fullName).split('/');
  return {
    fullName: item.fullName,
    owner,
    name,
    url: `https://github.com/${item.fullName}`,
    description: '',
    stars: null,
    forks: null,
    language: null,
    topics: [],
    license: null,
    createdAt: null,
    updatedAt: null,
    pushedAt: null,
    category: 'other',
    categoryLabel: '기타',
    categories: [],
    trendingScore: 0,
    starsPerDay: 0,
  };
}

/* ---------------- 데이터 ---------------- */

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  let data = null;
  try {
    data = await res.json();
  } catch (err) {
    data = null;
  }
  if (!res.ok || !data) {
    const error = new Error((data && (data.error || data.detail)) || `HTTP ${res.status}`);
    error.status = res.status;
    error.payload = data;
    throw error;
  }
  return data;
}

function applyPool(data) {
  state.pool = Array.isArray(data.repos) ? data.repos : [];
  state.queries = data.queries || [];
  state.totals = data.totals || null;
  state.source = data.source || 'github-live';
  state.capturedAt = data.capturedAt || data.generatedAt || null;
  state.notice = data.notice || null;
}

function applyBoard(data) {
  state.boardReady = true;
  state.board = Array.isArray(data.items) ? data.items : [];
  state.boardCounts = data.counts || null;
  state.boardIndex = new Map();
  for (const item of state.board) {
    state.boardIndex.set(item.fullName.toLowerCase(), repoFromBoardItem(item));
  }
  if (data.notice && !state.notice) state.notice = data.notice;
  if (data.source === 'github-snapshot' && state.source !== 'github-snapshot') {
    state.source = 'github-snapshot';
    state.capturedAt = data.capturedAt || state.capturedAt;
  }
}

function applySkills(data) {
  state.skillReady = true;
  state.skillItems = Array.isArray(data.items) ? data.items : [];
  state.skillRepos = Array.isArray(data.repos) ? data.repos : [];
  state.skillCategories = Array.isArray(data.categories) && data.categories.length ? data.categories : SKILL_CATEGORY_FALLBACK;
  state.skillAgents = Array.isArray(data.agents) ? data.agents : [];
  state.skillCounts = data.counts || null;
  state.skillSource = data.source || null;
  state.skillCapturedAt = data.skillsShCapturedAt || data.capturedAt || null;
  state.skillGithubCapturedAt = data.githubCapturedAt || null;
  state.skillNotice = data.notice || null;
}

async function loadAll() {
  el('loadingState').hidden = false;
  el('errorState').hidden = true;
  el('emptyState').hidden = true;
  const refresh = el('refreshBtn');
  refresh.classList.add('is-spinning');

  // 풀·다운로드 보드·Skills 카탈로그를 동시에 요청하되, 먼저 오는 풀로 목록을 먼저 그린다.
  const poolTask = getJson(API.repos);
  const boardTask = getJson(API.downloads);
  const skillsTask = getJson(API.skills);
  boardTask.catch(() => {});
  skillsTask.catch(() => {});

  state.poolError = null;
  state.boardError = null;
  state.skillError = null;

  try {
    applyPool(await poolTask);
  } catch (err) {
    state.poolError = err;
  }

  if (state.pool.length) {
    el('loadingState').hidden = true;
    renderAll();
    window.__githubRadarReady = true;
  }

  try {
    applyBoard(await boardTask);
  } catch (err) {
    state.boardError = err;
    state.boardReady = true;
  }

  try {
    applySkills(await skillsTask);
  } catch (err) {
    state.skillError = err;
    state.skillReady = true;
  }

  refresh.classList.remove('is-spinning');

  if (!state.pool.length) {
    el('loadingState').hidden = true;
    el('errorState').hidden = false;
    el('errorText').textContent = `${(state.poolError && state.poolError.message) || '알 수 없는 오류'} · 새로고침을 눌러 다시 시도해 주세요.`;
    el('repoList').innerHTML = '';
    window.__githubRadarReady = true;
    return;
  }

  renderAll();
  window.__githubRadarReady = true;
}

/* ---------------- 필터/정렬 ---------------- */

function baseList() {
  if (state.view === 'skills') {
    return state.skillItems;
  }
  if (state.view === 'bookmarks') {
    return state.bookmarks.map((record) => ({
      ...(record.repo || { fullName: record.fullName, name: record.fullName, owner: '' }),
      fullName: record.fullName,
      savedAt: record.savedAt,
    }));
  }
  if (state.view === 'downloads') {
    return state.board
      .filter((item) => state.downloadSource === 'all' || item.source === state.downloadSource)
      .map((item) => ({ ...repoFromBoardItem(item), downloads: downloadOf(item.fullName) }));
  }
  if (state.view === 'stars') {
    return state.pool.map((repo) => ({ ...repo, downloads: downloadOf(repo.fullName) }));
  }
  // trending
  const withDownloads = state.pool.map((repo) => ({ ...repo, downloads: downloadOf(repo.fullName) }));
  const hot = withDownloads.filter((repo) => repo.trending);
  return hot.length >= 12 ? hot : withDownloads;
}

function downloadOf(fullName) {
  const item = state.board.find((i) => i.fullName.toLowerCase() === String(fullName).toLowerCase());
  if (!item) return null;
  return {
    total: item.total,
    available: Boolean(item.total),
    source: item.source,
    period: item.period,
    latestTag: item.latestTag,
    note: item.note,
    origin: item.origin,
    measuredAt: item.measuredAt,
    packageName: item.packageName,
  };
}

function matchesQuery(repo) {
  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    repo.fullName || repo.id,
    repo.source,
    repo.name,
    repo.skillId,
    repo.description,
    (repo.topics || []).join(' '),
    repo.language || '',
    repo.categoryLabel || '',
    repo.kind === 'collection' ? 'awesome 큐레이션' : '',
  ]
    .join(' ')
    .toLowerCase();
  return q.split(/\s+/).every((token) => haystack.includes(token));
}

function matchesCategory(repo) {
  if (state.category === 'all') return true;
  return (repo.categories || [repo.category]).includes(state.category);
}

function matchesLanguage(repo) {
  if (state.view === 'skills') return true;
  if (state.language === 'all') return true;
  return (repo.language || '') === state.language;
}

function sortList(list) {
  const compare = {
    trending: (a, b) => (b.trendingScore || 0) - (a.trendingScore || 0),
    stars: (a, b) => (b.stars || 0) - (a.stars || 0),
    downloads: (a, b) => (b.downloads && b.downloads.total ? b.downloads.total : -1) - (a.downloads && a.downloads.total ? a.downloads.total : -1),
    installs: (a, b) => (b.installs || -1) - (a.installs || -1),
    installsWeekly: (a, b) => (b.weeklyLatest || -1) - (a.weeklyLatest || -1),
    forks: (a, b) => (b.forks || 0) - (a.forks || 0),
    updated: (a, b) => new Date(b.repoUpdatedAt || b.repoPushedAt || b.updatedAt || b.pushedAt || 0) - new Date(a.repoUpdatedAt || a.repoPushedAt || a.updatedAt || a.pushedAt || 0),
  }[state.sort] || ((a, b) => (b.stars || 0) - (a.stars || 0));
  return [...list].sort(compare);
}

function visibleList() {
  return sortList(baseList().filter((repo) => matchesCategory(repo) && matchesLanguage(repo) && matchesQuery(repo)));
}

/* ---------------- 렌더 ---------------- */

const starIcon = (filled) =>
  filled
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.9.85-4.25 4.15 1 5.9L12 17l-5.25 2.75 1-5.9L3.5 9.75l5.9-.85z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.9.85-4.25 4.15 1 5.9L12 17l-5.25 2.75 1-5.9L3.5 9.75l5.9-.85z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

function renderAll() {
  renderStatus();
  renderHero();
  renderChips();
  renderSortOptions();
  renderSearchPlaceholder();
  renderList();
  renderSidebar();
}

function renderSearchPlaceholder() {
  el('searchInput').placeholder = state.view === 'skills' ? '스킬·저장소·설명 검색' : '저장소·설명·토픽 검색';
}

function renderStatus() {
  const pill = el('dataStatus');
  const bar = el('noticeBar');
  if (state.view === 'skills') {
    const isSnap = state.skillSource === 'skills.sh-snapshot';
    pill.classList.toggle('is-live', !isSnap);
    pill.classList.toggle('is-snapshot', isSnap);
    pill.textContent = `${isSnap ? '스냅샷' : 'skills.sh'} · ${fmtShortStamp(state.skillCapturedAt)}`;
    pill.title = `skills.sh 리더보드 ${fmtStamp(state.skillCapturedAt)} KST · GitHub 실측 ${fmtStamp(state.skillGithubCapturedAt)} KST`;
    if (state.skillNotice) {
      bar.hidden = false;
      bar.innerHTML = `<strong>데이터 기준</strong><span>${esc(state.skillNotice)}</span>`;
    } else {
      bar.hidden = true;
    }
    el('footStamp').textContent = `skills.sh ${fmtStamp(state.skillCapturedAt)} · GitHub ${fmtStamp(state.skillGithubCapturedAt)} KST`;
    return;
  }
  const isSnap = state.source === 'github-snapshot';
  pill.classList.toggle('is-live', !isSnap);
  pill.classList.toggle('is-snapshot', isSnap);
  const stamp = fmtStamp(state.capturedAt);
  pill.textContent = isSnap ? `스냅샷 · ${fmtShortStamp(state.capturedAt)}` : `실시간 · ${fmtShortStamp(state.capturedAt)}`;
  pill.title = isSnap
    ? `GitHub API 제한으로 ${stamp} (KST) 기준 스냅샷을 표시합니다.`
    : `GitHub 공개 API 에서 ${stamp} (KST) 수신`;

  if (state.notice) {
    bar.hidden = false;
    bar.innerHTML = `<strong>데이터 기준</strong><span>${esc(state.notice)}</span>`;
  } else {
    bar.hidden = true;
  }
  el('footStamp').textContent = `데이터 기준 ${stamp} KST`;
}

function renderHero() {
  const labels = [...document.querySelectorAll('.hero-metric .hm-label')];
  const setLabel = (index, text, title) => {
    if (!labels[index]) return;
    labels[index].textContent = text;
    if (title) labels[index].title = title;
  };

  if (state.view === 'skills') {
    const counts = state.skillCounts || {};
    const skills = counts.skills || state.skillItems.filter((item) => item.kind === 'skill').length;
    const installs = counts.totalInstalls || 0;
    const repos = counts.repos || state.skillRepos.length;
    const official = counts.official || state.skillItems.filter((item) => item.isOfficial).length;
    setLabel(0, '수집 스킬', 'skills.sh 리더보드에서 받은 스킬 수');
    setLabel(1, '누적 설치', 'skills.sh 이 집계한 누적 설치 수');
    setLabel(2, '저장소', '스킬을 담고 있는 GitHub 저장소 수');
    setLabel(3, '공식 스킬', '공식·큐레이션으로 표시된 스킬 수');
    el('metricRepos').textContent = skills ? skills.toLocaleString('ko-KR') : '—';
    el('metricStars').textContent = installs ? fmtCompact(installs) : '—';
    el('metricDownloads').textContent = repos ? repos.toLocaleString('ko-KR') : '—';
    el('metricLangs').textContent = official ? String(official) : '—';
    el('heroSub').textContent =
      'skills.sh 리더보드의 실제 설치 수와 GitHub REST API 의 실제 스타·포크를 합쳤습니다. 설치 수는 skills CLI 익명 텔레메트리 집계이고, 없는 값은 0 으로 채우지 않습니다.';
    el('bookmarkCount').textContent = String(state.bookmarks.length);
    return;
  }

  setLabel(0, '수집 저장소');
  setLabel(1, '누적 스타');
  setLabel(2, '다운로드 합계', '최신 릴리즈 에셋 + npm·PyPI 최근 30일');
  setLabel(3, '언어');
  el('heroSub').textContent =
    'GitHub 공개 API 로 실제 스타·릴리즈 다운로드 수·최근 활동을 모았습니다. 숫자는 전부 실측값이고, 없는 값은 없는 채로 표기합니다.';

  const repos = state.pool.length || (state.boardCounts ? state.boardCounts.total : 0);
  const stars = state.totals ? state.totals.stars : state.pool.reduce((sum, r) => sum + (r.stars || 0), 0);
  const downloads = state.board.reduce((sum, item) => sum + (typeof item.total === 'number' ? item.total : 0), 0);
  const langs = new Set(state.pool.map((r) => r.language).filter(Boolean)).size;

  el('metricRepos').textContent = repos ? repos.toLocaleString('ko-KR') : '—';
  el('metricStars').textContent = stars ? fmtCompact(stars) : '—';
  el('metricDownloads').textContent = downloads ? fmtCompact(downloads) : '—';
  el('metricDownloads').title = state.boardError ? '다운로드 보드를 불러오지 못했습니다' : '측정된 다운로드 합계';
  el('metricLangs').textContent = langs ? String(langs) : '—';
  el('bookmarkCount').textContent = String(state.bookmarks.length);
}

function renderSourceChips() {
  const row = el('sourceRow');
  row.hidden = state.view !== 'downloads';
  if (state.view !== 'downloads') return;
  const sources = [
    { key: 'all', label: '전체' },
    { key: 'github-release', label: 'GitHub 릴리즈' },
    { key: 'npm', label: 'npm' },
    { key: 'pypi', label: 'PyPI' },
  ];
  el('sourceChips').innerHTML = sources
    .map((source) => {
      const count = source.key === 'all' ? state.board.length : state.board.filter((item) => item.source === source.key).length;
      return `<button type="button" class="chip${state.downloadSource === source.key ? ' is-active' : ''}" data-source="${source.key}" aria-pressed="${
        state.downloadSource === source.key
      }">${esc(source.label)}<span class="chip-n">${count}</span></button>`;
    })
    .join('');
}

function renderChips() {
  renderSourceChips();
  if (state.view === 'skills') {
    renderSkillChips();
    el('languageChips').innerHTML = '';
    return;
  }
  const categories = [
    { key: 'all', label: '전체', emoji: '📚' },
    { key: 'ai', label: 'AI·LLM', emoji: '🤖' },
    { key: 'web', label: '웹·프론트엔드', emoji: '🌐' },
    { key: 'backend', label: '백엔드·인프라', emoji: '⚙️' },
    { key: 'cli', label: 'CLI·개발도구', emoji: '🛠️' },
    { key: 'data', label: '데이터·ML', emoji: '📊' },
    { key: 'mobile', label: '모바일·게임', emoji: '📱' },
    { key: 'security', label: '보안·네트워크', emoji: '🔒' },
  ];
  const base = baseList();
  const counts = new Map();
  for (const repo of base) {
    for (const key of repo.categories && repo.categories.length ? repo.categories : [repo.category || 'other']) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  el('categoryChips').innerHTML = categories
    .map((cat) => {
      const count = cat.key === 'all' ? base.length : counts.get(cat.key) || 0;
      return `<button type="button" class="chip${state.category === cat.key ? ' is-active' : ''}" data-cat="${cat.key}" aria-pressed="${state.category === cat.key}">
        <span aria-hidden="true">${cat.emoji}</span>${esc(cat.label)}<span class="chip-n">${count}</span>
      </button>`;
    })
    .join('');

  const priority = ['TypeScript', 'Python', 'Rust', 'Go', 'JavaScript', 'C++', 'Java', 'C', 'C#', 'Jupyter Notebook', 'Shell', 'Swift', 'Kotlin', 'PHP', 'Ruby', 'Zig'];
  const langCounts = new Map();
  for (const repo of base) {
    if (!repo.language) continue;
    langCounts.set(repo.language, (langCounts.get(repo.language) || 0) + 1);
  }
  const ordered = [...priority.filter((lang) => langCounts.has(lang)), ...[...langCounts.keys()].filter((lang) => !priority.includes(lang)).sort((a, b) => langCounts.get(b) - langCounts.get(a)).slice(0, 6)];

  el('languageChips').innerHTML =
    `<button type="button" class="chip${state.language === 'all' ? ' is-active' : ''}" data-lang="all" aria-pressed="${state.language === 'all'}">All<span class="chip-n">${base.filter((r) => r.language).length}</span></button>` +
    ordered
      .map(
        (lang) => `<button type="button" class="chip${state.language === lang ? ' is-active' : ''}" data-lang="${esc(lang)}" aria-pressed="${state.language === lang}">
          <span class="lang-dot" style="background:${langColor(lang)}"></span>${esc(lang)}<span class="chip-n">${langCounts.get(lang)}</span>
        </button>`
      )
      .join('');
}

function renderSkillChips() {
  const base = state.skillItems;
  const counts = new Map();
  for (const item of base) {
    for (const key of item.categories && item.categories.length ? item.categories : [item.category || 'other']) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const categories = state.skillCategories.length ? state.skillCategories : SKILL_CATEGORY_FALLBACK;
  el('categoryChips').innerHTML = categories
    .map((cat) => {
      const count = cat.key === 'all' ? base.length : counts.get(cat.key) || 0;
      return `<button type="button" class="chip${state.category === cat.key ? ' is-active' : ''}" data-cat="${cat.key}" aria-pressed="${state.category === cat.key}">
        <span aria-hidden="true">${cat.emoji || '🧩'}</span>${esc(cat.label)}<span class="chip-n">${count}</span>
      </button>`;
    })
    .join('');

  const skills = base.filter((item) => item.kind === 'skill');
  const installs = skills.reduce((sum, item) => sum + (item.installs || 0), 0);
  el('languageChips').innerHTML =
    `<span class="chip chip--static">🧩 스킬 ${skills.length.toLocaleString('ko-KR')}</span>` +
    `<span class="chip chip--static">⬇️ 설치 누적 ${fmtCompact(installs)}</span>` +
    `<span class="chip chip--static">🏅 공식 ${base.filter((i) => i.isOfficial).length}</span>`;
}

function renderSortOptions() {
  const group = state.view === 'skills' ? SORT_OPTIONS.skills : SORT_OPTIONS.repos;
  const select = el('sortSelect');
  const signature = group.map((option) => option.value).join('|');
  if (select.dataset.group !== signature) {
    select.innerHTML = group.map((option) => `<option value="${option.value}">${option.label}</option>`).join('');
    select.dataset.group = signature;
  }
  select.value = state.sort;
  select.setAttribute('aria-label', state.view === 'skills' ? '설치·스타 정렬' : '정렬');
}

function skillCardHtml(item, index) {
  const weekly = item.weeklyChange;
  const weeklyHtml =
    weekly === null || weekly === undefined
      ? ''
      : `<span class="meta-item ${weekly >= 0 ? 'is-up' : 'is-down'}" title="직전 주 대비 주간 설치 변화">📈 <b>${weekly >= 0 ? '+' : '−'}${fmtCompact(Math.abs(weekly))}</b><span class="unit">주</span></span>`;
  const badgeHtml = (item.sourceBadges || [])
    .map((badge) => `<span class="badge ${badge === 'skills.sh' ? 'badge--skills' : 'badge--github'}">${esc(badge)}</span>`)
    .join('');
  const official = item.isOfficial ? '<span class="badge badge--official">공식</span>' : '';
  const collection = item.kind === 'collection' ? '<span class="badge badge--collection">큐레이션</span>' : '';
  const install = item.installCommand
    ? `<div class="install-row">
         <code title="${esc(item.installCommand)}">${esc(item.installCommand)}</code>
         <button type="button" class="copy-btn" data-copy-install="${esc(item.installCommand)}" aria-label="설치 명령 복사">복사</button>
       </div>`
    : `<p class="install-note">${esc(item.installCommandNote || '이 항목은 설치 명령이 없습니다.')}</p>`;

  return `<li class="skill-card" data-skill="${esc(item.id)}" data-kind="${esc(item.kind)}">
    <span class="rank" aria-label="${index + 1}위">${index + 1}</span>
    <div class="skill-main">
      <div class="skill-top">
        <button type="button" class="skill-name" data-open-skill="${esc(item.id)}">${esc(item.name)}</button>
        ${badgeHtml}${official}${collection}
      </div>
      <p class="skill-source">
        <button type="button" class="source-link" data-open-source="${esc(item.source)}">${esc(item.source)}</button>
        <span class="dot">·</span><span class="cat-tag">${esc(item.categoryLabel)}</span>
      </p>
      <p class="skill-desc">${esc(item.description || '설명이 없습니다.')}</p>
      <div class="repo-meta">
        ${
          item.installs
            ? `<span class="meta-item" title="skills.sh 누적 설치 수"><span class="ico">⬇️</span><b>${fmtCompact(item.installs)}</b><span class="unit">설치</span></span>`
            : '<span class="meta-item is-dim" title="skills.sh 설치 집계 없음">⬇️ 집계 없음</span>'
        }
        ${weeklyHtml}
        ${
          Number.isFinite(item.stars) && item.stars > 0
            ? `<span class="meta-item" title="GitHub 스타"><span class="ico">⭐</span><b>${fmtCompact(item.stars)}</b></span>`
            : '<span class="meta-item is-dim" title="GitHub 실측 없음">⭐ —</span>'
        }
        ${
          Number.isFinite(item.forks) && item.forks > 0
            ? `<span class="meta-item" title="포크"><span class="ico">🍴</span><b>${fmtCompact(item.forks)}</b></span>`
            : ''
        }
        <span class="meta-item is-dim" title="저장소 최근 푸시"><span class="ico">🕒</span>${fmtRelative(item.repoPushedAt)}</span>
      </div>
      ${install}
      ${
        item.agents === 'cli' && state.skillAgents.length
          ? `<div class="agent-chips" title="skills CLI 설치 대상 에이전트">${state.skillAgents.slice(0, 5).map((agent) => `<span class="agent-chip">${esc(agent)}</span>`).join('')}<span class="agent-more">+${Math.max(0, state.skillAgents.length - 5)}</span></div>`
          : ''
      }
    </div>
    <div class="skill-side">
      <button type="button" class="link-chip" data-open-skill="${esc(item.id)}">상세</button>
      ${item.repoUrl ? `<a class="link-chip" href="${esc(item.repoUrl)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>` : ''}
      ${item.skillsShUrl ? `<a class="link-chip" href="${esc(item.skillsShUrl)}" target="_blank" rel="noopener noreferrer">skills.sh ↗</a>` : ''}
    </div>
  </li>`;
}

function cardHtml(repo, index) {
  const saved = isBookmarked(repo.fullName);
  const dl = repo.downloads;
  const dlHtml = dl && dl.total
    ? `<span class="download-chip" title="${esc(describeDownload(dl))}">
         <b>${fmtCompact(dl.total)}</b>
         <span class="dc-label">⬇️ ${esc(shortSource(dl))}</span>
       </span>`
    : dl && dl.available === false
      ? `<span class="download-chip is-empty" title="${esc(dl.note || '릴리즈 에셋 없음')}">⬇️ ${esc(dl.note || '릴리즈 에셋 없음')}</span>`
      : dl === null && state.view === 'downloads'
        ? '<span class="download-chip is-empty">⬇️ 집계 없음</span>'
        : '';

  const topics = (repo.topics || []).slice(0, 4);
  const newBadge = repo.isNew ? '<span class="new-badge">NEW</span>' : '';
  const archived = repo.archived ? '<span class="archived-badge">archived</span>' : '';

  return `<li class="repo-card" data-repo="${esc(repo.fullName)}">
    <span class="rank" aria-label="${index + 1}위">${index + 1}</span>
    <div class="repo-main">
      <div class="repo-top">
        <button type="button" class="repo-name" data-open="${esc(repo.fullName)}">
          <span class="owner">${esc(repo.owner)}</span><span class="sep">/</span><span class="name">${esc(repo.name)}</span>
        </button>
        ${newBadge}${archived}
      </div>
      <p class="repo-desc">${esc(repo.description || (repo.stars === null ? '저장소 설명을 불러오지 못했습니다.' : '설명이 없습니다.'))}</p>
      ${
        topics.length
          ? `<div class="repo-topics">${topics.map((t) => `<span class="topic">#${esc(t)}</span>`).join('')}</div>`
          : ''
      }
      <div class="repo-meta">
        ${
          repo.language
            ? `<span class="meta-item"><span class="lang-dot" style="background:${langColor(repo.language)}"></span>${esc(repo.language)}</span>`
            : ''
        }
        <span class="meta-item" title="GitHub 스타"><span class="ico">⭐</span><b>${fmtCompact(repo.stars)}</b></span>
        ${repo.forks === null || repo.forks === undefined ? '' : `<span class="meta-item" title="포크"><span class="ico">🍴</span><b>${fmtCompact(repo.forks)}</b></span>`}
        ${
          state.view === 'trending' && repo.starsPerDay
            ? `<span class="meta-item" title="생성 이후 누적 스타 ÷ 경과일 (추정)"><span class="ico">🔥</span><b>+${fmtPerDay(repo.starsPerDay)}</b><span style="font-size:11px">/일</span></span>`
            : ''
        }
        <span class="meta-item is-dim" title="최근 푸시"><span class="ico">🕒</span>${fmtRelative(repo.pushedAt || repo.updatedAt)}</span>
      </div>
    </div>
    <div class="repo-side">
      ${dlHtml}
      <button type="button" class="bookmark-btn${saved ? ' is-saved' : ''}" data-bookmark="${esc(repo.fullName)}"
        aria-pressed="${saved}" aria-label="${saved ? '북마크 해제' : '북마크'}" title="${saved ? '북마크 해제' : '북마크'}">
        ${starIcon(saved)}
      </button>
    </div>
  </li>`;
}

function describeDownload(dl) {
  if (!dl) return '';
  const parts = [];
  parts.push(`${sourceLabel(dl.source)} ${dl.period || ''}`.trim());
  if (dl.latestTag) parts.push(`최신 ${dl.latestTag}`);
  if (dl.measuredAt) parts.push(`측정 ${fmtStamp(dl.measuredAt)}`);
  if (dl.origin === 'snapshot') parts.push('스냅샷 값');
  return parts.filter(Boolean).join(' · ');
}

function sourceLabel(source) {
  if (source === 'github-release') return 'Release';
  if (source === 'npm') return 'npm';
  if (source === 'pypi') return 'PyPI';
  return '—';
}

function shortSource(dl) {
  if (!dl) return '';
  if (dl.source === 'github-release') return dl.latestTag ? `릴리즈 ${dl.latestTag}` : '릴리즈 자산';
  if (dl.source === 'npm') return 'npm · 30일';
  if (dl.source === 'pypi') return 'PyPI · 30일';
  return '';
}

function renderList() {
  const list = visibleList();
  const listEl = el('repoList');
  const meta = VIEW_META[state.view];

  el('resultsTitle').textContent = meta.title;
  el('resultsSub').textContent =
    state.view === 'downloads' && state.boardError
      ? '다운로드 보드를 불러오지 못했습니다 · 다른 보기는 정상입니다'
      : state.view === 'skills' && state.skillError
        ? 'Skills 카탈로그를 불러오지 못했습니다 · 새로고침을 눌러 다시 시도해 주세요'
        : state.view === 'skills' && state.skillCapturedAt
          ? `${list.length.toLocaleString('ko-KR')}개 · ${meta.sub} · skills.sh 기준 ${fmtShortStamp(state.skillCapturedAt)}`
          : `${list.length}개 · ${meta.sub}`;

  const empty = el('emptyState');
  if (state.view === 'skills' && !state.skillReady) {
    empty.hidden = false;
    empty.querySelector('h3').textContent = '인기 Skills 를 불러오는 중입니다';
    empty.querySelector('p').textContent = 'skills.sh 리더보드와 GitHub 저장소 실측값을 합치는 중입니다.';
    listEl.innerHTML = '';
    return;
  }
  if (state.view === 'skills' && state.skillError) {
    empty.hidden = false;
    empty.querySelector('h3').textContent = 'Skills 카탈로그를 불러오지 못했습니다';
    empty.querySelector('p').textContent = `${state.skillError.message} · 새로고침을 눌러 다시 시도해 주세요.`;
    listEl.innerHTML = '';
    return;
  }
  if (state.view === 'downloads' && !state.board.length && !state.boardReady) {
    empty.hidden = false;
    empty.querySelector('h3').textContent = '다운로드 수치를 불러오는 중입니다';
    empty.querySelector('p').textContent = 'GitHub 릴리즈 · npm · PyPI 에서 실제 다운로드 수를 집계하고 있습니다.';
    listEl.innerHTML = '';
    return;
  }
  if (!list.length) {
    empty.hidden = false;
    empty.querySelector('h3').textContent =
      state.view === 'bookmarks' && !state.bookmarks.length
        ? '아직 북마크가 없습니다'
        : state.view === 'skills'
          ? '조건에 맞는 스킬이 없습니다'
          : '조건에 맞는 저장소가 없습니다';
    empty.querySelector('p').textContent =
      state.view === 'bookmarks' && !state.bookmarks.length
        ? '카드 오른쪽 별 버튼을 누르면 여기에 모입니다.'
        : '필터를 풀거나 다른 보기를 선택해 보세요.';
    listEl.innerHTML = '';
    return;
  }
  empty.hidden = true;

  listEl.innerHTML = list
    .slice(0, 300)
    .map((repo, index) => (state.view === 'skills' ? skillCardHtml(repo, index) : cardHtml(repo, index)))
    .join('');
  el('errorState').hidden = true;
}

function renderSkillsSidebar() {
  el('categoryPanel').hidden = true;
  el('languagePanel').hidden = true;
  el('skillsPanel').hidden = false;

  const counts = state.skillCounts || {};
  const rows = [
    { label: '수집 스킬', value: (counts.skills || state.skillItems.filter((i) => i.kind === 'skill').length).toLocaleString('ko-KR') },
    { label: '누적 설치', value: fmtCompact(counts.totalInstalls || 0) },
    { label: '저장소', value: (counts.repos || state.skillRepos.length).toLocaleString('ko-KR') },
    { label: '공식 스킬', value: (counts.official || 0).toLocaleString('ko-KR') },
  ];
  el('skillsStats').innerHTML = rows
    .map((row) => `<div class="stat-line"><span>${esc(row.label)}</span><b>${esc(row.value)}</b></div>`)
    .join('');

  const top = state.skillRepos.slice(0, 8);
  el('skillsTopRepos').innerHTML = top.length
    ? top
        .map(
          (repo) => `<button type="button" class="top-repo" data-open-source="${esc(repo.fullName)}">
            <span class="tr-name">${esc(repo.fullName)}</span>
            <span class="tr-meta">${repo.skills}개 · ${fmtCompact(repo.installs)}설치${Number.isFinite(repo.stars) ? ` · ⭐${fmtCompact(repo.stars)}` : ''}</span>
          </button>`
        )
        .join('')
    : '<p class="footnote">저장소 집계가 없습니다.</p>';

  const note = el('sourceNote');
  note.textContent = `skills.sh 리더보드 ${counts.skills || 0}개 스킬의 익명 설치 집계(${fmtStamp(state.skillCapturedAt)} 기준)와 GitHub REST API 실측 스타·포크(${fmtStamp(state.skillGithubCapturedAt)} 기준)를 합쳤습니다. 설치 수 추정값은 만들지 않습니다.`;
}

function renderSidebar() {
  if (state.view === 'skills') {
    renderSkillsSidebar();
    return;
  }
  el('categoryPanel').hidden = false;
  el('languagePanel').hidden = false;
  el('skillsPanel').hidden = true;
  const list = baseList();
  const total = list.length || 1;
  const categories = [
    { key: 'ai', label: 'AI·LLM', emoji: '🤖' },
    { key: 'web', label: '웹·프론트엔드', emoji: '🌐' },
    { key: 'backend', label: '백엔드·인프라', emoji: '⚙️' },
    { key: 'cli', label: 'CLI·개발도구', emoji: '🛠️' },
    { key: 'data', label: '데이터·ML', emoji: '📊' },
    { key: 'mobile', label: '모바일·게임', emoji: '📱' },
    { key: 'security', label: '보안·네트워크', emoji: '🔒' },
    { key: 'other', label: '기타', emoji: '📦' },
  ];
  const counts = new Map();
  for (const repo of list) {
    const key = repo.category || 'other';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const max = Math.max(1, ...counts.values());

  el('categorySummary').innerHTML = categories
    .map((cat) => {
      const count = counts.get(cat.key) || 0;
      const width = Math.round((count / max) * 100);
      return `<button type="button" class="cat-row${state.category === cat.key ? ' is-active' : ''}" data-cat="${cat.key}" style="border:0;background:none;padding:0;text-align:left;cursor:pointer">
        <span class="cr-label"><span aria-hidden="true">${cat.emoji}</span><span>${esc(cat.label)}</span></span>
        <span class="cr-n">${count} · ${Math.round((count / total) * 100)}%</span>
        <span class="cat-bar"><i style="width:${width}%"></i></span>
      </button>`;
    })
    .join('');

  const langs = new Map();
  for (const repo of list) {
    if (!repo.language) continue;
    langs.set(repo.language, (langs.get(repo.language) || 0) + 1);
  }
  const top = [...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const langMax = Math.max(1, ...top.map(([, n]) => n));
  el('languageChart').innerHTML = top.length
    ? top
        .map(
          ([lang, count]) => `<div class="lang-row">
              <span class="lang-dot" style="background:${langColor(lang)}"></span>
              <span class="lr-name">${esc(lang)}</span>
              <span class="lr-n">${count}</span>
              <span class="lang-track"><i style="width:${Math.round((count / langMax) * 100)}%;background:${langColor(lang)}"></i></span>
            </div>`
        )
        .join('')
    : '<p class="footnote">언어 정보가 없습니다.</p>';

  const note = el('sourceNote');
  if (state.boardCounts) {
    const c = state.boardCounts;
    note.textContent = `릴리즈 자산 ${c.githubRelease || 0}건 · npm ${c.npm || 0}건 · PyPI ${c.pypi || 0}건을 실측했습니다. GitHub 공개 API 는 스타 이력을 주지 않으므로 ‘급상승’은 누적 스타의 일평균 환산값입니다.`;
  }
}

/* ---------------- Skills 드로어 ---------------- */

function sparkline(values, label) {
  const nums = (values || []).map(Number).filter((n) => Number.isFinite(n));
  if (nums.length < 2) return '';
  const width = 132;
  const height = 30;
  const max = Math.max(...nums);
  const min = Math.min(...nums);
  const span = Math.max(1, max - min);
  const points = nums
    .map((value, index) => `${((index / (nums.length - 1)) * width).toFixed(1)},${(height - ((value - min) / span) * (height - 6) - 3).toFixed(1)}`)
    .join(' ');
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(
    label || '주간 설치'
  )}: ${nums.join(', ')}"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
}

function auditHtml(audits) {
  if (!audits || !audits.length) return '';
  return `<div class="audit-row">${audits
    .map(
      (row) => `<span class="audit ${row.status === 'Pass' ? 'is-pass' : row.status === 'Fail' ? 'is-fail' : 'is-warn'}">${esc(
        row.auditor
      )} ${esc(row.status)}</span>`
    )
    .join('')}</div>`;
}

function sourceStamp(data) {
  const parts = [];
  if (data.installsCapturedAt) parts.push(`skills.sh ${fmtStamp(data.installsCapturedAt)}`);
  if (data.githubCapturedAt) parts.push(`GitHub ${fmtStamp(data.githubCapturedAt)}`);
  return parts.length ? `기준 ${parts.join(' · ')} KST` : `기준 ${fmtStamp(data.generatedAt)} KST`;
}

/** 카드에서 고른 저장소(목록에 없는 저장소)를 드로어용 항목으로 만든다 */
function repoPseudoId(source) {
  const key = String(source);
  if (!state.skillPseudo.some((row) => row.id === key)) {
    state.skillPseudo.push({
      id: key,
      kind: 'repo',
      name: key.split('/')[1] || key,
      source: key,
      skillId: null,
      categoryLabel: '',
      description: '',
    });
  }
  return key;
}

async function openSkillDrawer(id) {
  const item = state.skillItems.find((row) => row.id === id) || state.skillPseudo.find((row) => row.id === id);
  if (!item) return;
  state.openSkill = item;
  state.openRepo = null;
  const root = el('drawerRoot');
  root.hidden = false;
  document.body.classList.add('is-locked');
  el('drawerOwner').textContent = item.source;
  el('drawerTitle').textContent = item.kind === 'skill' ? item.name : item.source;
  el('drawerBody').innerHTML = '<div class="skeleton" style="height:90px"></div><div class="skeleton" style="height:150px"></div>';
  el('drawer').focus();

  const key = item.kind === 'skill' ? `skill:${item.id}` : `repo:${item.source}`;
  const cached = state.skillCache.get(key);
  try {
    const data = cached || (await getJson(item.kind === 'skill' ? API.skillOne(item.source, item.skillId) : API.skillRepo(item.source)));
    state.skillCache.set(key, data);
    if (state.openSkill !== item) return;
    if (item.kind === 'skill') renderSkillDetail(data, item);
    else renderSkillRepo(data, item);
  } catch (err) {
    if (state.openSkill !== item) return;
    el('drawerBody').innerHTML = `<p class="drawer-desc">${esc(item.description || '')}</p>
      <p class="footnote">상세를 불러오지 못했습니다 — ${esc(err.message)}</p>
      <div class="link-row">
        ${item.skillsShUrl ? `<a class="link-btn" href="${esc(item.skillsShUrl)}" target="_blank" rel="noopener noreferrer">skills.sh 에서 열기 ↗</a>` : ''}
        ${item.repoUrl ? `<a class="link-btn" href="${esc(item.repoUrl)}" target="_blank" rel="noopener noreferrer">GitHub 에서 열기 ↗</a>` : ''}
      </div>`;
  }
}

function renderSkillDetail(data, item) {
  const skill = data.skill || {};
  const repo = data.repo || null;
  const summary = skill.summary || item.description || '';
  const installs = skill.installs || 0;

  el('drawerOwner').textContent = `${skill.source}/${skill.skillId}`;
  el('drawerTitle').textContent = skill.name || item.name;
  el('drawerBody').innerHTML = `
    <div class="badge-row">
      <span class="badge badge--skills">skills.sh</span>
      <span class="badge badge--github">GitHub API</span>
      ${skill.isOfficial ? '<span class="badge badge--official">공식</span>' : ''}
      <span class="badge">${esc(skill.categoryLabel || item.categoryLabel)}</span>
    </div>
    ${summary ? `<p class="drawer-desc">${esc(summary)}</p>` : ''}
    <div class="stat-grid">
      <div class="stat-cell"><span>누적 설치</span><strong>${installs ? fmtCompact(installs) : '—'}</strong></div>
      <div class="stat-cell"><span>주간 설치</span><strong>${skill.weeklyLatest ? fmtCompact(skill.weeklyLatest) : '—'}</strong></div>
      <div class="stat-cell"><span>주간 증감</span><strong style="font-size:13px">${
        skill.weeklyChange === null || skill.weeklyChange === undefined
          ? '—'
          : `${skill.weeklyChange >= 0 ? '+' : '−'}${fmtCompact(Math.abs(skill.weeklyChange))}`
      }</strong></div>
      <div class="stat-cell"><span>GitHub 스타</span><strong>${repo && Number.isFinite(repo.stars) ? fmtCompact(repo.stars) : '—'}</strong></div>
      <div class="stat-cell"><span>포크</span><strong>${repo && Number.isFinite(repo.forks) ? fmtCompact(repo.forks) : '—'}</strong></div>
      <div class="stat-cell"><span>최근 푸시</span><strong style="font-size:12.5px">${fmtRelative(repo && repo.pushedAt)}</strong></div>
    </div>
    ${
      (skill.weeklyInstalls || []).length > 1
        ? `<div class="spark-box"><div class="spark-head"><span>최근 ${skill.weeklyInstalls.length}주 주간 설치</span><span class="source-tag">skills.sh</span></div>${sparkline(
            skill.weeklyInstalls,
            '주간 설치'
          )}<small>${skill.weeklyInstalls.map((n) => fmtCompact(n)).join(' · ')}</small></div>`
        : ''
    }
    ${auditHtml(skill.audits)}
    <div class="section-title">설치</div>
    <div class="clone-row">
      <code id="installCommand">${esc(skill.installCommand || '')}</code>
      <button type="button" class="copy-btn" data-copy="${esc(skill.installCommand || '')}" data-copy-label="설치 명령">복사</button>
    </div>
    ${data.cloneCommand ? `<div class="clone-row"><code>${esc(data.cloneCommand)}</code><button type="button" class="copy-btn" data-copy="${esc(
      data.cloneCommand
    )}" data-copy-label="클론 명령">복사</button></div>` : ''}
    ${
      data.agents && data.agents.length
        ? `<div class="section-title">설치 대상 에이전트 <span>skills CLI</span></div><div class="agent-chips">${data.agents
            .map((agent) => `<span class="agent-chip">${esc(agent)}</span>`)
            .join('')}</div>`
        : ''
    }
    ${
      skill.readme
        ? `<div class="section-title">SKILL.md <span>skills.sh 공개 내용</span></div><pre class="readme">${esc(skill.readme)}</pre>`
        : `<p class="footnote">${esc(
            data.noPage
              ? 'well-known 소스라 skills.sh 개별 페이지가 없습니다 — 리더보드 설치 집계만 표시합니다.'
              : 'SKILL.md 본문은 skills.sh 페이지에서 직접 확인할 수 있습니다.'
          )}</p>`
    }
    ${
      skill.firstSeen ? `<p class="footnote">skills.sh 첫 등장 ${esc(skill.firstSeen)} · ${esc(skill.categoryText || skill.categoryLabel || '')}</p>` : ''
    }
    ${data.notice ? `<p class="footnote">${esc(data.notice)}</p>` : ''}
    <div class="link-row">
      ${skill.skillsShUrl ? `<a class="link-btn" href="${esc(skill.skillsShUrl)}" target="_blank" rel="noopener noreferrer">skills.sh 에서 열기 ↗</a>` : ''}
      ${repo && repo.url ? `<a class="link-btn" href="${esc(repo.url)}" target="_blank" rel="noopener noreferrer">GitHub 저장소 ↗</a>` : ''}
      <button type="button" class="link-btn" data-open-source="${esc(skill.source || item.source)}">저장소의 다른 스킬 보기</button>
    </div>
    <p class="footnote">${esc(sourceStamp(data))} · 설치 수는 skills.sh 익명 텔레메트리 집계, 스타는 GitHub REST API 실측값입니다.</p>
  `;
}

function renderSkillRepo(data, item) {
  const repo = data.repo || {};
  const rows = data.skills || [];
  el('drawerOwner').textContent = repo.fullName || item.source;
  el('drawerTitle').textContent = (repo.fullName || item.source).split('/')[1] || item.name;
  el('drawerBody').innerHTML = `
    <div class="badge-row">
      <span class="badge badge--skills">skills.sh</span>
      <span class="badge badge--github">GitHub API</span>
      <span class="badge">${esc(data.categoryLabel || item.categoryLabel)}</span>
      <span class="badge">${data.repoSource === 'live' ? '실시간' : data.repoSource === 'snapshot' ? '스냅샷' : '조회 불가'}</span>
    </div>
    ${repo.description ? `<p class="drawer-desc">${esc(repo.description)}</p>` : ''}
    <div class="stat-grid">
      <div class="stat-cell"><span>포함 스킬</span><strong>${rows.length}</strong></div>
      <div class="stat-cell"><span>누적 설치</span><strong>${data.totals && data.totals.installs ? fmtCompact(data.totals.installs) : '—'}</strong></div>
      <div class="stat-cell"><span>스타</span><strong>${Number.isFinite(repo.stars) ? fmtCompact(repo.stars) : '—'}</strong></div>
      <div class="stat-cell"><span>포크</span><strong>${Number.isFinite(repo.forks) ? fmtCompact(repo.forks) : '—'}</strong></div>
      <div class="stat-cell"><span>라이선스</span><strong style="font-size:12.5px">${esc(repo.license || '—')}</strong></div>
      <div class="stat-cell"><span>최근 푸시</span><strong style="font-size:12.5px">${fmtRelative(repo.pushedAt)}</strong></div>
    </div>
    <div class="section-title">저장소 전체 설치</div>
    <div class="clone-row">
      <code>${esc(data.installCommand || '')}</code>
      <button type="button" class="copy-btn" data-copy="${esc(data.installCommand || '')}" data-copy-label="설치 명령">복사</button>
    </div>
    <div class="section-title">포함 스킬 <span>${rows.length}개</span></div>
    <ul class="skill-list">${
      rows.length
        ? rows
            .map(
              (row) => `<li class="skill-item">
                <div class="si-head">
                  <span class="si-name">${esc(row.name)}</span>
                  <span class="si-installs">⬇️ ${fmtCompact(row.installs)}</span>
                  ${row.isOfficial ? '<span class="badge badge--official">공식</span>' : ''}
                </div>
                <div class="si-cmd"><code>${esc(row.installCommand)}</code><button type="button" class="copy-btn" data-copy="${esc(
                  row.installCommand
                )}" data-copy-label="설치 명령">복사</button></div>
              </li>`
            )
            .join('')
        : '<li class="footnote">skills.sh 리더보드에 이 저장소의 스킬이 없습니다.</li>'
    }</ul>
    <div class="section-title">클론</div>
    <div class="clone-row">
      <code>${esc(data.cloneCommand || '')}</code>
      <button type="button" class="copy-btn" data-copy="${esc(data.cloneCommand || '')}" data-copy-label="클론 명령">복사</button>
    </div>
    <div class="link-row">
      ${data.skillsShUrl ? `<a class="link-btn" href="${esc(data.skillsShUrl)}" target="_blank" rel="noopener noreferrer">skills.sh 에서 열기 ↗</a>` : ''}
      ${repo.url ? `<a class="link-btn" href="${esc(repo.url)}" target="_blank" rel="noopener noreferrer">GitHub 원문 ↗</a>` : ''}
    </div>
    <p class="footnote">${esc(sourceStamp(data))} · ${data.repoSource === 'live' ? 'GitHub 실시간 응답' : 'GitHub 스냅샷 값'} · skills.sh 리더보드 설치 집계.</p>
  `;
}

/* ---------------- 드로어 ---------------- */

function closeDrawer() {
  el('drawerRoot').hidden = true;
  document.body.classList.remove('is-locked');
  state.openRepo = null;
  state.openSkill = null;
  document.querySelectorAll('.repo-card.is-open').forEach((card) => card.classList.remove('is-open'));
  if (history.state && history.state.repo) {
    history.replaceState(null, '', location.pathname + location.search);
  }
}

async function openDrawer(fullName) {
  state.openRepo = { fullName };
  const root = el('drawerRoot');
  root.hidden = false;
  document.body.classList.add('is-locked');
  document.querySelectorAll('.repo-card').forEach((card) => {
    card.classList.toggle('is-open', card.dataset.repo === fullName);
  });
  el('drawerOwner').textContent = fullName;
  el('drawerTitle').textContent = String(fullName).split('/')[1] || fullName;
  el('drawerBody').innerHTML = '<div class="skeleton" style="height:90px"></div><div class="skeleton" style="height:150px"></div>';
  el('drawer').focus();

  let data = state.detailCache.get(fullName.toLowerCase());
  try {
    if (!data) {
      data = await getJson(API.detail(fullName));
      state.detailCache.set(fullName.toLowerCase(), data);
    }
  } catch (err) {
    const repo = findRepo(fullName);
    el('drawerBody').innerHTML = `<p class="drawer-desc">${esc(
      repo && repo.description ? repo.description : ''
    )}</p><div class="dl-box"><div class="dl-box-head"><span>릴리즈 정보</span><span class="source-tag">오류</span></div><strong>—</strong><small>${esc(
      err.message
    )}</small></div><div class="link-row"><a class="link-btn" href="https://github.com/${esc(fullName)}" target="_blank" rel="noopener noreferrer">GitHub 에서 열기 ↗</a></div>`;
    return;
  }
  renderDrawer(data);
}

function assetRows(assets) {
  if (!assets || !assets.length) return '<p class="no-assets">다운로드 가능한 에셋이 없는 릴리즈입니다.</p>';
  return `<ul class="asset-list">${assets
    .slice()
    .sort((a, b) => b.downloads - a.downloads)
    .map(
      (asset) => `<li class="asset" data-asset="${esc(asset.name)}">
        <span class="asset-name" title="${esc(asset.name)}">${esc(asset.name)}</span>
        <span class="asset-dl" title="다운로드 ${Number(asset.downloads || 0).toLocaleString('ko-KR')}회">↓ ${Number(asset.downloads || 0).toLocaleString('ko-KR')}</span>
        <span class="asset-meta"><span>${fmtBytes(asset.size)}</span><a href="${esc(asset.url)}" target="_blank" rel="noopener noreferrer">받기</a></span>
      </li>`
    )
    .join('')}</ul>`;
}

function renderDrawer(data) {
  const repo = data.repo || {};
  const summary = data.releaseSummary || {};
  const saved = isBookmarked(repo.fullName);
  const dl = repo.downloads || {};
  const pkg = data.packageDownloads;

  const unavailable = data.releaseSource === 'unavailable';
  const dlBox = unavailable
    ? `<div class="dl-box">
        <div class="dl-box-head"><span>릴리즈 다운로드</span><span class="source-tag">조회 불가</span></div>
        <strong>—</strong>
        <small>지금은 GitHub 릴리즈 정보를 받을 수 없습니다. 수치를 추정해 표시하지 않습니다.</small>
      </div>`
    : summary.available
    ? `<div class="dl-box">
        <div class="dl-box-head"><span>최신 릴리즈 자산 다운로드</span><span class="source-tag is-github">GitHub Releases</span></div>
        <strong>${Number(summary.total || 0).toLocaleString('ko-KR')}</strong>
        <small>${esc(summary.latestTag || '')} · 에셋 ${summary.assetCount || 0}개 ${
          summary.publishedAt ? `· ${fmtStamp(summary.publishedAt)}` : ''
        } · 수신 ${summary.releaseCount || 0}건 누적 ${Number(summary.allTimeTotal || 0).toLocaleString('ko-KR')}</small>
        ${summary.note ? `<small>${esc(summary.note)}</small>` : ''}
      </div>`
    : `<div class="dl-box">
        <div class="dl-box-head"><span>릴리즈 다운로드</span><span class="source-tag">집계 없음</span></div>
        <strong>—</strong>
        <small>${esc(summary.note || '측정된 릴리즈 에셋 다운로드가 없습니다. 수치를 만들지 않습니다.')}</small>
      </div>`;

  const pkgBox =
    pkg && pkg.total
      ? `<div class="dl-box">
          <div class="dl-box-head"><span>${pkg.source === 'npm' ? 'npm' : 'PyPI'} 패키지 다운로드</span><span class="source-tag ${pkg.source === 'npm' ? 'is-npm' : 'is-pypi'}">${esc(pkg.source === 'npm' ? 'npm' : 'PyPI')}</span></div>
          <strong>${Number(pkg.total).toLocaleString('ko-KR')}</strong>
          <small><code>${esc(pkg.packageName)}</code> · ${esc(pkg.period || '최근 30일')}</small>
        </div>`
      : pkg && pkg.packageName
        ? `<div class="dl-box"><div class="dl-box-head"><span>패키지 다운로드</span><span class="source-tag">조회 불가</span></div><strong>—</strong><small>${esc(
            pkg.packageName
          )} · ${esc(pkg.note || '공개 집계 API 응답 없음')}</small></div>`
        : '';

  const releasesHtml = (data.releases || [])
    .slice(0, 6)
    .map(
      (release, index) => `<div class="release" data-release="${esc(release.tag)}">
        <div class="release-head">
          <span class="release-tag">${esc(release.tag)}</span>
          ${release.prerelease ? '<span class="pre-badge">pre</span>' : ''}
          <span class="release-total">↓ ${Number(release.total || 0).toLocaleString('ko-KR')}</span>
          <span class="release-date">${fmtStamp(release.publishedAt)}</span>
        </div>
        ${index === 0 ? assetRows(release.assets) : '<p class="no-assets">펼치려면 클릭</p>'}
      </div>`
    )
    .join('');

  el('drawerOwner').textContent = repo.fullName;
  el('drawerTitle').textContent = repo.name;
  el('drawerBody').innerHTML = `
    ${repo.description ? `<p class="drawer-desc">${esc(repo.description)}</p>` : ''}
    <div class="stat-grid">
      <div class="stat-cell"><span>스타</span><strong>${fmtCompact(repo.stars)}</strong></div>
      <div class="stat-cell"><span>포크</span><strong>${fmtCompact(repo.forks)}</strong></div>
      <div class="stat-cell"><span>열린 이슈</span><strong>${fmtCompact(repo.openIssues)}</strong></div>
      <div class="stat-cell"><span>언어</span><strong style="font-size:12.5px">${esc(repo.language || '—')}</strong></div>
      <div class="stat-cell"><span>라이선스</span><strong style="font-size:12.5px">${esc(
        (repo.license && (repo.license.spdxId || repo.license.key || repo.license.name)) || '—'
      )}</strong></div>
      <div class="stat-cell"><span>최근 푸시</span><strong style="font-size:12.5px">${fmtRelative(repo.pushedAt)}</strong></div>
    </div>
    ${dlBox}
    ${pkgBox}
    ${
      data.note
        ? `<p class="footnote" style="border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:var(--elev-2)">${esc(data.note)}</p>`
        : ''
    }
    <div class="section-title">최근 릴리즈 <span>수신 ${(data.releases || []).length}건</span></div>
    <div class="release-list">${
      releasesHtml ||
      `<p class="footnote">${
        unavailable ? '릴리즈 정보를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.' : '릴리즈가 없습니다.'
      }</p>`
    }</div>
    <div class="section-title">클론</div>
    <div class="clone-row">
      <code id="cloneCommand">${esc(data.cloneCommand || `git clone https://github.com/${repo.fullName}.git`)}</code>
      <button type="button" class="copy-btn" data-copy="${esc(data.cloneCommand || '')}">복사</button>
    </div>
    <div class="link-row">
      <a class="link-btn" href="${esc(repo.url)}" target="_blank" rel="noopener noreferrer">GitHub 원문 ↗</a>
      ${repo.homepage ? `<a class="link-btn" href="${esc(repo.homepage)}" target="_blank" rel="noopener noreferrer">홈페이지 ↗</a>` : ''}
      <button type="button" class="bookmark-btn${saved ? ' is-saved' : ''}" data-drawer-bookmark="${esc(repo.fullName)}"
        aria-pressed="${saved}" style="width:auto;padding:8px 12px;gap:7px;display:inline-flex;align-items:center;font-size:12.5px;font-weight:600">
        ${starIcon(saved)}<span>${saved ? '북마크됨' : '북마크'}</span>
      </button>
    </div>
    ${
      (repo.topics || []).length
        ? `<div class="section-title">토픽</div><div class="topic-cloud">${repo.topics
            .map((t) => `<span class="topic">#${esc(t)}</span>`)
            .join('')}</div>`
        : ''
    }
    <p class="footnote">수치 기준 ${fmtStamp(data.capturedAt)} KST · ${
      data.source === 'github-snapshot' ? '스냅샷 데이터' : 'GitHub 실시간 응답'
    }</p>
  `;

  // 첫 릴리즈 외에는 접힌 상태 → 클릭 시 에셋 목록 토글
  el('drawerBody').querySelectorAll('.release').forEach((node, index) => {
    node.querySelector('.release-head').addEventListener('click', () => {
      const release = (data.releases || [])[index];
      const holder = node.querySelector('.no-assets');
      if (node.querySelector('.asset-list')) {
        if (holder) return;
        node.querySelector('.asset-list').remove();
        const p = document.createElement('p');
        p.className = 'no-assets';
        p.textContent = '펼치려면 클릭';
        node.appendChild(p);
        return;
      }
      if (holder) holder.remove();
      node.insertAdjacentHTML('beforeend', assetRows(release.assets));
    });
  });
}

/* ---------------- 토스트 ---------------- */

let toastTimer = null;
function showToast(message) {
  const toast = el('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/* ---------------- 테마 ---------------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const toggle = el('themeToggle');
  toggle.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
  toggle.title = theme === 'light' ? '다크 모드로' : '라이트 모드로';
  try {
    localStorage.setItem(STORAGE.theme, theme);
  } catch (err) {
    /* 무시 */
  }
}

/* ---------------- 이벤트 ---------------- */

function bindEvents() {
  el('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
    showToast(next === 'light' ? '라이트 모드' : '다크 모드');
  });

  el('refreshBtn').addEventListener('click', () => {
    state.detailCache.clear();
    loadAll();
    showToast('새로고침했습니다');
  });

  el('retryBtn').addEventListener('click', () => loadAll());

  document.querySelectorAll('.view-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const view = tab.dataset.view;
      if (state.view === view) return;
      state.view = view;
      state.category = 'all';
      state.language = 'all';
      state.downloadSource = 'all';
      state.sort = VIEW_META[view].sort;
      document.querySelectorAll('.view-tab').forEach((other) => {
        const active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderAll();
    });
  });

  el('categoryChips').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-cat]');
    if (!chip) return;
    state.category = chip.dataset.cat;
    renderChips();
    renderSidebar();
    renderList();
  });

  el('languageChips').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-lang]');
    if (!chip) return;
    state.language = chip.dataset.lang;
    renderChips();
    renderList();
  });

  el('sourceChips').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-source]');
    if (!chip) return;
    state.downloadSource = chip.dataset.source;
    renderChips();
    renderList();
  });

  el('categorySummary').addEventListener('click', (event) => {
    const row = event.target.closest('[data-cat]');
    if (!row) return;
    state.category = row.dataset.cat;
    renderChips();
    renderSidebar();
    renderList();
  });

  el('sortSelect').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderList();
  });

  let searchTimer = null;
  el('searchInput').addEventListener('input', (event) => {
    state.query = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      renderList();
      renderChips();
    }, 90);
  });

  el('repoList').addEventListener('click', (event) => {
    const copyInstall = event.target.closest('[data-copy-install]');
    if (copyInstall) {
      event.stopPropagation();
      copyText(copyInstall.dataset.copyInstall).then((ok) =>
        showToast(ok ? '설치 명령을 복사했습니다' : '복사가 막혀 있습니다 — 명령을 직접 선택해 주세요')
      );
      return;
    }
    const openSkill = event.target.closest('[data-open-skill]');
    if (openSkill) {
      event.stopPropagation();
      openSkillDrawer(openSkill.dataset.openSkill);
      return;
    }
    const openSource = event.target.closest('[data-open-source]');
    if (openSource) {
      event.stopPropagation();
      openSkillDrawer(repoPseudoId(openSource.dataset.openSource));
      return;
    }
    const bookmark = event.target.closest('[data-bookmark]');
    if (bookmark) {
      event.stopPropagation();
      toggleBookmark(bookmark.dataset.bookmark);
      return;
    }
    const open = event.target.closest('[data-open]');
    if (open) {
      openDrawer(open.dataset.open);
      return;
    }
    const card = event.target.closest('[data-repo]');
    if (card) openDrawer(card.dataset.repo);
  });

  el('drawerRoot').addEventListener('click', (event) => {
    if (event.target.closest('[data-close-drawer]')) {
      closeDrawer();
      return;
    }
    const copyBtn = event.target.closest('[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy).then((ok) =>
        showToast(
          ok
            ? `${copyBtn.dataset.copyLabel || '클론 명령'}을 복사했습니다`
            : '복사가 막혀 있습니다 — 명령을 직접 선택해 주세요'
        )
      );
      return;
    }
    const drawerSource = event.target.closest('[data-open-source]');
    if (drawerSource) {
      openSkillDrawer(repoPseudoId(drawerSource.dataset.openSource));
      return;
    }
    const drawerBookmark = event.target.closest('[data-drawer-bookmark]');
    if (drawerBookmark) toggleBookmark(drawerBookmark.dataset.drawerBookmark);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !el('drawerRoot').hidden) {
      closeDrawer();
      return;
    }
    if (event.key === '/' && document.activeElement !== el('searchInput')) {
      event.preventDefault();
      el('searchInput').focus();
    }
  });
}

/* ---------------- 부팅 ---------------- */

function boot() {
  let theme = 'dark';
  try {
    const stored = localStorage.getItem(STORAGE.theme);
    if (stored === 'light' || stored === 'dark') theme = stored;
  } catch (err) {
    /* 무시 */
  }
  applyTheme(theme);
  state.bookmarks = readBookmarks();
  el('bookmarkCount').textContent = String(state.bookmarks.length);
  bindEvents();
  loadAll();
}

window.__githubRadar = state;
window.__radarBootAt = Date.now();
boot();
