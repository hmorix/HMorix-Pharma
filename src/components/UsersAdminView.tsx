import { useEffect, useState } from 'react';
import { Link2, Shield, Users } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Profile, UserRole } from '../types';

export function UsersAdminView({ isOnline }: { isOnline: boolean }) {
  const [users, setUsers] = useState<Profile[]>([]);
  const [clients, setClients] = useState<Array<{ id: string; token: string; shop_name: string; client_user_id: string | null }>>([]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadAll = async () => {
    if (!supabase || !isOnline) return;
    const { data: profs } = await supabase
      .from('profiles')
      .select('id, role, full_name, phone, email, agent_code, biometric_enabled')
      .order('created_at', { ascending: false });
    if (profs) {
      setUsers(profs as Profile[]);
      if (!selectedUserId && profs[0]) setSelectedUserId(profs[0].id);
    }

    const { data: cls } = await supabase
      .from('clients')
      .select('id, token, shop_name, client_user_id')
      .order('created_at', { ascending: false });
    if (cls) {
      setClients(cls);
      if (!selectedClientId && cls[0]) setSelectedClientId(cls[0].id);
    }
  };

  useEffect(() => {
    loadAll();
  }, [isOnline]);

  const handleRoleChange = async (userId: string, role: UserRole) => {
    if (!supabase) return;
    setMsg(null);
    setErr(null);
    const code = role === 'field_agent' ? `AGT-${userId.slice(0, 4).toUpperCase()}` : null;
    const { error } = await supabase.rpc('admin_update_user_role', {
      p_target_user_id: userId,
      p_new_role: role,
      p_agent_code: code
    });
    if (error) {
      setErr(error.message);
      return;
    }
    setMsg(`Updated user role to ${role}`);
    await loadAll();
  };

  const handleLinkClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !selectedClientId || !selectedUserId) return;
    setMsg(null);
    setErr(null);
    const { error } = await supabase.rpc('link_client_user_account', {
      p_client_id: selectedClientId,
      p_client_user_id: selectedUserId
    });
    if (error) {
      setErr(error.message);
      return;
    }
    setMsg('Linked user account to pharmacy portal.');
    await loadAll();
  };

  if (!supabase || !isOnline) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center text-sm text-amber-900">
        Team & Role Management requires online connectivity.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
          <Users className="h-4 w-4 text-brand-700" /> Registered Accounts & Role Assignment
        </h3>
        <div className="space-y-2">
          {users.map((u) => (
            <div
              key={u.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 p-3 text-xs"
            >
              <div>
                <div className="font-bold text-slate-900">{u.full_name}</div>
                <div className="text-slate-600">
                  {u.email || u.phone || u.id.slice(0, 8)} {u.agent_code ? `• ${u.agent_code}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Shield className="h-3.5 w-3.5 text-brand-700" />
                <select
                  value={u.role}
                  onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                  className="rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="super_admin">Super Admin</option>
                  <option value="field_agent">Field Agent</option>
                  <option value="developer">Developer</option>
                  <option value="client">Client (Pharmacy)</option>
                </select>
              </div>
            </div>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleLinkClient}
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Link2 className="h-4 w-4 text-brand-700" /> Link Client Account to Pharmacy Store
        </h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.token} — {c.shop_name}
              </option>
            ))}
          </select>
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name} ({u.email || u.phone})
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="rounded-xl bg-brand-700 px-4 py-2.5 text-xs font-bold text-white"
        >
          Link User to Store Portal
        </button>
      </form>

      {msg && <p className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">{msg}</p>}
      {err && <p className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{err}</p>}
    </div>
  );
}
