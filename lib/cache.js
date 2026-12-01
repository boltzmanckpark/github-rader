'use strict';

/**
 * 프로세스 메모리 TTL 캐시.
 * Vercel 서버리스는 인스턴스가 살아 있는 동안만 유지되므로, 콜드 스타트 비용을 줄이는
 * 1차 방어선이다. (2차 방어선은 번들 스냅샷 + CDN Cache-Control)
 */

const store = new Map();

function read(key) {
  const entry = store.get(key);
  if (!entry) return null;
  return { value: entry.value, storedAt: entry.storedAt, ageMs: Date.now() - entry.storedAt };
}

function write(key, value) {
  store.set(key, { value, storedAt: Date.now() });
  return value;
}

function isFresh(entry, ttlMs) {
  return Boolean(entry) && entry.ageMs <= ttlMs;
}

/**
 * ttl 안이면 캐시를, 아니면 producer 를 실행해 갱신한다.
 * producer 가 실패하면 만료된 캐시라도(stale) 돌려준다.
 */
async function memo(key, ttlMs, producer) {
  const entry = read(key);
  if (isFresh(entry, ttlMs)) {
    return { value: entry.value, cached: true, ageMs: entry.ageMs, stale: false };
  }
  try {
    const value = await producer();
    write(key, value);
    return { value, cached: false, ageMs: 0, stale: false };
  } catch (err) {
    if (entry) {
      return { value: entry.value, cached: true, ageMs: entry.ageMs, stale: true, error: err.message };
    }
    throw err;
  }
}

function clear(prefix) {
  if (!prefix) return store.clear();
  for (const key of [...store.keys()]) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

module.exports = { memo, read, write, clear };
