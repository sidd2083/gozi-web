// ============================================================================
// GOZI MULTI-LEVEL CACHE LAYER (L1 In-Memory + L2 LocalStorage + Single-Flight)
// Prevents duplicate concurrent reads, persists non-sensitive public data across
// reloads, enforces TTL invalidation, and respects auth boundaries (wipe on logout).
// ============================================================================

import { recordCacheHit, recordCacheMiss, recordDedupe } from './perfMonitor';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  updatedAt: number;
  version?: string;
}

const CACHE_PREFIX = 'gozi_cache_v1:';
const MAX_L1_ENTRIES = 120;

const l1Cache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

function hasLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function pruneL1IfNeeded() {
  if (l1Cache.size <= MAX_L1_ENTRIES) return;
  const oldestKey = l1Cache.keys().next().value;
  if (oldestKey) l1Cache.delete(oldestKey);
}

export interface CacheFetchOptions {
  ttlMs: number;
  persist?: boolean; // Set false for sensitive/private/auth-scoped records
  force?: boolean;
  version?: string;
  staleWhileRevalidate?: boolean;
}

function readL2<T>(key: string): CacheEntry<T> | null {
  if (!hasLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.expiresAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeL2<T>(key: string, entry: CacheEntry<T>) {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Ignore quota errors gracefully
  }
}

/**
 * Retrieves data through L1 -> L2 -> fetcher with single-flight promise coalescing.
 * Never returns stale data if `version` mismatches or `force === true`.
 */
export async function cachedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts: CacheFetchOptions
): Promise<T> {
  const now = Date.now();
  const { ttlMs, persist = false, force = false, version, staleWhileRevalidate = false } = opts;

  if (!force) {
    // Level 1 — In-memory hit
    const mem = l1Cache.get(key) as CacheEntry<T> | undefined;
    if (mem && (!version || mem.version === version)) {
      if (now < mem.expiresAt) {
        recordCacheHit(`L1:${key}`);
        return mem.value;
      }
      if (staleWhileRevalidate) {
        recordCacheHit(`L1_SWR:${key}`);
        if (!inFlight.has(key)) {
          void revalidate(key, fetcher, ttlMs, persist, version);
        }
        return mem.value;
      }
    }

    // Level 2 — Persistent localStorage hit (non-sensitive public data only)
    if (persist) {
      const disk = readL2<T>(key);
      if (disk && (!version || disk.version === version)) {
        l1Cache.set(key, disk);
        pruneL1IfNeeded();
        if (now < disk.expiresAt) {
          recordCacheHit(`L2:${key}`);
          return disk.value;
        }
        if (staleWhileRevalidate) {
          recordCacheHit(`L2_SWR:${key}`);
          if (!inFlight.has(key)) {
            void revalidate(key, fetcher, ttlMs, persist, version);
          }
          return disk.value;
        }
      }
    }
  }

  // Single-flight deduplication: share one active network promise across callers
  const existingFlight = inFlight.get(key) as Promise<T> | undefined;
  if (existingFlight) {
    recordDedupe(`DEDUPE:${key}`);
    return existingFlight;
  }

  recordCacheMiss(key);
  return revalidate(key, fetcher, ttlMs, persist, version);
}

async function revalidate<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs: number,
  persist: boolean,
  version?: string
): Promise<T> {
  const flight = (async () => {
    const value = await fetcher();
    const now = Date.now();
    const entry: CacheEntry<T> = {
      value,
      expiresAt: now + Math.max(1000, ttlMs),
      updatedAt: now,
      version,
    };
    l1Cache.delete(key);
    l1Cache.set(key, entry);
    pruneL1IfNeeded();
    if (persist) writeL2(key, entry);
    return value;
  })();

  inFlight.set(key, flight);
  try {
    return await flight;
  } finally {
    inFlight.delete(key);
  }
}

export function invalidateCache(keyPrefix: string) {
  for (const k of Array.from(l1Cache.keys())) {
    if (k.startsWith(keyPrefix)) l1Cache.delete(k);
  }
  if (hasLocalStorage()) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX + keyPrefix)) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // ignore
    }
  }
}

/**
 * Clears all cached state on logout so one account's session never leaks to another.
 */
export function clearAllGoziCaches() {
  l1Cache.clear();
  if (hasLocalStorage()) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
      }
      toRemove.forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // ignore
    }
  }
}
