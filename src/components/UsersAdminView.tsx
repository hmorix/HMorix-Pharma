import { useEffect, useState } from 'react';
import { Link2, Mail, Send, Shield, UserPlus, Users } from 'lucide-react';
import { adminCreateUserApi, sendAgencyEmailApi } from '../lib/emailClient';
import { supabase } from '../lib/supabase';
import type { Profile, UserRole } from '../types';

export function UsersAdminView({ isOnline }: { isOnline: boolean }) {
  const [users, setUsers] = useState<Profile[]>([]);
  const [clients, setClients] = useState<
    Array<{ id: string; token: string; shop_name: string; client_user_id: string | null }>
  >([]);

  // Add User state
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('field_agent');
  const [newAgentCode, setNewAgentCode] = useState('');
  const [linkClientId, setLinkClientId] = useState('');
  const [sendWelcome, setSendWelcome] = useState(true);
  const [creating, setCreating] = useState(false);

  // Link store state
  const [selectedClientId, setSelectedClientId] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');

  // Custom Email state
  const [mailTo, setMailTo] = useState('');
  const [mailSubject, setMailSubject] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [sendingMail, setSendingMail] = useState(false);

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

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    setCreating(true);
    try {
      const res = await adminCreateUserApi({
        full_name: newFullName,
        email: newEmail.trim() || undefined,
        phone: newPhone.trim() || undefined,
        password: newPassword,
        role: newRole,
        agent_code: newAgentCode.trim() || undefined,
        client_id: linkClientId || undefined,
        send_welcome_email: sendWelcome
      });
      setNewFullName('');
      setNewEmail('');
      setNewPhone('');
      setNewPassword('');
      setNewAgentCode('');
      setLinkClientId('');
      setMsg(
        res.emailSent
          ? 'User created and welcome email sent via Google Gmail!'
          : res.emailError
          ? `User created, but email failed: ${res.emailError}`
          : 'User created and activated!'
      );
      await loadAll();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to create user');
    } finally {
      setCreating(false);
    }
  };

  const handleSendCustomEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    setSendingMail(true);
    try {
      await sendAgencyEmailApi({
        to: mailTo.trim(),
        template: 'custom',
        subject: mailSubject.trim(),
        message: mailBody.trim()
      });
      setMailTo('');
      setMailSubject('');
      setMailBody('');
      setMsg('Email sent via Gmail SMTP!');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to send email');
    } finally {
      setSendingMail(false);
    }
  };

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
        Team, User Creation & Email Service require online connectivity.
      </div>
    );
  }

  return (
    <div className="animate-fade-in space-y-4">
      {msg && (
        <p className="rounded-2xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">{msg}</p>
      )}
      {err && (
        <p className="rounded-2xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{err}</p>
      )}

      {/* ADD USER FORM */}
      <form
        onSubmit={handleCreateUser}
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <UserPlus className="h-4 w-4 text-brand-700" /> Add User & Send Welcome Email
        </h3>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <input
            required
            value={newFullName}
            onChange={(e) => setNewFullName(e.target.value)}
            placeholder="Full Name *"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
          <input
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="Email (required for email invite)"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
          <input
            type="tel"
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            placeholder="10-digit Mobile (optional)"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
          <input
            required
            minLength={8}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Initial Password (min 8 chars) *"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as UserRole)}
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-semibold"
          >
            <option value="field_agent">Field Agent</option>
            <option value="developer">Developer</option>
            <option value="client">Client (Pharmacy Owner)</option>
            <option value="super_admin">Super Admin</option>
          </select>
          <input
            value={newAgentCode}
            onChange={(e) => setNewAgentCode(e.target.value)}
            placeholder="Agent Code (e.g. AGT-02, optional)"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
        </div>

        {newRole === 'client' && clients.length > 0 && (
          <select
            value={linkClientId}
            onChange={(e) => setLinkClientId(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          >
            <option value="">-- Optional: Auto-link to Pharmacy Store --</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.token} — {c.shop_name}
              </option>
            ))}
          </select>
        )}

        <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={sendWelcome}
            onChange={(e) => setSendWelcome(e.target.checked)}
            className="h-4 w-4 accent-brand-700"
          />
          Send welcome email via Google Gmail (hmorix.in@gmail.com)
        </label>

        <button
          type="submit"
          disabled={creating}
          className="w-full rounded-xl bg-brand-700 py-2.5 text-xs font-bold text-white disabled:opacity-50"
        >
          {creating ? 'Creating User...' : 'Create User Account'}
        </button>
      </form>

      {/* SEND EMAIL PANEL */}
      <form
        onSubmit={handleSendCustomEmail}
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Mail className="h-4 w-4 text-brand-700" /> Send Email via Google SMTP
        </h3>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <input
            required
            type="email"
            value={mailTo}
            onChange={(e) => setMailTo(e.target.value)}
            placeholder="Recipient Email *"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
          <input
            required
            value={mailSubject}
            onChange={(e) => setMailSubject(e.target.value)}
            placeholder="Subject *"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
          />
        </div>
        <textarea
          required
          rows={3}
          value={mailBody}
          onChange={(e) => setMailBody(e.target.value)}
          placeholder="Message body..."
          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs"
        />
        <button
          type="submit"
          disabled={sendingMail}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {sendingMail ? 'Sending...' : 'Send Email'}
        </button>
      </form>

      {/* REGISTERED USERS LIST */}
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

      {/* LINK EXISTING USER TO PHARMACY */}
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
    </div>
  );
}
