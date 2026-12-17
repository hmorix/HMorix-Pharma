import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus } from 'lucide-react';
import { db, DEFAULT_FSDA_CHECKLIST } from '../lib/db';
import { supabase } from '../lib/supabase';
import type { FsdaChecklistItem } from '../types';

export function FsdaAdminView({ isOnline }: { isOnline: boolean }) {
  const items = useLiveQuery(() => db.fsdaChecklist.orderBy('sort_order').toArray(), []) || [];
  const displayItems = items.length > 0 ? items : DEFAULT_FSDA_CHECKLIST;

  const [code, setCode] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [titleHi, setTitleHi] = useState('');
  const [category, setCategory] = useState<FsdaChecklistItem['category']>('licence');
  const [noticeRef, setNoticeRef] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const newItem: FsdaChecklistItem = {
      id: crypto.randomUUID(),
      code: code.trim().toUpperCase().replace(/\s+/g, '_'),
      title_en: titleEn.trim(),
      title_hi: titleHi.trim() || titleEn.trim(),
      category,
      is_mandatory: true,
      is_active: true,
      sort_order: displayItems.length + 1,
      notice_reference: noticeRef.trim() || null
    };

    if (supabase && isOnline) {
      const { error } = await supabase.from('fsda_checklist_items').insert(newItem);
      if (error) {
        setMsg(error.message);
        return;
      }
    }
    await db.fsdaChecklist.put(newItem);
    setCode('');
    setTitleEn('');
    setTitleHi('');
    setNoticeRef('');
    setMsg('New FSDA compliance rule added and synced to field checklist.');
  };

  const toggleActive = async (item: FsdaChecklistItem) => {
    const next = !item.is_active;
    await db.fsdaChecklist.update(item.id, { is_active: next });
    if (supabase && isOnline) {
      await supabase.from('fsda_checklist_items').update({ is_active: next }).eq('id', item.id);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <form onSubmit={handleAdd} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
          <Plus className="h-4 w-4 text-brand-700" /> Add UP FSDA Notice Rule
        </h3>
        <input
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Rule code (e.g. FSDA_2026_QR)"
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          required
          value={titleEn}
          onChange={(e) => setTitleEn(e.target.value)}
          placeholder="Checklist requirement (English)"
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          value={titleHi}
          onChange={(e) => setTitleHi(e.target.value)}
          placeholder="हिंदी विवरण (Hindi)"
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as FsdaChecklistItem['category'])}
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="licence">Licence</option>
          <option value="pharmacist">Pharmacist</option>
          <option value="dpdp">DPDP</option>
          <option value="website">Website</option>
          <option value="stock">Stock</option>
        </select>
        <input
          value={noticeRef}
          onChange={(e) => setNoticeRef(e.target.value)}
          placeholder="UP FSDA Circular / Rule Reference"
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />
        {msg && <p className="text-xs font-semibold text-emerald-700">{msg}</p>}
        <button
          type="submit"
          className="w-full rounded-xl bg-brand-700 py-2.5 text-xs font-bold text-white"
        >
          Save FSDA Rule
        </button>
      </form>

      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-2">
        <h3 className="text-sm font-bold text-slate-900">Active UP FSDA Compliance Checklist</h3>
        {displayItems.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-xs"
          >
            <div>
              <div className="font-bold text-slate-900">
                [{item.code}] {item.title_en}
              </div>
              <div className="text-slate-600">{item.title_hi}</div>
              {item.notice_reference && (
                <div className="text-[11px] text-slate-400">{item.notice_reference}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => toggleActive(item)}
              className={`rounded-lg px-2.5 py-1 font-semibold ${
                item.is_active
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-200 text-slate-600'
              }`}
            >
              {item.is_active ? 'Active' : 'Disabled'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
