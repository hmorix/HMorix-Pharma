import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Edit3, History, List, Mail, Map as MapIcon, Search } from 'lucide-react';
import { db } from '../lib/db';
import { sendAgencyEmailApi } from '../lib/emailClient';
import { enqueueClientForSync, enqueueEditHistoryForSync } from '../lib/syncEngine';
import { supabase } from '../lib/supabase';
import { LeafletMap } from './LeafletMap';
import { StatusBadge } from './StatusBadge';
import type { Lang } from '../i18n/translations';
import type { LocalClientRecord, Profile } from '../types';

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
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [mailNotice, setMailNotice] = useState<string | null>(null);

  const clients = useLiveQuery(() => db.clients.orderBy('captured_at').reverse().toArray(), []) || [];
  const selectedFiles =
    useLiveQuery(
      () => (selected ? db.files.where('client_id').equals(selected.id).toArray() : []),
      [selected?.id]
    ) || [];
  const editHistory =
    useLiveQuery(
      () =>
        selected
          ? db.editHistory.where('client_id').equals(selected.id).reverse().sortBy('edited_at')
          : [],
      [selected?.id]
    ) || [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter((c) => {
      const matchesQuery =
        !q ||
        c.token.toLowerCase().includes(q) ||
        c.shop_name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q);
      const matchesDate = !dateFilter || c.captured_at.slice(0, 10) === dateFilter;
      return matchesQuery && matchesDate;
    });
  }, [clients, query, dateFilter]);

  const openDetail = (c: LocalClientRecord) => {
    setSelected(c);
    setEditing(false);
    setEditShopName(c.shop_name);
    setEditPhone(c.phone);
    setEditAddress(c.address);
    setSignedUrls({});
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

  const fetchSignedUrl = async (fileId: string, storagePath?: string) => {
    if (!supabase || !storagePath) return;
    const { data } = await supabase.storage.from('pharma-docs').createSignedUrl(storagePath, 120);
    if (data?.signedUrl) {
      setSignedUrls((prev) => ({ ...prev, [fileId]: data.signedUrl }));
    }
  };

  return (
    <div className="space-y-4">
      {/* Search + Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search token, shop name, or phone..."
            className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-xs"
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
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 ${
              viewMode === 'list' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
            }`}
          >
            <List className="h-3.5 w-3.5" /> List
          </button>
          <button
            type="button"
            onClick={() => setViewMode('map')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 ${
              viewMode === 'map' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" /> Map ({filtered.length})
          </button>
        </div>
      </div>

      {viewMode === 'map' ? (
        <LeafletMap
          center={
            filtered[0] ? [filtered[0].lat, filtered[0].lng] : [26.8467, 80.9462]
          }
          heightClass="h-[460px]"
          zoom={7}
          markers={filtered.map((c) => ({
            id: c.id,
            lat: c.lat,
            lng: c.lng,
            title: `${c.token} — ${c.shop_name}`,
            subtitle: `${c.district} | ${c.phone} | ${c.pipeline_stage}`
          }))}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => openDetail(c)}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500"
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
                </div>
                <StatusBadge status={c.sync_status} lang={lang} />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>Stage: {c.pipeline_stage}</span>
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
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-2 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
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
                className="rounded-lg border px-2.5 py-1 text-xs font-semibold"
              >
                Close
              </button>
            </div>

            {editing ? (
              <div className="mt-3 space-y-2">
                <input
                  value={editShopName}
                  onChange={(e) => setEditShopName(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-xs"
                  placeholder="Shop Name"
                />
                <input
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-xs"
                  placeholder="Phone"
                />
                <textarea
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-xs"
                  rows={2}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="rounded-lg bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white"
                  >
                    Save & Log History
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="rounded-lg border px-3 py-1.5 text-xs"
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
                <div><strong>Address:</strong> {selected.address}, {selected.district}</div>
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
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800 hover:bg-brand-100"
                    >
                      <Mail className="h-3.5 w-3.5" /> Email Token Receipt to Client
                    </button>
                    {mailNotice && <span className="ml-2 text-[11px] font-semibold text-emerald-700">{mailNotice}</span>}
                  </div>
                )}
              </div>
            )}

            {/* Files & Photos */}
            <div className="mt-4 border-t pt-3">
              <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">
                Captured Documents & Photos
              </h4>
              <div className="grid gap-2 sm:grid-cols-2">
                {selectedFiles.map((f) => {
                  const isPhoto = f.mime_type.startsWith('image/');
                  const localUrl = isPhoto ? URL.createObjectURL(f.blob) : null;
                  return (
                    <div key={f.id} className="rounded-xl border border-slate-200 p-2 text-xs">
                      <div className="mb-1 flex items-center justify-between gap-1">
                        <span className="font-semibold">{f.doc_type}</span>
                        <StatusBadge status={f.sync_status} lang={lang} isPhoto={isPhoto} />
                      </div>
                      {localUrl && (
                        <img
                          src={signedUrls[f.id] || localUrl}
                          alt={f.doc_type}
                          className="h-28 w-full rounded-lg object-cover"
                        />
                      )}
                      {f.storage_path && supabase && (
                        <button
                          type="button"
                          onClick={() => fetchSignedUrl(f.id, f.storage_path)}
                          className="mt-1 text-[11px] font-semibold text-brand-700"
                        >
                          Open Private Signed URL
                        </button>
                      )}
                    </div>
                  );
                })}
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
                    <div key={h.id} className="rounded-lg bg-slate-50 p-2 text-xs">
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
