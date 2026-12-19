import { useEffect, useState } from 'react';
import { Link2, ShieldAlert } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { linkedAccountSchema } from '../lib/validation';
import type { LinkedAccountRecord, Profile } from '../types';

export function LinkedAccountsView({
  profile,
  isOnline
}: {
  profile: Profile;
  isOnline: boolean;
}) {
  const [clients, setClients] = useState<Array<{ id: string; token: string; shop_name: string }>>([]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [accounts, setAccounts] = useState<LinkedAccountRecord[]>([]);

  const [accountType, setAccountType] = useState<LinkedAccountRecord['account_type']>('domain');
  const [identifier, setIdentifier] = useState('');
  const [linkedTo, setLinkedTo] = useState('');
  const [notes, setNotes] = useState('');
  const [recordedDate, setRecordedDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !isOnline) return;
    supabase
      .from('clients')
      .select('id, token, shop_name')
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (data && data.length > 0) {
          setClients(data);
          setSelectedClientId(data[0].id);
        }
      });
  }, [isOnline]);

  useEffect(() => {
    if (!supabase || !selectedClientId || !isOnline) return;
    supabase
      .from('linked_accounts')
      .select('*')
      .eq('client_id', selectedClientId)
      .order('recorded_date', { ascending: false })
      .then(({ data }) => {
        if (data) setAccounts(data as LinkedAccountRecord[]);
      });
  }, [selectedClientId, isOnline]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !selectedClientId) return;
    setError(null);
    const parsed = linkedAccountSchema.safeParse({
      account_type: accountType,
      identifier,
      linked_to: linkedTo,
      notes,
      recorded_date: recordedDate
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Invalid entry');
      return;
    }

    const { data, error: insErr } = await supabase
      .from('linked_accounts')
      .insert({
        client_id: selectedClientId,
        account_type: accountType,
        identifier: identifier.trim(),
        linked_to: linkedTo.trim(),
        notes: notes.trim() || null,
        recorded_date: recordedDate,
        created_by: profile.id
      })
      .select()
      .single();

    if (insErr) {
      setError(insErr.message);
      return;
    }
    if (data) setAccounts((prev) => [data as LinkedAccountRecord, ...prev]);
    setIdentifier('');
    setLinkedTo('');
    setNotes('');
  };

  if (!supabase || !isOnline) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center text-sm text-amber-900">
        Linked Accounts Registry requires online connection.
      </div>
    );
  }

  return (
    <div className="animate-fade-in space-y-4">
      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <span>
          Security Rule: Store labels and references only (e.g. &ldquo;owner@gmail.com linked to
          shrirammedical.in&rdquo;). Never store passwords, API keys, or secrets.
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <form
          onSubmit={handleAdd}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
        >
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Link2 className="h-4 w-4 text-brand-700" /> Add Linked Account Reference
          </h3>
          <select
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.token} — {c.shop_name}
              </option>
            ))}
          </select>
          <select
            value={accountType}
            onChange={(e) => setAccountType(e.target.value as LinkedAccountRecord['account_type'])}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="email">Email</option>
            <option value="phone">Phone</option>
            <option value="domain">Domain</option>
            <option value="github">GitHub</option>
            <option value="hosting">Hosting (Vercel)</option>
            <option value="analytics">Analytics / GBP</option>
            <option value="other">Other</option>
          </select>
          <input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="Identifier (e.g. shop@gmail.com or +9198...)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            required
          />
          <input
            value={linkedTo}
            onChange={(e) => setLinkedTo(e.target.value)}
            placeholder="Linked to (e.g. Cloudflare / Vercel / GitHub org)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            required
          />
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (optional, no secrets)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="date"
            value={recordedDate}
            onChange={(e) => setRecordedDate(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
          <button
            type="submit"
            className="w-full rounded-xl bg-brand-700 py-2.5 text-xs font-bold text-white"
          >
            Save Reference
          </button>
        </form>

        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-2">
          <h3 className="text-sm font-bold text-slate-900">Linked Accounts for Client</h3>
          {accounts.length === 0 ? (
            <p className="text-xs text-slate-500">No linked accounts recorded for this pharmacy yet.</p>
          ) : (
            <div className="space-y-2">
              {accounts.map((a) => (
                <div key={a.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold uppercase text-slate-700">
                      {a.account_type}
                    </span>
                    <span className="text-[11px] text-slate-500">{a.recorded_date}</span>
                  </div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {a.identifier} → {a.linked_to}
                  </div>
                  {a.notes && <div className="mt-0.5 text-slate-600">{a.notes}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
