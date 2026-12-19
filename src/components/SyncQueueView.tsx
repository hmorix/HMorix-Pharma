import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, CloudUpload, RefreshCw, ShieldAlert } from 'lucide-react';
import { db } from '../lib/db';
import { processSyncQueue, type SyncRunSummary } from '../lib/syncEngine';
import { supabase } from '../lib/supabase';
import { t, type Lang } from '../i18n/translations';
import type { Profile } from '../types';

interface ConflictRow {
  id: string;
  entity_type: string;
  local_token?: string;
  resolved_token?: string;
  conflict_reason: string;
  resolution: string;
  created_at: string;
}

export function SyncQueueView({
  lang,
  profile,
  autoSync,
  onToggleAutoSync,
  isOnline
}: {
  lang: Lang;
  profile: Profile;
  autoSync: boolean;
  onToggleAutoSync: (val: boolean) => void;
  isOnline: boolean;
}) {
  const queue = useLiveQuery(() => db.syncQueue.toArray(), []) || [];
  const [syncing, setSyncing] = useState(false);
  const [lastSummary, setLastSummary] = useState<SyncRunSummary | null>(null);
  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);

  useEffect(() => {
    if (!supabase || !isOnline) return;
    supabase
      .from('sync_conflicts')
      .select('id, entity_type, local_token, resolved_token, conflict_reason, resolution, created_at')
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        if (data) setConflicts(data as ConflictRow[]);
      });
  }, [isOnline, lastSummary]);

  const handleRunSync = async () => {
    setSyncing(true);
    try {
      const summary = await processSyncQueue(profile.id, { forceRetry: true });
      setLastSummary(summary);
    } finally {
      setSyncing(false);
    }
  };

  const handleResetRetries = async () => {
    const nowIso = new Date().toISOString();
    await Promise.all(
      queue.map((q) =>
        q.id !== undefined
          ? db.syncQueue.update(q.id, { next_retry_at: nowIso, last_error: undefined })
          : Promise.resolve()
      )
    );
    await handleRunSync();
  };

  return (
    <div className="animate-fade-in space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Offline-First Sync Engine</h2>
            <p className="text-xs text-slate-600">
              {queue.length} item(s) waiting in IndexedDB queue. Local blobs stay safe until server confirms.
            </p>
          </div>
          <button
            type="button"
            disabled={syncing || !isOnline}
            onClick={handleRunSync}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-brand-800 disabled:opacity-50"
          >
            <CloudUpload className={`h-4 w-4 ${syncing ? 'animate-bounce' : ''}`} />
            {syncing ? t(lang, 'syncing') : t(lang, 'updateRecords')}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => onToggleAutoSync(e.target.checked)}
              className="h-4 w-4 accent-brand-700"
            />
            {autoSync ? t(lang, 'autoSync') : t(lang, 'manualSync')}
          </label>
          {queue.some((q) => q.attempts > 0) && (
            <button
              type="button"
              onClick={handleResetRetries}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry Failed Now
            </button>
          )}
        </div>
      </div>

      {lastSummary && lastSummary.tokenReassignments.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="font-bold">Offline Token Collision Resolved!</div>
          {lastSummary.tokenReassignments.map((r, i) => (
            <div key={i} className="mt-1">
              {r.shopName}: offline token <code>{r.oldToken}</code> → final server token{' '}
              <strong className="font-mono">{r.newToken}</strong> (update your diary).
            </div>
          ))}
        </div>
      )}

      {/* Queue List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="mb-2 text-xs font-bold uppercase text-slate-600">Pending & Failed Queue</h3>
        {queue.length === 0 ? (
          <p className="text-xs text-emerald-700">All local records and blobs are synced.</p>
        ) : (
          <div className="space-y-2">
            {queue.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5 text-xs"
              >
                <div>
                  <span className="font-semibold uppercase text-slate-800">{item.entity_type}</span>{' '}
                  <span className="font-mono text-[11px] text-slate-500">
                    {item.entity_id.slice(0, 8)}
                  </span>
                  {item.last_error && (
                    <div className="mt-0.5 flex items-center gap-1 text-rose-600">
                      <AlertCircle className="h-3 w-3" /> {item.last_error}
                    </div>
                  )}
                </div>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  Attempts: {item.attempts}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Admin Sync Conflict Log */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase text-slate-700">
          <ShieldAlert className="h-4 w-4 text-amber-600" />
          {t(lang, 'conflictsTitle')}
        </h3>
        {conflicts.length === 0 ? (
          <p className="text-xs text-slate-500">No sync conflicts logged.</p>
        ) : (
          <div className="space-y-2">
            {conflicts.map((c) => (
              <div key={c.id} className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-xs">
                <div className="font-semibold text-slate-900">{c.conflict_reason}</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  Token: {c.local_token || '-'} → {c.resolved_token || '-'} | Resolution:{' '}
                  {c.resolution} | {new Date(c.created_at).toLocaleString('en-IN')}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
