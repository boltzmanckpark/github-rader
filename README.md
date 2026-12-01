# GitHub Radar — 오픈소스 트렌드 레이더

매일 아침 개발자가 3초 안에 훑는 **오픈소스 트렌드 포털**. GitHub 공개 API 의 실데이터(스타·포크·토픽·릴리즈 에셋 다운로드 수)와 **skills.sh 리더보드의 실제 설치 수(오픈 에이전트 스킬 생태계)** 를 한 화면에 모으고, 없는 값은 **없는 채로** 표기한다. 외부 npm 패키지 0개, 순수 HTML/CSS/ES Modules + Vercel 서버리스.

---

## 1. BM — 무엇을 벤치마킹했고 무엇이 다른가

| 서비스 | 강점 | 아쉬운 점 | 이 앱의 선택 |
| --- | --- | --- | --- |
| **GitHub Trending** (github.com/trending) | 매일 갱신되는 사실상 표준, 문장형 설명 | 언어/기간 필터만 있고 카테고리·다운로드·북마크가 없음. API 도 없음 | 트렌드의 ‘최근 생성·활동’ 관점은 그대로, 여기에 카테고리·언어·정렬·북마크·상세 드로어를 붙임 |
| **OSS Insight** (ossinsight.io) | 방대한 분석(기여자·이슈·PR·지역) | 무겁고 대시보드가 많아 ‘오늘 뭘 볼까’에 답하기까지 클릭이 필요 | 하루 1회 훑는 용도에 맞춰 **4개 뷰 · 1스크롤** 로 축약 |
| **Trendshift** (trendshift.io) | 스타 증가량 추적, 트렌드 큐레이션 | 증가량은 유료/비공개 데이터에 기대고, 릴리즈 바이너리 다운로드는 다루지 않음 | 공개 API 로 확인 가능한 값만 사용. 어떤 값이 추정인지 화면에 명시 |
| **awesome 리스트 / 뉴스레터** | 큐레이션이 좋음 | 갱신이 사람 손에 달림 | 자동 수집 + 정렬로 대체 |

**포지셔닝:** “스타만 세는 목록”이 아니라 **스타 · 릴리즈 다운로드 · 최근 활동 · 에이전트 스킬 설치 수**를 한 카드에 놓고, `지금 급상승 / 역대 스타 TOP / 릴리즈 다운로드 / 인기 Skills / 내 북마크` 다섯 개의 뷰로만 오늘의 후보를 좁힌다.

### 5개 뷰

| 뷰 | 정의 | 정렬 기본값 |
| --- | --- | --- |
| 🔥 지금 급상승 | 최근 180일 내 생성 **또는** 7일 내 푸시된 저장소. `누적 스타 ÷ 경과일` 에 활동도 가중치를 곱한 추정 점수 | 급상승순 |
| ⭐ 역대 스타 TOP | 수집 풀 전체 | 스타순 |
| ⬇️ 릴리즈 다운로드 | 최신 릴리즈 에셋 · npm · PyPI 실측 다운로드가 있는 저장소 | 다운로드순 |
| 🧩 인기 Skills | skills.sh 리더보드의 스킬(실제 누적 설치 수) + 그 스킬들의 GitHub 저장소 실측. awesome 큐레이션 저장소·GitHub 토픽(`agent-skills`·`claude-skills`) 결과 보강 | 설치순 |
| 🔖 내 북마크 | localStorage 에 저장(서버 전송 없음) | 스타순 |

### 공통 필터

- 카테고리 8종: 전체 · 🤖 AI·LLM · 🌐 웹·프론트엔드 · ⚙️ 백엔드·인프라 · 🛠️ CLI·개발도구 · 📊 데이터·ML · 📱 모바일·게임 · 🔒 보안·네트워크
- 인기 Skills 전용 분류 9종: 전체 · 🏅 공식·큐레이션 · 🛠️ 개발·코딩 · 🌐 브라우저·자동화 · 🎨 디자인·프론트 · 📄 문서·오피스 · 🤖 에이전트·워크플로우 · 📊 데이터·DB · 🧪 기타·실험
- 언어 칩: All, TypeScript, Python, Rust, Go, JavaScript, C++, Java … (풀에 있는 언어를 개수와 함께)
- 정렬: 급상승순 · 스타순 · 다운로드순 · 포크순 · 최신 업데이트순
- 인기 Skills 정렬: 설치순 · 주간 설치순 · 스타순 · 최근 업데이트순
- 검색: 저장소명·설명·토픽·언어 (불러온 풀 안에서 즉시). Skills 뷰는 스킬명·저장소·설명에서 찾는다
- 다운로드 뷰 전용: 출처 필터(전체 / GitHub 릴리즈 / npm / PyPI)

---

## 2. 데이터 정직성 (이 앱의 핵심 규칙)

| 수치 | 출처 | 표기 |
| --- | --- | --- |
| 스타 · 포크 · 토픽 · 라이선스 · 최근 푸시 | `api.github.com/search/repositories` | 그대로 |
| 릴리즈 다운로드 | `repos/{owner}/{repo}/releases` 의 에셋 `download_count` 합계 | 최신 릴리즈(에셋이 있는 최신) 기준, 태그 표기. 상세에서는 버전별 에셋 목록 |
| npm 다운로드 | `api.npmjs.org/downloads/point/last-month/{pkg}` | “최근 30일” |
| PyPI 다운로드 | `pypistats.org/api/packages/{pkg}/recent` | “최근 30일” |
| 스킬 설치 수 · 주간 설치 추이 | `skills.sh` 공개 리더보드(홈에 실려 오는 서버 페이로드) — skills CLI 익명 텔레메트리 집계 | **“skills.sh” 배지** + 기준시각. 공개 API(`/api/v1`)는 Vercel OIDC 토큰이 필요해 익명 서버리스에서는 쓸 수 없어 페이지 페이로드를 읽는다(robots.txt `Allow: /`) |
| 스킬 분류 · 요약 · 보안 감사 · 첫 등장 | `skills.sh/<owner>/<repo>/<skill>` 공개 페이지 | 상세 드로어에 표기. 상위 160개 스킬은 빌드 때 수집해 스냅샷에 넣는다 |
| API 한도 초과 시 | 빌드 시점에 실제 API 로 수집한 `data/snapshot.js` · `data/skills-snapshot.js` | **“스냅샷 · 12. 01. 08:24”** 배지 + 상단 안내문 |
| 값이 없을 때 | — | `릴리즈 에셋 없음` / `집계 없음` / `조회 불가`. **추정해서 채우지 않는다** |

- 저장소↔패키지 매칭은 **명시적 화이트리스트**(`lib/downloads.js` 의 `NPM_MAP`·`PYPI_MAP`)만 사용한다. 이름이 같다는 이유로 자동 매칭하지 않는다. 저장소가 개명된 경우(`facebook/react` → `react/react`)는 코어 API 단건 조회로 정식 이름을 확인해 표기한다.
- npm 다운로드는 **벌크 조회**(`/downloads/point/last-month/a,b,c`)로 묶어 호출한다(개별 26회 호출 시 npm 이 429 를 준다). 스코프 패키지(`@angular/core`)만 개별 조회.
- 최신 릴리즈에 에셋이 없으면(vscode 처럼 바이너리를 따로 배포하는 경우) **에셋이 있는 가장 최근 릴리즈**를 골라 태그를 함께 보여주고, 그 사실을 문장으로 알린다.
- GitHub 공개 API 는 **스타 이력(증가량)** 을 주지 않는다. 그래서 ‘급상승’은 스타 이력이 아니라 `누적 스타 ÷ 경과일` 에 최근 활동 가중치를 준 **추정 순위**이며, 화면 부제와 툴팁, 사이드바 각주에 명시했다.

---

## 3. API

### `GET /api/repos`
저장소 풀(기본 240~280개). `Cache-Control: s-maxage=240`.

```json
{
  "ok": true,
  "source": "github-live | github-snapshot",
  "capturedAt": "2026-12-01T08:36:00+09:00",
  "repos": [{
    "fullName": "astral-sh/uv", "stars": 92780, "forks": 4000, "language": "Rust",
    "topics": ["packaging", "python"], "license": { "key": "Apache-2.0" },
    "createdAt": "...", "pushedAt": "...", "ageDays": 1156, "starsPerDay": 80.3,
    "trendingScore": 96.1, "trending": true, "isNew": false,
    "category": "backend", "categories": ["backend", "cli"],
    "downloads": null
  }],
  "totals": { "repos": 277, "stars": 24994000, "languages": 25, "categories": 8 },
  "rate": { "search": { "remaining": 7, "limit": 10 }, "core": { "remaining": 32, "limit": 60 } }
}
```

### `GET /api/repos?section=downloads`
다운로드 보드. `Cache-Control: s-maxage=900` (6시간 메모리 캐시 위).

```json
{
  "ok": true, "source": "github-live", "capturedAt": "...",
  "items": [{
    "fullName": "astral-sh/uv", "repo": { "...": "저장소 메타" },
    "source": "github-release | npm | pypi",
    "total": 17614990, "latestTag": "0.13.10", "assetCount": 42,
    "period": "최신 릴리즈 자산 합계", "measuredAt": "..."
  }],
  "counts": { "total": 60, "githubRelease": 24, "npm": 24, "pypi": 12, "noAssets": 2 },
  "failures": [ ... ],
  "notice": "한도로 일부는 스냅샷 값입니다"
}
```

### `GET /api/detail?repo=owner/name`
```json
{
  "ok": true, "repo": { "...": "메타 + downloads" },
  "releases": [{ "tag": "v0.40.19", "publishedAt": "...", "total": 1471839,
                 "assets": [{ "name": "ollama-linux-amd64.tgz", "size": 1280000000, "downloads": 800000, "url": "..." }] }],
  "releaseSummary": { "available": true, "total": 1471839, "latestTag": "v0.40.19", "assetCount": 16 },
  "packageDownloads": { "source": "npm", "packageName": "react", "total": 1087744498, "period": "최근 30일" },
  "cloneCommand": "git clone https://github.com/ollama/ollama.git",
  "note": "한도로 스냅샷을 표시합니다"
}
```

### `GET /api/skills` 🧩
skills.sh 리더보드 600개 스킬 + GitHub 실측 저장소 + awesome 큐레이션·토픽 검색 결과를 합친 목록. `Cache-Control: s-maxage=600`.

```json
{
  "ok": true, "source": "skills.sh-live | skills.sh-snapshot",
  "skillsShCapturedAt": "2026-12-01T02:15:15.491Z", "githubCapturedAt": "2026-12-01T02:11:01.486Z",
  "items": [{
    "id": "vercel-labs/skills/find-skills", "kind": "skill | repo | collection",
    "name": "find-skills", "source": "vercel-labs/skills", "skillId": "find-skills",
    "installs": 4615522, "weeklyLatest": 108632, "weeklyChange": -3975,
    "stars": 41511, "forks": 3696, "isOfficial": true,
    "category": "agent", "categories": ["official", "agent", "dev"],
    "installCommand": "npx skills add https://github.com/vercel-labs/skills --skill find-skills",
    "sourceBadges": ["skills.sh", "GitHub API"], "githubSource": "snapshot | live | none"
  }],
  "repos": [{ "fullName": "mattpocock/skills", "skills": 53, "installs": 35004451, "topSkill": { "...": "..." } }],
  "categories": [{ "key": "official", "label": "공식·큐레이션", "emoji": "🏅" }],
  "counts": { "skills": 600, "repos": 81, "collections": 3, "official": 135, "totalInstalls": 238476195 }
}
```

### `GET /api/skills?source=owner/repo`
저장소 상세 — 포함 스킬 목록(각 스킬의 실제 설치 수·설치 명령), 저장소 전체 설치 명령, 클론 명령, GitHub 실측 메타. `s-maxage=900`.

### `GET /api/skills?skill=owner/repo/skill`
스킬 상세 — 요약 · SKILL.md 공개 본문 · 분류 · 보안 감사(Gen Agent Trust Hub · Socket · Snyk) · 첫 등장일 · 주간 설치 8주치 · 설치 명령. `s-maxage=1800`.

> well-known 소스(`open.feishu.cn` 등)는 skills.sh 에 개별 스킬 페이지가 없어 설치 수만 리더보드에서 가져오고, 설치 명령·상세 링크는 **비워 둔다**(추측해서 만들지 않는다).

---

## 4. 한도(rate limit) 관리

익명 GitHub API 는 **검색 10회/분 · 코어 60회/시간**. 이 앱은 한도 안에서만 동작하도록 다음을 겹쳐 둔다.

1. **검색 3회로 풀 구성** — `stars:>10000`(스타 TOP 100) · `created:>120일 stars:>80`(신규 100) · `pushed:>4일 stars:>3000`(활동 100).
2. **저장소 메타는 `repo:` 다중 검색** — 26개 바이너리 배포 저장소 + npm/PyPI 매칭 저장소를 15개씩 묶어 검색(코어 0회).
3. **릴리즈는 코어 1회/저장소**, 6시간 캐시. 이미 코어가 0이면 3회 실패 후 **서킷 브레이커**로 호출을 멈추고 스냅샷 병합.
4. **CDN 캐시** — `s-maxage` 로 서버리스 콜드 스타트 자체를 줄인다.
5. **스냅샷 폴백** — `data/snapshot.js`(빌드 시 실응답 저장)로 즉시 응답하되 `capturedAt` 을 화면에 노출.
6. 선택: 배포 환경변수 `GITHUB_TOKEN` 이 있으면 한도가 5,000/시간으로 올라간다(없어도 동작, 무효 토큰은 401 감지 후 익명으로 복귀).
7. **Skills 는 GitHub 한도를 거의 쓰지 않는다** — 설치 수는 skills.sh(한도 없음)에서, 스타는 빌드 스냅샷에서 온다. 스냅샷이 24시간 넘게 묵었을 때만 상위 6개 저장소를 실시간으로 다시 받는다.

---

## 5. 구조

```
github-radar/
├─ api/
│  ├─ repos.js            # /api/repos, /api/repos?section=downloads
│  ├─ detail.js           # /api/detail?repo=owner/name
│  └─ skills.js           # /api/skills (목록·저장소 상세·스킬 상세)
├─ lib/
│  ├─ github.js           # 검색·릴리즈·단건 조회, 한도 추적, 401 폴백
│  ├─ skills.js           # skills.sh 리더보드·스킬 페이지 수집/파싱 (외부 패키지 0)
│  ├─ skills-catalog.js   # 스킬 분류 규칙·설치 명령·에이전트 목록·추가 수집 대상
│  ├─ downloads.js        # 릴리즈/npm/PyPI 다운로드 보드 + 서킷 브레이커
│  ├─ classify.js         # 토픽·설명·언어 기반 카테고리 점수화
│  ├─ snapshot.js         # 기준시각 스냅샷 로더
│  ├─ cache.js            # TTL 메모리 캐시
│  ├─ http.js             # 타임아웃·재시도·레이트리밋 파서
│  └─ time.js             # KST 표기, 숫자 압축(만/억)
├─ data/
│  ├─ snapshot.js         # scripts/build-snapshot.js 로 생성
│  └─ skills-snapshot.js  # scripts/build-skills-snapshot.js 로 생성 (리더보드·GitHub 메타·상세 160건)
├─ public/                # index.html · style.css · app.js (프레임워크 0)
├─ scripts/
│  ├─ build-snapshot.js   # 실 API 로 스냅샷 재생성
│  ├─ build-snapshot-from-live.js # 배포 인스턴스가 방금 받은 실데이터로 스냅샷 생성
│  ├─ build-skills-snapshot.js    # skills.sh + GitHub 로 Skills 스냅샷 재생성
│  ├─ verify.js           # API·정적 산출물 검증 (verify-result.json)
│  └─ e2e.js              # 헤드리스 Chrome E2E (e2e-result.json, screenshots/)
├─ server.js              # 로컬 개발 서버 (Vercel 미사용)
└─ vercel.json            # framework: null
```

## 6. 실행·검증·배포

```bash
node scripts/build-snapshot.js   # 스냅샷 갱신 (실 API 직접 호출)
node scripts/build-skills-snapshot.js   # Skills 스냅샷 갱신 (SKILL_BUILD_GH=1 이면 로컬 gh CLI 경유)
BASE_URL=https://xxx.vercel.app node scripts/build-snapshot-from-live.js  # 배포 응답으로 스냅샷 갱신
node server.js                   # http://localhost:8791
node scripts/verify.js           # API/정적 검증 → verify-result.json (33개 항목)
node scripts/e2e.js              # 데스크톱 1920×1200 · 모바일 390×844 → screenshots/ (65개 항목)
BASE_URL=https://xxx.vercel.app node scripts/e2e.js   # 라이브 검증
```

Vercel 임시 배포:

```bash
vercel deploy --temporary --yes
```

배포 후 출력되는 **claim URL** 로 본인 계정에 인수하면 만료 없이 쓸 수 있다(타인과 공유 금지). 영구 주소는 `vercel.com/new` 에서 GitHub 저장소를 Import 하면 된다.

## 7. 한계

- GitHub 공개 API 는 스타 증가 이력을 주지 않으므로 ‘급상승’은 추정 순위다(표기함).
- 다운로드 보드는 **릴리즈 에셋이 있는 저장소**(바이너리 배포 26곳)와 **npm/PyPI 매칭 저장소**만 다룬다. 그 외 저장소는 카드에 `—` 로 남는다.
- 검색은 불러온 풀(약 250~280개) 안에서만 동작한다. GitHub 전체 검색이 아니다.
- 익명 한도 때문에 Vercel 인스턴스가 한도를 이미 쓴 IP에 뜨면 첫 응답이 스냅샷이 될 수 있다. 이때도 화면은 정상 동작하고 기준시각이 표시된다.
- skills.sh 는 공개 API(`/api/v1`)에 Vercel OIDC 토큰을 요구한다. 이 앱은 **공개 페이지가 실어 보내는 리더보드 페이로드**를 읽어 설치 수를 얻고, 페이지 구조가 바뀌면 기준시각 스냅샷으로 폴백한다. 설치 수는 skills CLI 익명 텔레메트리 집계라 **우리가 만든 추정치가 아니다**.
- 스킬 분류는 skills.sh 가 준 분류를 우선하고, 없으면 이름·설명·토픽 규칙으로 나눈다(카드 툴팁·상세에 근거 표기). well-known 소스는 개별 설치 명령이 없어 비워 둔다.
- Skills 목록에서 GitHub 스타는 스냅샷(빌드 시 실측) 값이며, 24시간이 지나야 상위 항목을 실시간으로 다시 받아 온다(익명 코어 한도 60/시간을 다른 기능과 나눠 쓰기 위한 상한).

## 8. 개인정보

- 예시·검증 데이터에 실제 인물의 이름·생년월일을 쓰지 않는다.
- 북마크·테마는 브라우저 localStorage 에만 저장되고 서버로 보내지 않는다.
- 배포 환경변수에 개인 토큰을 넣지 않아도 동작한다.
