'use strict';

/**
 * 외부 API 호출 공통 — 외부 패키지 없이 Node 내장 fetch 만 사용한다.
 *  · AbortController 타임아웃
 *  · 재시도(429/5xx/네트워크 오류) 1회
 *  · 응답 헤더의 GitHub rate limit 정보를 함께 돌려준다
 */

const DEFAULT_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'github-radar/1.0 (+https://github.com)',
  'X-GitHub-Api-Version': '2022-11-28',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRate(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const limit = headers.get('x-ratelimit-limit');
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  const resource = headers.get('x-ratelimit-resource');
  if (limit === null || remaining === null) return null;
  return {
    resource: resource || 'core',
    limit: Number(limit),
    remaining: Number(remaining),
    resetAt: reset ? new Date(Number(reset) * 1000).toISOString() : null,
  };
}

/**
 * @returns {{ok:boolean,status:number,data:any,error:string|null,rate:object|null,ms:number}}
 */
async function fetchJson(url, options = {}) {
  const {
    timeout = 9000,
    headers = {},
    attempts = 2,
    retryDelay = 1200,
  } = options;

  let lastError = null;
  let lastStatus = 0;
  const startedAt = Date.now();

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        headers: { ...DEFAULT_HEADERS, ...headers },
        signal: controller.signal,
      });
      const rate = parseRate(res.headers);
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (err) {
        data = null;
      }
      if (res.ok) {
        return { ok: true, status: res.status, data, error: null, rate, ms: Date.now() - startedAt };
      }
      lastStatus = res.status;
      const message =
        (data && (data.message || data.error)) || `HTTP ${res.status}`;
      lastError = message;
      const retryable = res.status === 429 || res.status >= 500 || res.status === 403;
      if (!retryable) break;
      if (res.status === 403 && rate && rate.remaining > 0) break;
      if (attempt + 1 < attempts) await sleep(retryDelay * (attempt + 1));
    } catch (err) {
      lastError = err.name === 'AbortError' ? `시간 초과(${timeout}ms)` : err.message;
      lastStatus = 0;
      if (attempt + 1 < attempts) await sleep(retryDelay * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    status: lastStatus,
    data: null,
    error: lastError || '알 수 없는 오류',
    rate: null,
    ms: Date.now() - startedAt,
  };
}

/** 동시 실행 개수를 제한한 map */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

module.exports = { fetchJson, mapLimit, sleep, parseRate };
