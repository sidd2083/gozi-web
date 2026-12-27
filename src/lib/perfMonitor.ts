// ============================================================================
// GOZI REAL PERFORMANCE & FIRESTORE INSTRUMENTATION TRACKER
// Captures real reads, writes, deletes, cache hits/misses, single-flight dedupe,
// API calls, errors, latency buckets, and slow queries (>= 300 ms).
// Zero fabricated numbers — all counters start at 0 and record real calls.
// ============================================================================

export type PerfEnv = 'production' | 'development' | 'test';
export type PerfApp = 'admin' | 'consumer' | 'shop' | 'rider' | 'api';

export interface SlowOpRecord {
  label: string;
  durationMs: number;
  kind: 'read' | 'write' | 'delete' | 'api';
  docsCount: number;
  at: string;
}

export interface PerfSnapshot {
  env: PerfEnv;
  app: PerfApp;
  startedAt: string;
  reads: number;
  writes: number;
  deletes: number;
  apiRequests: number;
  failedRequests: number;
  cacheHits: number;
  cacheMisses: number;
  dedupedRequests: number;
  totalLatencyMs: number;
  timedOpsCount: number;
  avgResponseMs: number;
  cacheHitRatio: number;
  byOperation: Record<string, { reads: number; writes: number; calls: number; totalMs: number; maxMs: number }>;
  slowQueries: SlowOpRecord[];
  estimatedCostUsd: number;
}

const FIRESTORE_READ_USD = 0.06 / 100_000;
const FIRESTORE_WRITE_USD = 0.18 / 100_000;
const FIRESTORE_DELETE_USD = 0.02 / 100_000;
const SLOW_THRESHOLD_MS = 300;
const MAX_SLOW_RECORDS = 25;

function detectEnv(): PerfEnv {
  if (typeof process !== 'undefined' && process.env) {
    if (process.env.NODE_ENV === 'test') return 'test';
    if (process.env.NODE_ENV === 'development') return 'development';
  }
  return 'production';
}

interface InternalState {
  env: PerfEnv;
  app: PerfApp;
  startedAt: string;
  reads: number;
  writes: number;
  deletes: number;
  apiRequests: number;
  failedRequests: number;
  cacheHits: number;
  cacheMisses: number;
  dedupedRequests: number;
  totalLatencyMs: number;
  timedOpsCount: number;
  byOperation: Record<string, { reads: number; writes: number; calls: number; totalMs: number; maxMs: number }>;
  slowQueries: SlowOpRecord[];
}

const state: InternalState = {
  env: detectEnv(),
  app: 'admin',
  startedAt: new Date().toISOString(),
  reads: 0,
  writes: 0,
  deletes: 0,
  apiRequests: 0,
  failedRequests: 0,
  cacheHits: 0,
  cacheMisses: 0,
  dedupedRequests: 0,
  totalLatencyMs: 0,
  timedOpsCount: 0,
  byOperation: {},
  slowQueries: [],
};

const listeners = new Set<(snap: PerfSnapshot) => void>();

function ensureOp(label: string) {
  if (!state.byOperation[label]) {
    state.byOperation[label] = { reads: 0, writes: 0, calls: 0, totalMs: 0, maxMs: 0 };
  }
  return state.byOperation[label];
}

function emit() {
  if (listeners.size === 0) return;
  const snap = getPerfSnapshot();
  listeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {
      // ignore subscriber errors
    }
  });
}

function pushSlow(record: SlowOpRecord) {
  if (record.durationMs < SLOW_THRESHOLD_MS) return;
  state.slowQueries.unshift(record);
  if (state.slowQueries.length > MAX_SLOW_RECORDS) {
    state.slowQueries.length = MAX_SLOW_RECORDS;
  }
}

export function setPerfApp(app: PerfApp) {
  state.app = app;
}

export function recordRead(label: string, docsCount = 1, durationMs = 0) {
  const count = Math.max(0, Math.floor(docsCount));
  state.reads += count;
  const op = ensureOp(label);
  op.reads += count;
  op.calls += 1;
  if (durationMs > 0) {
    op.totalMs += durationMs;
    op.maxMs = Math.max(op.maxMs, durationMs);
    state.totalLatencyMs += durationMs;
    state.timedOpsCount += 1;
    pushSlow({ label, durationMs: Math.round(durationMs), kind: 'read', docsCount: count, at: new Date().toISOString() });
  }
  emit();
}

export function recordWrite(label: string, docsCount = 1, durationMs = 0) {
  const count = Math.max(0, Math.floor(docsCount));
  state.writes += count;
  const op = ensureOp(label);
  op.writes += count;
  op.calls += 1;
  if (durationMs > 0) {
    op.totalMs += durationMs;
    op.maxMs = Math.max(op.maxMs, durationMs);
    state.totalLatencyMs += durationMs;
    state.timedOpsCount += 1;
    pushSlow({ label, durationMs: Math.round(durationMs), kind: 'write', docsCount: count, at: new Date().toISOString() });
  }
  emit();
}

export function recordDelete(label: string, docsCount = 1, durationMs = 0) {
  const count = Math.max(0, Math.floor(docsCount));
  state.deletes += count;
  const op = ensureOp(label);
  op.calls += 1;
  if (durationMs > 0) {
    op.totalMs += durationMs;
    op.maxMs = Math.max(op.maxMs, durationMs);
    pushSlow({ label, durationMs: Math.round(durationMs), kind: 'delete', docsCount: count, at: new Date().toISOString() });
  }
  emit();
}

export function recordApiCall(label: string, durationMs = 0, failed = false) {
  state.apiRequests += 1;
  if (failed) state.failedRequests += 1;
  const op = ensureOp(label);
  op.calls += 1;
  if (durationMs > 0) {
    op.totalMs += durationMs;
    op.maxMs = Math.max(op.maxMs, durationMs);
    state.totalLatencyMs += durationMs;
    state.timedOpsCount += 1;
    pushSlow({ label, durationMs: Math.round(durationMs), kind: 'api', docsCount: 1, at: new Date().toISOString() });
  }
  emit();
}

export function recordCacheHit(label: string) {
  state.cacheHits += 1;
  ensureOp(label).calls += 1;
  emit();
}

export function recordCacheMiss(label: string) {
  state.cacheMisses += 1;
  ensureOp(label);
  emit();
}

export function recordDedupe(label: string) {
  state.dedupedRequests += 1;
  ensureOp(label);
  emit();
}

export function recordFailure(label: string) {
  state.failedRequests += 1;
  ensureOp(label).calls += 1;
  emit();
}

export function resetPerfMetrics() {
  state.startedAt = new Date().toISOString();
  state.reads = 0;
  state.writes = 0;
  state.deletes = 0;
  state.apiRequests = 0;
  state.failedRequests = 0;
  state.cacheHits = 0;
  state.cacheMisses = 0;
  state.dedupedRequests = 0;
  state.totalLatencyMs = 0;
  state.timedOpsCount = 0;
  state.byOperation = {};
  state.slowQueries = [];
  emit();
}

export function getPerfSnapshot(): PerfSnapshot {
  const cacheTotal = state.cacheHits + state.cacheMisses;
  const estimatedCostUsd =
    state.reads * FIRESTORE_READ_USD +
    state.writes * FIRESTORE_WRITE_USD +
    state.deletes * FIRESTORE_DELETE_USD;

  return {
    env: state.env,
    app: state.app,
    startedAt: state.startedAt,
    reads: state.reads,
    writes: state.writes,
    deletes: state.deletes,
    apiRequests: state.apiRequests,
    failedRequests: state.failedRequests,
    cacheHits: state.cacheHits,
    cacheMisses: state.cacheMisses,
    dedupedRequests: state.dedupedRequests,
    totalLatencyMs: Math.round(state.totalLatencyMs),
    timedOpsCount: state.timedOpsCount,
    avgResponseMs:
      state.timedOpsCount > 0 ? Math.round(state.totalLatencyMs / state.timedOpsCount) : 0,
    cacheHitRatio: cacheTotal > 0 ? Math.round((state.cacheHits / cacheTotal) * 1000) / 10 : 0,
    byOperation: { ...state.byOperation },
    slowQueries: [...state.slowQueries],
    estimatedCostUsd: Math.round(estimatedCostUsd * 1000000) / 1000000,
  };
}

export function subscribePerfMetrics(cb: (snap: PerfSnapshot) => void): () => void {
  listeners.add(cb);
  cb(getPerfSnapshot());
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Helper to measure any async Firestore/API call cleanly and record read/write counts & latency.
 */
export async function trackedQuery<T>(
  label: string,
  fn: () => Promise<T>,
  estimateDocs?: (res: T) => number
): Promise<T> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const res = await fn();
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    const docs = estimateDocs ? estimateDocs(res) : 1;
    recordRead(label, docs, ms);
    return res;
  } catch (err) {
    recordFailure(label);
    throw err;
  }
}
