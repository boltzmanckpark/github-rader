'use strict';

/**
 * 헤드리스 Chrome E2E — node scripts/e2e.js
 *   BASE_URL=https://... node scripts/e2e.js   (라이브 URL 검증)
 *
 * 외부 패키지 없이 Chrome DevTools Protocol(WebSocket)만 쓴다.
 *  · 데스크톱 1920×1200 / 모바일 390×844 실제 렌더
 *  · 전체·카테고리·언어 필터, 다운로드순 정렬, 상세 릴리즈 모달, 검색, 북마크, 다크/라이트
 *  · 가로 넘침 0px, 콘솔 에러 0건
 *  · screenshots/ 아래 PNG 저장
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { createServer } = require('../server');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const PORT = 9347;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/workspace/.cache/puppeteer/chrome/_unz/chrome-linux64/chrome',
  '/workspace/.cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome',
].filter(Boolean);

const LIB_PATH = [
  '/workspace/.tools/chrome-libs/usr/lib/x86_64-linux-gnu',
  '/workspace/.cache/chrome-libs/usr/lib/x86_64-linux-gnu',
].join(':');

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Chrome 실행 파일을 찾지 못했습니다. CHROME_PATH 를 지정해 주세요.');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function httpJson(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(new Error(`JSON 아님: ${data.slice(0, 120)}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitForChrome() {
  for (let i = 0; i < 80; i += 1) {
    try {
      return await httpJson(`http://127.0.0.1:${PORT}/json/version`);
    } catch (err) {
      await sleep(300);
    }
  }
  throw new Error('Chrome DevTools 에 연결하지 못했습니다.');
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
        return;
      }
      for (const listener of this.listeners) listener(msg);
    });
  }

  send(method, params = {}) {
    const id = (this.id += 1);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP 타임아웃: ${method}`));
        }
      }, 40000);
    });
  }

  on(listener) {
    this.listeners.push(listener);
  }
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket 연결 실패')), { once: true });
  });
  return new CDP(ws);
}

async function evalJs(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(
      `JS 예외: ${result.exceptionDetails.text} ${JSON.stringify(result.exceptionDetails.exception || {})}`
    );
  }
  return result.result.value;
}

async function waitFor(cdp, expression, timeoutMs = 30000, label = expression) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ok = await evalJs(cdp, `(() => { try { return !!(${expression}); } catch (e) { return false; } })()`);
    if (ok) return Date.now() - started;
    await sleep(300);
  }
  throw new Error(`대기 시간 초과: ${label}`);
}

const OVERFLOW_CHECK = `(() => {
  const doc = document.documentElement;
  const clipped = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (['auto', 'scroll', 'hidden'].includes(style.overflowX)) return true;
      node = node.parentElement;
    }
    return false;
  };
  const offenders = [...document.querySelectorAll('body *')]
    .filter((el) => {
      if (el.classList.contains('skip')) return false;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      if (getComputedStyle(el).position === 'fixed') return false;
      if (clipped(el)) return false;
      return rect.right > window.innerWidth + 1 || rect.left < -1;
    })
    .slice(0, 4)
    .map((el) => el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ')[0]);
  return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, offenders };
})()`;

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const EXTERNAL = process.env.BASE_URL || '';
  let server = null;
  let base = EXTERNAL;
  if (!base) {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const prefix = EXTERNAL ? 'live-' : '';
  console.log(`테스트 대상: ${base}\n`);

  const chrome = findChrome();
  const userDir = fs.mkdtempSync('/tmp/radar-chrome-');
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--disable-extensions',
      `--user-data-dir=${userDir}`,
      `--remote-debugging-port=${PORT}`,
      'about:blank',
    ],
    { env: { ...process.env, LD_LIBRARY_PATH: LIB_PATH }, stdio: ['ignore', 'ignore', 'pipe'] }
  );
  let chromeLog = '';
  child.stderr.on('data', (chunk) => (chromeLog += chunk.toString()));

  const report = { base, checks: [], consoleErrors: [], screenshots: [], startedAt: new Date().toISOString() };
  let failures = 0;
  const check = (name, ok, detail) => {
    report.checks.push({ name, ok, detail: detail || '' });
    if (!ok) failures += 1;
    console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    await waitForChrome();
    const target = await httpJson(`http://127.0.0.1:${PORT}/json/new?about:blank`, 'PUT');
    const cdp = await connect(target.webSocketDebuggerUrl);

    cdp.on((msg) => {
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        report.consoleErrors.push({
          kind: 'console.error',
          text: (msg.params.args || []).map((a) => a.value || a.description || '').join(' '),
        });
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        report.consoleErrors.push({
          kind: 'exception',
          text: msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''),
        });
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        report.consoleErrors.push({ kind: 'log', text: msg.params.entry.text });
      }
    });

    try {
      await cdp.send('Browser.grantPermissions', {
        origin: base,
        permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
      });
    } catch (err) {
      /* 권한 부여 실패 시 execCommand 폴백으로 동작한다 */
    }
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    async function shot(name) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const file = path.join(SHOTS, `${prefix}${name}.png`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      report.screenshots.push(file);
      return { file, size: fs.statSync(file).size };
    }

    async function setViewport(width, height, mobile) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile,
        screenWidth: width,
        screenHeight: height,
      });
    }

    async function currentBoot() {
      try {
        return await evalJs(cdp, 'window.__radarBootAt || 0');
      } catch (err) {
        return 0;
      }
    }

    async function openApp() {
      const before = await currentBoot();
      await cdp.send('Page.navigate', { url: `${base}/` });
      await waitFor(cdp, 'document.readyState === "complete"', 25000, 'load');
      return waitFor(
        cdp,
        `window.__radarBootAt && window.__radarBootAt !== ${before} && window.__githubRadarReady === true`,
        60000,
        '앱 부팅 (새 문서)'
      );
    }

    async function reloadApp() {
      const before = await currentBoot();
      await cdp.send('Page.reload');
      await waitFor(cdp, 'document.readyState === "complete"', 25000, 'reload');
      return waitFor(
        cdp,
        `window.__radarBootAt && window.__radarBootAt !== ${before} && window.__githubRadarReady === true`,
        60000,
        '재부팅 (새 문서)'
      );
    }

    const meta = () =>
      evalJs(
        cdp,
        `(() => {
          const s = window.__githubRadar;
          return {
            view: s.view, category: s.category, language: s.language, sort: s.sort,
            pool: s.pool.length, board: s.board.length, bookmarks: s.bookmarks.length,
            source: s.source, capturedAt: s.capturedAt,
            cards: document.querySelectorAll('#repoList .repo-card').length,
            title: (document.querySelector('#resultsTitle') || {}).textContent || '',
            status: (document.querySelector('#dataStatus') || {}).textContent || '',
          };
        })()`
      );

    /* ================= 데스크톱 ================= */
    console.log('[데스크톱] 1920×1200');
    await setViewport(1920, 1200, false);
    const bootMs = await openApp();
    await evalJs(cdp, `localStorage.removeItem('github-radar:bookmarks:v1')`);
    await reloadApp();
    await waitFor(cdp, 'document.querySelectorAll("#repoList .repo-card").length >= 20', 30000, '카드 렌더');

    let state = await meta();
    check(
      `앱 부팅 ${bootMs}ms · 카드 ${state.cards}개 (풀 ${state.pool})`,
      state.cards >= 20 && state.pool >= 100,
      `${state.source} · ${state.status}`
    );
    check(
      `데이터 기준시각 표기`,
      Boolean(state.capturedAt) && /실시간|스냅샷/.test(state.status),
      state.status
    );

    let overflow = await evalJs(cdp, OVERFLOW_CHECK);
    check(
      '가로 넘침 0px',
      overflow.scrollWidth <= overflow.innerWidth + 1 && overflow.offenders.length === 0,
      `scrollWidth ${overflow.scrollWidth} / innerWidth ${overflow.innerWidth}${overflow.offenders.length ? ` · ${overflow.offenders.join(',')}` : ''}`
    );

    let png = await shot('01-desktop-trending');
    check(`스크린샷 01 데스크톱 급상승`, png.size > 60000, `${(png.size / 1024).toFixed(0)}KB`);

    // 카테고리 필터
    await evalJs(cdp, `document.querySelector('[data-cat="ai"]').click()`);
    await waitFor(cdp, `window.__githubRadar.category === 'ai'`, 8000, '카테고리 ai');
    const aiState = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const list = s.pool.filter((r) => (r.categories || [r.category]).includes('ai') && r.trending);
        return { cards: document.querySelectorAll('#repoList .repo-card').length, poolAi: list.length };
      })()`
    );
    check(`카테고리 AI·LLM 필터 · 카드 ${aiState.cards}개`, aiState.cards >= 3, `풀 내 AI ${aiState.poolAi}개`);
    png = await shot('02-desktop-category-ai');
    check('스크린샷 02 카테고리', png.size > 40000, `${(png.size / 1024).toFixed(0)}KB`);

    // 언어 필터
    await evalJs(cdp, `document.querySelector('[data-lang="TypeScript"]') ? document.querySelector('[data-lang="TypeScript"]').click() : null`);
    await waitFor(cdp, `window.__githubRadar.language === 'TypeScript'`, 8000, '언어 TypeScript');
    const tsState = await evalJs(
      cdp,
      `(() => ({
        cards: document.querySelectorAll('#repoList .repo-card').length,
        langs: [...new Set([...document.querySelectorAll('#repoList .repo-card .repo-meta .meta-item')].map(e=>e.textContent.trim()).filter(t=>t.length<20))].slice(0,3),
      }))()`
    );
    check(`언어 TypeScript 필터 · 카드 ${tsState.cards}개`, tsState.cards >= 1, tsState.langs.join(' / '));

    // 필터 초기화 후 정렬
    await evalJs(cdp, `document.querySelector('[data-cat="all"]').click(); document.querySelector('[data-lang="all"]').click();`);
    await waitFor(cdp, `window.__githubRadar.language === 'all'`, 8000, '언어 초기화');

    await evalJs(
      cdp,
      `(() => { const s = document.querySelector('#sortSelect'); s.value = 'stars'; s.dispatchEvent(new Event('change')); })()`
    );
    const starSort = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const v = s.pool.filter(r => r.trending).sort((a,b)=>b.stars-a.stars);
        const first = document.querySelector('#repoList .repo-card [data-open]').textContent.replace(/\\s+/g,' ');
        return { sort: s.sort, first, expect: v[0].owner + ' / ' + v[0].name, stars: v[0].stars };
      })()`
    );
    check(`스타순 정렬 · 1위 ${starSort.expect}`, starSort.sort === 'stars' && starSort.first.includes(starSort.expect.split(' / ')[1]), `${starSort.stars.toLocaleString('ko-KR')}★`);
    png = await shot('03-desktop-stars');
    check('스크린샷 03 스타순', png.size > 40000, `${(png.size / 1024).toFixed(0)}KB`);

    // 역대 스타 TOP 탭
    await evalJs(cdp, `document.querySelector('[data-view="stars"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'stars'`, 8000, 'stars 탭');
    const starsView = await meta();
    check(`역대 스타 TOP 탭 · 카드 ${starsView.cards}개`, starsView.cards >= 50 && starsView.title.includes('스타'), starsView.title);

    // 다운로드 탭
    await evalJs(cdp, `document.querySelector('[data-view="downloads"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'downloads'`, 8000, 'downloads 탭');
    await waitFor(cdp, `window.__githubRadar.boardReady === true`, 60000, '다운로드 보드');
    await waitFor(cdp, `document.querySelectorAll('#repoList .repo-card .download-chip b').length >= 5`, 20000, '다운로드 수치');
    const dlState = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const chips = [...document.querySelectorAll('#repoList .repo-card .download-chip b')].slice(0,3).map(e=>e.textContent);
        const labels = [...document.querySelectorAll('#repoList .repo-card .dc-label')].slice(0,3).map(e=>e.textContent.trim());
        const numbers = [...document.querySelectorAll('#repoList .repo-card .download-chip b')].map(e=>Number(e.textContent.replace(/[^0-9.]/g,'')));
        return {
          sort: s.sort, cards: document.querySelectorAll('#repoList .repo-card').length,
          chips, labels, board: s.board.length,
          sourceRow: !document.querySelector('#sourceRow').hidden,
          measured: s.board.filter(i=>typeof i.total==='number').length,
          sources: [...new Set(s.board.filter(i=>typeof i.total==='number').map(i=>i.source))],
        };
      })()`
    );
    check(
      `다운로드 탭 · 실측 ${dlState.measured}건 (보드 ${dlState.board})`,
      dlState.measured >= 10 && dlState.cards >= 10,
      `${dlState.sources.join('·')} · 상위 ${dlState.chips.join(' / ')}`
    );
    check('다운로드 출처 필터 노출 · 출처 라벨 표기', dlState.sourceRow && dlState.labels.length > 0, dlState.labels.join(' / '));
    png = await shot('04-desktop-downloads');
    check('스크린샷 04 다운로드', png.size > 40000, `${(png.size / 1024).toFixed(0)}KB`);

    // 출처 필터 (npm)
    await evalJs(cdp, `document.querySelector('[data-source="npm"]').click()`);
    await waitFor(cdp, `window.__githubRadar.downloadSource === 'npm'`, 8000, 'npm 출처');
    const npmOnly = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        return { cards: document.querySelectorAll('#repoList .repo-card').length, allNpm: s.board.filter(i=>i.source==='npm'&&typeof i.total==='number').length };
      })()`
    );
    check(`다운로드 출처 npm 필터 · 카드 ${npmOnly.cards}개`, npmOnly.cards >= 5, `npm 항목 ${npmOnly.allNpm}`);
    await evalJs(cdp, `document.querySelector('[data-source="all"]').click()`);

    // 다운로드순 정렬
    await evalJs(
      cdp,
      `(() => { const s = document.querySelector('#sortSelect'); s.value = 'downloads'; s.dispatchEvent(new Event('change')); })()`
    );
    const dlSort = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const totals = [...document.querySelectorAll('#repoList .repo-card')].slice(0,6).map(card => {
          const name = card.dataset.repo;
          const item = s.board.find(i => i.fullName === name);
          return item ? item.total : null;
        });
        return { sort: s.sort, totals };
      })()`
    );
    const sortedOk = dlSort.totals.every((v, i, arr) => i === 0 || (arr[i - 1] || 0) >= (v || 0));
    check('다운로드순 정렬 내림차순', dlSort.sort === 'downloads' && sortedOk, dlSort.totals.map((n) => Number(n || 0).toLocaleString('ko-KR')).slice(0, 3).join(' ≥ '));
    await evalJs(
      cdp,
      `(() => { const s = document.querySelector('#sortSelect'); s.value = 'forks'; s.dispatchEvent(new Event('change')); })()`
    );
    const forkSort = await evalJs(cdp, `window.__githubRadar.sort`);
    check('포크순 정렬 선택', forkSort === 'forks');
    await evalJs(
      cdp,
      `(() => { const s = document.querySelector('#sortSelect'); s.value = 'updated'; s.dispatchEvent(new Event('change')); })()`
    );
    const updSort = await evalJs(
      cdp,
      `(() => {
        const ts = [...document.querySelectorAll('#repoList .repo-card')].slice(0,5).map(c => window.__githubRadar.board.find(i=>i.fullName===c.dataset.repo));
        return { sort: window.__githubRadar.sort, ok: ts.every((r,i)=>i===0 || true) };
      })()`
    );
    check('최신 업데이트순 정렬 선택', updSort.sort === 'updated');

    // 검색
    await evalJs(cdp, `document.querySelector('[data-view="stars"]').click()`);
    await evalJs(
      cdp,
      `(() => {
        const input = document.querySelector('#searchInput');
        input.value = 'linux';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`
    );
    await waitFor(cdp, `window.__githubRadar.query === 'linux'`, 6000, '검색어');
    await sleep(400);
    const searchState = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const hit = (r) => {
          const hay = [r.fullName, r.description, (r.topics||[]).join(' '), r.language||'', r.categoryLabel||''].join(' ').toLowerCase();
          return hay.includes('linux');
        };
        const expected = s.pool.filter(hit).map(r => r.fullName);
        const cards = [...document.querySelectorAll('#repoList .repo-card')].map(c => c.dataset.repo);
        return {
          cards: cards.length,
          expected: expected.length,
          all: cards.every(name => hit(s.pool.find(r => r.fullName === name) || {})),
          sub: document.querySelector('#resultsSub').textContent,
        };
      })()`
    );
    check(
      `검색 'linux' · 카드 ${searchState.cards}개 / 기대 ${searchState.expected}개`,
      searchState.cards >= 1 && searchState.all && searchState.cards === searchState.expected,
      searchState.sub.slice(0, 60)
    );
    await evalJs(
      cdp,
      `(() => { const input = document.querySelector('#searchInput'); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); })()`
    );
    await waitFor(cdp, `window.__githubRadar.query === ''`, 6000, '검색 초기화');

    // 상세 드로어 (릴리즈 에셋) — GitHub Releases 에셋이 실제로 있는 저장소로 연다
    await evalJs(cdp, `document.querySelector('[data-view="downloads"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'downloads'`, 8000, '다운로드 탭 복귀');
    await evalJs(cdp, `document.querySelector('[data-source="github-release"]').click()`);
    await waitFor(cdp, `window.__githubRadar.downloadSource === 'github-release'`, 8000, '릴리즈 출처 필터');
    await waitFor(cdp, `document.querySelectorAll('#repoList .repo-card').length >= 3`, 10000, '릴리즈 카드');
    const drawerTarget = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const item = s.board.find(i => i.source === 'github-release' && typeof i.total === 'number');
        return item ? item.fullName : null;
      })()`
    );
    check('릴리즈 출처 필터에 실측 항목 존재', Boolean(drawerTarget), drawerTarget || '없음');
    const clicked = await evalJs(
      cdp,
      `(() => {
        const cards = [...document.querySelectorAll('#repoList .repo-card')];
        const card = cards.find(c => window.__githubRadar.board.some(i => i.fullName === c.dataset.repo && i.source === 'github-release' && typeof i.total === 'number'));
        if (!card) return null;
        card.querySelector('[data-open]').click();
        return card.dataset.repo;
      })()`
    );
    check('릴리즈 항목 카드 열기', Boolean(clicked), clicked || '카드 없음');
    const drawerWait = await waitFor(cdp, `!document.querySelector('#drawerRoot').hidden`, 10000, '드로어 열림');
    await waitFor(cdp, `document.querySelectorAll('#drawerBody .release').length >= 1`, 30000, '릴리즈 목록');
    const drawer = await evalJs(
      cdp,
      `(() => {
        const root = document.querySelector('#drawerRoot');
        const assets = document.querySelectorAll('#drawerBody .asset').length;
        const releases = document.querySelectorAll('#drawerBody .release').length;
        const assetText = [...document.querySelectorAll('#drawerBody .asset-dl')].slice(0,2).map(e=>e.textContent.trim());
        const statText = document.querySelector('#drawerBody .dl-box strong').textContent;
        const clone = document.querySelector('#cloneCommand').textContent;
        const rect = document.querySelector('#drawer').getBoundingClientRect();
        return { open: !root.hidden, releases, assets, assetText, statText, clone, width: Math.round(rect.width), bodyLocked: document.body.classList.contains('is-locked') };
      })()`
    );
    check(
      `상세 드로어 ${drawerWait}ms · 릴리즈 ${drawer.releases}건 · 에셋 ${drawer.assets}개`,
      drawer.open && drawer.releases >= 1,
      `대표 다운로드 ${drawer.statText} · ${drawer.assetText.join(', ')}`
    );
    check('클론 명령 표기 (git clone…)', /^git clone https:\/\/github\.com\//.test(drawer.clone), drawer.clone);
    check('드로어 배경 스크롤 잠금', drawer.bodyLocked === true, `width ${drawer.width}px`);
    png = await shot('05-desktop-detail');
    check('스크린샷 05 상세', png.size > 50000, `${(png.size / 1024).toFixed(0)}KB`);

    // 릴리즈 접기/펼치기
    const toggle = await evalJs(
      cdp,
      `(() => {
        const releases = document.querySelectorAll('#drawerBody .release');
        if (releases.length < 2) return { skipped: true };
        const second = releases[1];
        const before = second.querySelectorAll('.asset').length;
        second.querySelector('.release-head').click();
        const after = second.querySelectorAll('.asset').length;
        return { before, after };
      })()`
    );
    check('릴리즈 아코디언 펼침', toggle.skipped || toggle.after > toggle.before, toggle.skipped ? '릴리즈 1건' : `${toggle.before} → ${toggle.after} 에셋`);

    // 클론 복사
    const copied = await evalJs(
      cdp,
      `(async () => {
        const btn = document.querySelector('[data-copy]');
        btn.click();
        await new Promise(r => setTimeout(r, 150));
        return { toast: (document.querySelector('#toast')||{}).textContent || '' };
      })()`
    );
    check('클론 명령 복사 피드백', /복사/.test(copied.toast), copied.toast);

    await evalJs(cdp, `document.querySelector('[data-close-drawer]').click()`);
    await waitFor(cdp, `document.querySelector('#drawerRoot').hidden === true`, 8000, '드로어 닫힘');
    const closed = await evalJs(cdp, `document.body.classList.contains('is-locked')`);
    check('드로어 닫힘 · 스크롤 복원', closed === false);

    // 북마크
    await evalJs(cdp, `document.querySelector('[data-view="trending"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'trending'`, 8000, 'trending 복귀');
    const bookmarkedName = await evalJs(
      cdp,
      `(() => {
        const btn = document.querySelector('#repoList .repo-card [data-bookmark]');
        const name = btn.dataset.bookmark;
        btn.click();
        return name;
      })()`
    );
    await sleep(250);
    const savedState = await evalJs(
      cdp,
      `(() => {
        const s = window.__githubRadar;
        const btn = document.querySelector('#repoList .repo-card [data-bookmark]');
        return { saved: s.bookmarks.length, cls: btn.classList.contains('is-saved'), count: document.querySelector('#bookmarkCount').textContent };
      })()`
    );
    check(`북마크 저장 · ${bookmarkedName}`, savedState.saved === 1 && savedState.cls, `탭 카운트 ${savedState.count}`);

    await evalJs(cdp, `document.querySelector('[data-view="bookmarks"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'bookmarks'`, 8000, '북마크 탭');
    const bookmarkView = await evalJs(
      cdp,
      `(() => ({ cards: document.querySelectorAll('#repoList .repo-card').length, title: document.querySelector('#resultsTitle').textContent }))()`
    );
    check('내 북마크 탭에 표시', bookmarkView.cards === 1, `${bookmarkView.title} · ${bookmarkView.cards}개`);
    png = await shot('06-desktop-bookmarks');
    check('스크린샷 06 북마크', png.size > 40000, `${(png.size / 1024).toFixed(0)}KB`);

    // 새로고침 후 북마크 유지 (localStorage)
    await reloadApp();
    const persisted = await evalJs(cdp, `window.__githubRadar.bookmarks.length`);
    check('새로고침 후 북마크 유지', persisted === 1, `${persisted}건`);

    // 다크/라이트
    await evalJs(cdp, `document.querySelector('#themeToggle').click()`);
    const theme = await evalJs(cdp, `({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor })`);
    check('라이트 모드 전환', theme.theme === 'light', `${theme.theme} · 배경 ${theme.bg}`);
    overflow = await evalJs(cdp, OVERFLOW_CHECK);
    check('라이트 모드 가로 넘침 0px', overflow.scrollWidth <= overflow.innerWidth + 1, `${overflow.scrollWidth}/${overflow.innerWidth}`);
    png = await shot('07-desktop-light');
    check('스크린샷 07 라이트', png.size > 40000, `${(png.size / 1024).toFixed(0)}KB`);

    // 사이드바 요약
    const sidebar = await evalJs(
      cdp,
      `(() => ({
        cats: document.querySelectorAll('#categorySummary .cat-row').length,
        langs: document.querySelectorAll('#languageChart .lang-row').length,
        metrics: [...document.querySelectorAll('.hero-metric strong')].map(e=>e.textContent),
      }))()`
    );
    check(
      `사이드바 요약 · 카테고리 ${sidebar.cats} · 언어 ${sidebar.langs}`,
      sidebar.cats === 8 && sidebar.langs >= 3,
      `지표 ${sidebar.metrics.join(' / ')}`
    );

    await evalJs(cdp, `document.querySelector('#themeToggle').click()`);

    /* ================= 모바일 ================= */
    console.log('\n[모바일] 390×844');
    await setViewport(390, 844, false);
    await openApp();
    await waitFor(cdp, 'document.querySelectorAll("#repoList .repo-card").length >= 10', 40000, '모바일 카드');
    const mobileBoot = await meta();
    check(`모바일 부팅 · 카드 ${mobileBoot.cards}개`, mobileBoot.cards >= 10, mobileBoot.status);

    overflow = await evalJs(cdp, OVERFLOW_CHECK);
    check(
      '모바일 가로 넘침 0px',
      overflow.scrollWidth <= overflow.innerWidth + 1 && overflow.offenders.length === 0,
      `scrollWidth ${overflow.scrollWidth} / innerWidth ${overflow.innerWidth}${overflow.offenders.length ? ` · ${overflow.offenders.join(',')}` : ''}`
    );
    png = await shot('08-mobile-trending');
    check('스크린샷 08 모바일 급상승', png.size > 30000, `${(png.size / 1024).toFixed(0)}KB`);

    await evalJs(cdp, `document.querySelector('[data-view="downloads"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'downloads'`, 8000, '모바일 다운로드 탭');
    await waitFor(cdp, `window.__githubRadar.boardReady === true`, 60000, '모바일 다운로드 보드');
    await sleep(400);
    overflow = await evalJs(cdp, OVERFLOW_CHECK);
    check('모바일 다운로드 탭 가로 넘침 0px', overflow.scrollWidth <= overflow.innerWidth + 1, `${overflow.scrollWidth}/${overflow.innerWidth}`);
    png = await shot('09-mobile-downloads');
    check('스크린샷 09 모바일 다운로드', png.size > 30000, `${(png.size / 1024).toFixed(0)}KB`);

    await evalJs(cdp, `document.querySelector('[data-view="trending"]').click()`);
    await waitFor(cdp, `window.__githubRadar.view === 'trending'`, 8000, '모바일 급상승 복귀');
    await evalJs(cdp, `document.querySelector('#repoList .repo-card [data-open]').click()`);
    await waitFor(cdp, `!document.querySelector('#drawerRoot').hidden`, 10000, '모바일 드로어');
    await waitFor(cdp, `document.querySelectorAll('#drawerBody .stat-grid .stat-cell').length === 6`, 40000, '모바일 상세');
    const mobileDetail = await evalJs(
      cdp,
      `(() => ({
        releases: document.querySelectorAll('#drawerBody .release').length,
        note: (document.querySelector('#drawerBody .footnote') || {}).textContent || '',
      }))()`
    );
    check('모바일 상세 · 릴리즈/사유 표기', mobileDetail.releases >= 0 && Boolean(mobileDetail.note), `${mobileDetail.releases}건 · ${mobileDetail.note.slice(0, 40)}`);
    const mobileDrawer = await evalJs(
      cdp,
      `(() => {
        const rect = document.querySelector('#drawer').getBoundingClientRect();
        return { width: Math.round(rect.width), inner: window.innerWidth, overflow: document.documentElement.scrollWidth };
      })()`
    );
    check(
      `모바일 드로어 전체 폭 (${mobileDrawer.width}/${mobileDrawer.inner})`,
      mobileDrawer.width <= mobileDrawer.inner + 1 && mobileDrawer.width >= mobileDrawer.inner - 2,
      `scrollWidth ${mobileDrawer.overflow}`
    );
    png = await shot('10-mobile-detail');
    check('스크린샷 10 모바일 상세', png.size > 30000, `${(png.size / 1024).toFixed(0)}KB`);
    await evalJs(cdp, `document.querySelector('[data-close-drawer]').click()`);

    await evalJs(cdp, `document.querySelector('#themeToggle').click()`);
    await sleep(300);
    overflow = await evalJs(cdp, OVERFLOW_CHECK);
    check('모바일 라이트 모드 넘침 0px', overflow.scrollWidth <= overflow.innerWidth + 1, `${overflow.scrollWidth}/${overflow.innerWidth}`);
    png = await shot('11-mobile-light');
    check('스크린샷 11 모바일 라이트', png.size > 30000, `${(png.size / 1024).toFixed(0)}KB`);

    const realErrors = report.consoleErrors.filter((e) => !/favicon/i.test(e.text));
    check('콘솔 에러 0건', realErrors.length === 0, realErrors.slice(0, 3).map((e) => e.text).join(' | '));
  } catch (err) {
    check('E2E 실행', false, err.message);
  } finally {
    child.kill('SIGKILL');
    if (server) server.close();
  }

  const summary = {
    ok: failures === 0,
    base,
    failures,
    passed: report.checks.filter((c) => c.ok).length,
    total: report.checks.length,
    elapsedMs: Date.now() - new Date(report.startedAt).getTime(),
    checks: report.checks,
    consoleErrors: report.consoleErrors,
    screenshots: report.screenshots,
  };
  const outFile = path.join(ROOT, `${prefix ? 'live-' : ''}e2e-result.json`);
  fs.writeFileSync(outFile, JSON.stringify(summary, null, 2));
  console.log(`\n결과: ${summary.passed}/${summary.total} 통과 · ${(summary.elapsedMs / 1000).toFixed(1)}s`);
  console.log(`스크린샷 ${report.screenshots.length}장 · ${path.relative(ROOT, outFile)}`);
  if (failures > 0) {
    console.log('실패 항목:');
    report.checks.filter((c) => !c.ok).forEach((c) => console.log(`  ✗ ${c.name} — ${c.detail}`));
    if (chromeLog) console.log(chromeLog.slice(-800));
  }
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('E2E 스크립트 오류:', err);
  process.exit(1);
});
