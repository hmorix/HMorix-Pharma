import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Edit3,
  FileText,
  History,
  List,
  Mail,
  Map as MapIcon,
  RefreshCw,
  Search
} from 'lucide-react';
import { db } from '../lib/db';
import { sendAgencyEmailApi } from '../lib/emailClient';
import {
  enqueueClientForSync,
  enqueueEditHistoryForSync,
  retrySingleFile
} from '../lib/syncEngine';
import { supabase } from '../lib/supabase';
import { LeafletMap } from './LeafletMap';
import { StatusBadge } from './StatusBadge';
import type { Lang } from '../i18n/translations';
import type { DocType, LocalClientRecord, LocalFileBlob, Profile, SyncStatus } from '../types';

interface RemoteDocRow {
  id: string;
  client_id: string;
  doc_type: DocType;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  sha256_hash?: string | null;
  captured_at: string;
}

function DocumentPreviewCard({
  localFile,
  remoteDoc,
  lang,
  userId,
  onRetried
}: {
  localFile?: LocalFileBlob;
  remoteDoc?: RemoteDocRow;
  lang: Lang;
  userId: string;
  onRetried: () => void;
}) {
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryErr, setRetryErr] = useState<string | null>(null);

  const mimeType = localFile?.mime_type || remoteDoc?.mime_type || 'application/octet-stream';
  const docType = localFile?.doc_type || remoteDoc?.doc_type || 'document';
  const storagePath = localFile?.storage_path || remoteDoc?.storage_path;
  const status: SyncStatus = localFile?.sync_status || 'synced';
  const isImage = mimeType.startsWith('image/');

  useEffect(() => {
    if (!localFile?.blob || !isImage) return;
    const url = URL.createObjectURL(localFile.blob);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [localFile?.id, localFile?.blob, isImage]);

  useEffect(() => {
    if (!supabase || !storagePath || !navigator.onLine) return;
    supabase.storage
      .from('pharma-docs')
      .createSignedUrl(storagePath, 300)
      .then(({ data }) => {
        if (data?.signedUrl) setSignedUrl(data.signedUrl);
      });
  }, [storagePath]);

  const handleRetry = async () => {
    if (!localFile) return;
    setRetrying(true);
    setRetryErr(null);
    try {
      await retrySingleFile(localFile.id, userId);
      onRetried();
    } catch (err) {
      setRetryErr(err instanceof Error ? err.message : 'Retry upload failed');
    } finally {
      setRetrying(false);
    }
  };

  const imgSrc = signedUrl || localUrl;

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs transition hover:border-brand-300">
      <div className="mb-1.5 flex items-center justify-between gap-1">
        <span className="font-bold uppercase tracking-wide text-slate-700">
          {docType.replace(/_/g, ' ')}
        </span>
        <StatusBadge status={status} lang={lang} isPhoto={isImage} />
      </div>

      {isImage && imgSrc ? (
        <img
          src={imgSrc}
          alt={docType}
          className="h-32 w-full rounded-xl border border-slate-200 bg-white object-cover"
        />
      ) : (
        <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-slate-500">
          <FileText className="mr-1.5 h-4 w-4" />
          {mimeType === 'application/pdf' ? 'Signed Agreement PDF' : mimeType}
        </div>
      )}

      {(localFile?.sync_error || retryErr) && (
        <div className="mt-1.5 rounded-lg bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700">
          {retryErr || localFile?.sync_error}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {localFile && status !== 'synced' && (
          <button
            type="button"
            disabled={retrying}
            onClick={handleRetry}
            className="inline-flex items-center gap-1 rounded-lg bg-brand-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm active:scale-95 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${retrying ? 'animate-spin' : ''}`} />
            {retrying ? 'Uploading...' : 'Retry Upload'}
          </button>
        )}
        {signedUrl && (
          <a
            href={signedUrl}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] font-semibold text-brand-700 underline"
          >
            Open Signed File
          </a>
        )}
      </div>
    </div>
  );
}

export function ClientsAndMapView({
  lang,
  profile
}: {
  lang: Lang;
  profile: Profile;
}) {
  const [query, setQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [selected, setSelected] = useState<LocalClientRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const [editShopName, setEditShopName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [mailNotice, setMailNotice] = useState<string | null>(null);
  const [remoteClients, setRemoteClients] = useState<LocalClientRecord[]>([]);
  const [remoteDocs, setRemoteDocs] = useState<RemoteDocRow[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  const localClients =
    useLiveQuery(() => db.clients.orderBy('captured_at').reverse().toArray(), []) || [];
  const selectedLocalFiles =
    useLiveQuery(
      () => (selected ? db.files.where('client_id').equals(selected.id).toArray() : []),
      [selected?.id, refreshTick]
    ) || [];
  const editHistory =
    useLiveQuery(
      () =>
        selected
          ? db.editHistory.where('client_id').equals(selected.id).reverse().sortBy('edited_at')
          : [],
      [selected?.id]
    ) || [];

  // Pull synced clients from Supabase when online so records & photos work across devices
  useEffect(() => {
    if (!supabase || !navigator.onLine) return;
    supabase
      .from('clients')
      .select('*')
      .order('captured_at', { ascending: false })
      .limit(200)
      .then(({ data }) => {
        if (data) {
          setRemoteClients(
            data.map((row) => ({
              ...(row as LocalClientRecord),
              sync_status: 'synced' as const
            }))
          );
        }
      });
  }, [refreshTick]);

  // Pull remote client_documents for the selected store
  useEffect(() => {
    if (!supabase || !selected || !navigator.onLine) {
      setRemoteDocs([]);
      return;
    }
    supabase
      .from('client_documents')
      .select('id, client_id, doc_type, storage_path, mime_type, file_size_bytes, sha256_hash, captured_at')
      .eq('client_id', selected.id)
      .then(({ data }) => {
        if (data) setRemoteDocs(data as RemoteDocRow[]);
      });
  }, [selected?.id, refreshTick]);

  // Merge local Dexie records (authoritative for pending/failed) with remote synced records
  const mergedClients = useMemo(() => {
    const byId = new Map<string, LocalClientRecord>();
    for (const rc of remoteClients) byId.set(rc.id, rc);
    for (const lc of localClients) {
      const existing = byId.get(lc.id);
      if (!existing || lc.sync_status !== 'synced') {
        byId.set(lc.id, lc);
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.captured_at).getTime() - new Date(a.captured_at).getTime()
    );
  }, [localClients, remoteClients]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mergedClients.filter((c) => {
      const matchesQuery =
        !q ||
        c.token.toLowerCase().includes(q) ||
        c.shop_name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.district.toLowerCase().includes(q) ||
        (c.state || '').toLowerCase().includes(q);
      const matchesDate = !dateFilter || c.captured_at.slice(0, 10) === dateFilter;
      return matchesQuery && matchesDate;
    });
  }, [mergedClients, query, dateFilter]);

  const mergedDocs = useMemo(() => {
    const byId = new Map<string, { local?: LocalFileBlob; remote?: RemoteDocRow }>();
    for (const r of remoteDocs) byId.set(r.id, { remote: r });
    for (const l of selectedLocalFiles) {
      const cur = byId.get(l.id) || {};
      byId.set(l.id, { ...cur, local: l });
    }
    return Array.from(byId.entries()).map(([id, pair]) => ({ id, ...pair }));
  }, [selectedLocalFiles, remoteDocs]);

  const openDetail = (c: LocalClientRecord) => {
    setSelected(c);
    setEditing(false);
    setEditShopName(c.shop_name);
    setEditPhone(c.phone);
    setEditAddress(c.address);
    setMailNotice(null);
  };

  const handleSaveEdit = async () => {
    if (!selected) return;
    const nowIso = new Date().toISOString();
    const diff: Record<string, unknown> = {};
    if (editShopName !== selected.shop_name) diff.shop_name = [selected.shop_name, editShopName];
    if (editPhone !== selected.phone) diff.phone = [selected.phone, editPhone];
    if (editAddress !== selected.address) diff.address = [selected.address, editAddress];

    const updated: LocalClientRecord = {
      ...selected,
      shop_name: editShopName,
      phone: editPhone,
      address: editAddress,
      updated_at: nowIso,
      sync_status: 'pending'
    };
    await db.clients.put(updated);
    await enqueueClientForSync(updated.id);

    const histId = crypto.randomUUID();
    await db.editHistory.put({
      id: histId,
      client_id: updated.id,
      edited_by: profile.id,
      edited_by_name: profile.full_name,
      change_summary: `Updated shop details (${Object.keys(diff).join(', ') || 'metadata'})`,
      diff_json: diff,
      edited_at: nowIso,
      sync_status: 'pending'
    });
    await enqueueEditHistoryForSync(histId, updated.id);
    setSelected(updated);
    setEditing(false);
  };

  return (
    <div className="animate-fade-in space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search token, shop, city, state, or phone..."
            className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-xs focus:border-brand-600 focus:outline-none"
          />
        </div>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />
        <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 transition ${
              viewMode === 'list' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
            }`}
          >
            <List className="h-3.5 w-3.5" /> List
          </button>
          <button
            type="button"
            onClick={() => setViewMode('map')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 transition ${
              viewMode === 'map' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" /> Map ({filtered.length})
          </button>
        </div>
      </div>

      {viewMode === 'map' ? (
        <LeafletMap
          center={filtered[0] ? [filtered[0].lat, filtered[0].lng] : [26.8467, 80.9462]}
          heightClass="h-[460px]"
          zoom={7}
          markers={filtered.map((c) => ({
            id: c.id,
            lat: c.lat,
            lng: c.lng,
            title: `${c.token} — ${c.shop_name}`,
            subtitle: `${c.district}, ${c.state || 'UP'} | ${c.phone} | ${c.pipeline_stage}`
          }))}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => openDetail(c)}
              className="animate-slide-up rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-500 hover:shadow-md"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-block rounded-md bg-brand-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                    {c.token}
                  </span>
                  <h3 className="mt-1 text-sm font-bold text-slate-900">{c.shop_name}</h3>
                  <p className="text-xs text-slate-600">
                    {c.owner_name} • {c.phone}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {c.district}{c.state ? `, ${c.state}` : ''}
                  </p>
                </div>
                <StatusBadge status={c.sync_status} lang={lang} />
              </div>
              <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                <span className="font-semibold text-brand-800">{c.pipeline_stage}</span>
                <span>{new Date(c.captured_at).toLocaleDateString('en-IN')}</span>
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              No pharmacies match your filter yet.
            </div>
          )}
        </div>
      )}

      {/* Detail & Edit History Modal */}
      {selected && (
        <div
          className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-2 backdrop-blur-[1px] sm:items-center"
          onClick={() => setSelected(null)}
        >
          <div
            className="animate-slide-up max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-brand-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                    {selected.token}
                  </span>
                  <StatusBadge status={selected.sync_status} lang={lang} />
                </div>
                <h2 className="mt-1 text-lg font-bold text-slate-900">{selected.shop_name}</h2>
                {selected.original_offline_token && (
                  <p className="text-xs font-semibold text-amber-700">
                    Offline token {selected.original_offline_token} collided on sync → Final token:{' '}
                    {selected.token}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-xl border px-3 py-1.5 text-xs font-semibold"
              >
                Close
              </button>
            </div>

            {editing ? (
              <div className="mt-3 space-y-2">
                <input
                  value={editShopName}
                  onChange={(e) => setEditShopName(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 text-xs"
                  placeholder="Shop Name"
                />
                <input
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 text-xs"
                  placeholder="Phone"
                />
                <textarea
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 text-xs"
                  rows={2}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="rounded-xl bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white"
                  >
                    Save & Log History
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="rounded-xl border px-3 py-1.5 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-2 text-xs text-slate-700">
                <div className="flex justify-between">
                  <span>
                    <strong>Owner:</strong> {selected.owner_name} | <strong>Phone:</strong>{' '}
                    {selected.phone}
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="inline-flex items-center gap-1 font-semibold text-brand-700"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit
                  </button>
                </div>
                <div>
                  <strong>Location:</strong> {selected.address}, {selected.district},{' '}
                  {selected.state || 'Uttar Pradesh'}, {selected.country || 'India'}
                </div>
                <div>
                  <strong>Form 20 / 21:</strong> {selected.form20_number} / {selected.form21_number}
                </div>
                <div>
                  <strong>Pharmacist:</strong> {selected.pharmacist_name} (
                  {selected.pharmacist_reg_number})
                </div>
                {selected.agreement_pdf_sha256 && (
                  <div className="break-all font-mono text-[11px] text-slate-500">
                    PDF SHA-256: {selected.agreement_pdf_sha256}
                  </div>
                )}
                {selected.email && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setMailNotice(null);
                        try {
                          await sendAgencyEmailApi({
                            to: selected.email!,
                            template: 'onboarding_receipt',
                            data: {
                              shopName: selected.shop_name,
                              token: selected.token,
                              sha256: selected.agreement_pdf_sha256 || 'Pending'
                            }
                          });
                          setMailNotice(`Receipt emailed to ${selected.email}`);
                        } catch (err) {
                          setMailNotice(err instanceof Error ? err.message : 'Email failed');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800 hover:bg-brand-100"
                    >
                      <Mail className="h-3.5 w-3.5" /> Email Token Receipt to Client
                    </button>
                    {mailNotice && (
                      <span className="ml-2 text-[11px] font-semibold text-emerald-700">
                        {mailNotice}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Files & Photos */}
            <div className="mt-4 border-t pt-3">
              <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">
                Captured Documents & Photos ({mergedDocs.length})
              </h4>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {mergedDocs.map((entry) => (
                  <DocumentPreviewCard
                    key={entry.id}
                    localFile={entry.local}
                    remoteDoc={entry.remote}
                    lang={lang}
                    userId={profile.id}
                    onRetried={() => setRefreshTick((n) => n + 1)}
                  />
                ))}
              </div>
            </div>

            {/* Edit History */}
            <div className="mt-4 border-t pt-3">
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase text-slate-600">
                <History className="h-3.5 w-3.5" /> Edit History
              </h4>
              {editHistory.length === 0 ? (
                <p className="text-xs text-slate-500">No edits recorded after registration.</p>
              ) : (
                <div className="space-y-1.5">
                  {editHistory.map((h) => (
                    <div key={h.id} className="rounded-xl bg-slate-50 p-2.5 text-xs">
                      <div className="font-semibold">{h.change_summary}</div>
                      <div className="text-[11px] text-slate-500">
                        By {h.edited_by_name} on {new Date(h.edited_at).toLocaleString('en-IN')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
