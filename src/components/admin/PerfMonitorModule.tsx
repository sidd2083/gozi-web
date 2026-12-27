'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Gauge,
  RefreshCw,
  RotateCcw,
  Save,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  getPerfSnapshot,
  resetPerfMetrics,
  subscribePerfMetrics,
  type PerfSnapshot,
} from '@/lib/perfMonitor';

interface EdgeSummary {
  ok: boolean;
  cachedAt?: string;
  catalogSummary?: { version: number; categoriesCount: number; productsCount: number } | null;
  foodSummary?: { version: number; totalDishes: number; chunkCount: number } | null;
}

export const PerfMonitorModule: React.FC = () => {
  const [snap, setSnap] = useState<PerfSnapshot>(() => getPerfSnapshot());
  const [edgeInfo, setEdgeInfo] = useState<EdgeSummary | null>(null);
  const [edgeLatencyMs, setEdgeLatencyMs] = useState<number | null>(null);
  const [flushing, setFlushing] = useState(false);
  const [flushMsg, setFlushMsg] = useState('');

  useEffect(() => {
    return subscribePerfMetrics(setSnap);
  }, []);

  const probeEdgeCache = async () => {
    const t0 = performance.now();
    try {
      const res = await fetch('/api/catalog/summary');
      const json = (await res.json()) as EdgeSummary;
      setEdgeLatencyMs(Math.round(performance.now() - t0));
      setEdgeInfo(json);
    } catch {
      setEdgeLatencyMs(null);
      setEdgeInfo({ ok: false });
    }
  };

  useEffect(() => {
    void probeEdgeCache();
  }, []);

  const handleFlushDaily = async () => {
    setFlushing(true);
    setFlushMsg('');
    try {
      const dateKey = new Date().toISOString().slice(0, 10);
      await setDoc(
        doc(db, 'analytics', `perf_${dateKey}`),
        {
          date: dateKey,
          env: snap.env,
          app: snap.app,
          reads: snap.reads,
          writes: snap.writes,
          deletes: snap.deletes,
          cacheHits: snap.cacheHits,
          cacheMisses: snap.cacheMisses,
          dedupedRequests: snap.dedupedRequests,
          apiRequests: snap.apiRequests,
          failedRequests: snap.failedRequests,
          avgResponseMs: snap.avgResponseMs,
          estimatedCostUsd: snap.estimatedCostUsd,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setFlushMsg(`Saved real session snapshot to analytics/perf_${dateKey}`);
    } catch (e: any) {
      setFlushMsg(e?.message || 'Could not save telemetry snapshot.');
    } finally {
      setFlushing(false);
    }
  };

  const opRows = Object.entries(snap.byOperation).sort(
    (a, b) => b[1].reads + b[1].writes - (a[1].reads + a[1].writes) || b[1].calls - a[1].calls
  );

  return (
    <div className="space-y-5">
      <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
            <Activity size={20} className="text-emerald-600" />
            Performance &amp; Database Monitor
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Live client-side instrumentation · Environment:{' '}
            <span className="font-black uppercase text-gray-800">{snap.env}</span> · Started{' '}
            {new Date(snap.startedAt).toLocaleTimeString()}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={probeEdgeCache}
            className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5"
          >
            <RefreshCw size={14} /> Ping Edge Cache
          </button>
          <button
            onClick={handleFlushDaily}
            disabled={flushing}
            className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Save size={14} /> Save Snapshot
          </button>
          <button
            onClick={resetPerfMetrics}
            className="px-3 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold flex items-center gap-1.5"
          >
            <RotateCcw size={14} /> Reset Session
          </button>
        </div>
      </div>

      {flushMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
          {flushMsg}
        </div>
      )}

      {/* Honest Scope Banner */}
      <div className="flex items-start gap-2.5 bg-sky-50 border border-sky-200 text-sky-900 px-4 py-3 rounded-2xl text-xs">
        <Info size={16} className="shrink-0 mt-0.5 text-sky-600" />
        <p>
          <strong>Real measured metrics only:</strong> Counters below track actual instrumented operations in this browser session (0 fabricated data). For total project-wide billed Firestore reads/writes across every device and older mobile app version, cross-check <strong>Firebase Console → Firestore → Usage</strong>.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Metric label="Firestore Reads" value={String(snap.reads)} icon={<Database size={15} className="text-sky-600" />} />
        <Metric label="Firestore Writes" value={String(snap.writes)} icon={<Database size={15} className="text-emerald-600" />} />
        <Metric label="Cache Hit Ratio" value={`${snap.cacheHitRatio}%`} sub={`${snap.cacheHits} hits / ${snap.cacheMisses} misses`} icon={<Gauge size={15} className="text-emerald-600" />} />
        <Metric label="Avg Latency" value={`${snap.avgResponseMs} ms`} sub={`${snap.dedupedRequests} deduped`} icon={<Activity size={15} className="text-orange-600" />} />
        <Metric label="Deletes" value={String(snap.deletes)} />
        <Metric label="API Requests" value={String(snap.apiRequests)} />
        <Metric label="Failed Requests" value={String(snap.failedRequests)} accent={snap.failedRequests > 0 ? 'text-red-600' : 'text-gray-900'} />
        <Metric label="Est. Session Cost" value={`$${snap.estimatedCostUsd.toFixed(6)}`} sub="Blaze list pricing" />
      </div>

      {/* Level 3 Edge Cache Probe */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-gray-900">Level-3 Edge CDN Cache (/api/catalog/summary)</h3>
          <p className="text-xs text-gray-500 mt-0.5">
            {edgeInfo?.ok
              ? `Live · Grocery v${edgeInfo.catalogSummary?.version || '?'} (${edgeInfo.catalogSummary?.productsCount || 0} prods) · Food v${edgeInfo.foodSummary?.version || '?'} (${edgeInfo.foodSummary?.totalDishes || 0} dishes)`
              : 'Waiting for endpoint deployment or offline.'}
          </p>
        </div>
        <div className="text-right">
          <span className="text-xs font-black text-emerald-700">
            {edgeLatencyMs != null ? `${edgeLatencyMs} ms RTT` : '—'}
          </span>
          <p className="text-[10px] text-gray-400">s-maxage=300 · swr=600</p>
        </div>
      </div>

      {/* Operations Breakdown */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto">
        <div className="p-4 border-b">
          <h3 className="text-sm font-black text-gray-900">Reads &amp; Writes by Operation / Screen</h3>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
            <tr>
              <th className="p-3">Operation</th>
              <th className="p-3">Calls</th>
              <th className="p-3">Reads</th>
              <th className="p-3">Writes</th>
              <th className="p-3">Max ms</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {opRows.map(([label, s]) => (
              <tr key={label}>
                <td className="p-3 font-bold text-gray-900">{label}</td>
                <td className="p-3 text-gray-600">{s.calls}</td>
                <td className="p-3 font-bold text-sky-700">{s.reads}</td>
                <td className="p-3 font-bold text-emerald-700">{s.writes}</td>
                <td className="p-3 text-gray-600">{Math.round(s.maxMs)} ms</td>
              </tr>
            ))}
            {opRows.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-gray-400">
                  Navigate through Admin tabs to see live instrumented operations appear here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Slow Queries (>= 300ms) */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto">
        <div className="p-4 border-b flex items-center gap-2">
          <AlertTriangle size={15} className="text-amber-500" />
          <h3 className="text-sm font-black text-gray-900">Slow Operations (≥ 300 ms)</h3>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
            <tr>
              <th className="p-3">Time</th>
              <th className="p-3">Label</th>
              <th className="p-3">Kind</th>
              <th className="p-3">Docs</th>
              <th className="p-3">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {snap.slowQueries.map((q, i) => (
              <tr key={`${q.at}_${i}`}>
                <td className="p-3 text-gray-500">{new Date(q.at).toLocaleTimeString()}</td>
                <td className="p-3 font-bold text-gray-900">{q.label}</td>
                <td className="p-3 uppercase text-[10px] font-bold text-gray-500">{q.kind}</td>
                <td className="p-3 text-gray-600">{q.docsCount}</td>
                <td className="p-3 font-black text-amber-700">{q.durationMs} ms</td>
              </tr>
            ))}
            {snap.slowQueries.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-gray-400">
                  No operations ≥ 300 ms recorded in this session.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const Metric: React.FC<{
  label: string;
  value: string;
  sub?: string;
  accent?: string;
  icon?: React.ReactNode;
}> = ({ label, value, sub, accent = 'text-gray-900', icon }) => (
  <div className="bg-white border border-gray-200 rounded-2xl p-4">
    <div className="flex items-center justify-between">
      <p className="text-[10px] font-bold text-gray-500 uppercase">{label}</p>
      {icon}
    </div>
    <p className={`text-xl font-black mt-1 ${accent}`}>{value}</p>
    {sub && <p className="text-[10px] text-gray-400 font-semibold mt-0.5">{sub}</p>}
  </div>
);
