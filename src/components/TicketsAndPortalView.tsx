import { useEffect, useState } from 'react';
import { Bell, CheckCircle2, MessageSquare, Plus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { compressImageBlob } from '../lib/imageCompress';
import { supportTicketSchema, validateUploadFile } from '../lib/validation';
import { PIPELINE_STAGES, type PipelineStage, type Profile, type SupportTicket } from '../types';

interface CommentRow {
  id: string;
  author_name: string;
  author_role: string;
  body: string;
  created_at: string;
}

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}

export function TicketsAndPortalView({
  profile,
  isOnline
}: {
  profile: Profile;
  isOnline: boolean;
}) {
  const isClient = profile.role === 'client';
  const [myClient, setMyClient] = useState<{
    id: string;
    token: string;
    shop_name: string;
    pipeline_stage: PipelineStage;
  } | null>(null);
  const [clientsList, setClientsList] = useState<Array<{ id: string; token: string; shop_name: string }>>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [clientIdInput, setClientIdInput] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    if (!supabase || !isOnline) return;
    if (isClient) {
      const { data: c } = await supabase
        .from('clients')
        .select('id, token, shop_name, pipeline_stage')
        .eq('client_user_id', profile.id)
        .maybeSingle();
      if (c) {
        setMyClient(c as typeof myClient);
        setClientIdInput(c.id);
      }
    } else {
      const { data: cs } = await supabase
        .from('clients')
        .select('id, token, shop_name')
        .order('created_at', { ascending: false });
      if (cs) {
        setClientsList(cs);
        if (!clientIdInput && cs[0]) setClientIdInput(cs[0].id);
      }
    }

    const { data: tData } = await supabase
      .from('support_tickets')
      .select('*')
      .order('created_at', { ascending: false });
    if (tData) setTickets(tData as SupportTicket[]);

    const { data: nData } = await supabase
      .from('notifications')
      .select('id, title, body, is_read, created_at')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(10);
    if (nData) setNotifications(nData as NotificationRow[]);
  };

  useEffect(() => {
    loadData();
  }, [isOnline]);

  const openTicket = async (tk: SupportTicket) => {
    setSelectedTicket(tk);
    if (!supabase) return;
    const { data } = await supabase
      .from('ticket_comments')
      .select('id, author_name, author_role, body, created_at')
      .eq('ticket_id', tk.id)
      .order('created_at', { ascending: true });
    if (data) setComments(data as CommentRow[]);
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !clientIdInput) return;
    setError(null);
    const check = supportTicketSchema.safeParse({ title, description, priority });
    if (!check.success) {
      setError(check.error.issues[0]?.message || 'Invalid ticket details');
      return;
    }

    let photoPath: string | null = null;
    if (photoFile) {
      const errMsg = validateUploadFile(photoFile);
      if (errMsg) {
        setError(errMsg);
        return;
      }
      const compressed = await compressImageBlob(photoFile);
      const path = `${clientIdInput}/tickets/${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await supabase.storage
        .from('pharma-docs')
        .upload(path, compressed, { contentType: 'image/jpeg' });
      if (upErr) {
        setError(upErr.message);
        return;
      }
      photoPath = path;
    }

    const { error: insErr } = await supabase.from('support_tickets').insert({
      client_id: clientIdInput,
      created_by: profile.id,
      title,
      description,
      priority,
      photo_path: photoPath
    });
    if (insErr) {
      setError(insErr.message);
      return;
    }
    setTitle('');
    setDescription('');
    setPhotoFile(null);
    await loadData();
  };

  const handleUpdateTicketStatus = async (status: SupportTicket['status']) => {
    if (!supabase || !selectedTicket) return;
    await supabase
      .from('support_tickets')
      .update({ status, assigned_to: profile.id, updated_at: new Date().toISOString() })
      .eq('id', selectedTicket.id);

    await supabase.from('notifications').insert({
      user_id: selectedTicket.created_by,
      title: `Ticket "${selectedTicket.title}" updated`,
      body: `Status changed to ${status} by ${profile.full_name}`,
      link_tab: 'tickets'
    });
    setSelectedTicket({ ...selectedTicket, status });
    await loadData();
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !selectedTicket || !replyBody.trim()) return;
    await supabase.from('ticket_comments').insert({
      ticket_id: selectedTicket.id,
      author_id: profile.id,
      author_name: profile.full_name,
      author_role: profile.role,
      body: replyBody.trim()
    });
    setReplyBody('');
    await openTicket(selectedTicket);
  };

  if (!supabase || !isOnline) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center text-sm text-amber-900">
        Client Portal & Support Ticket Inbox require online connection & Supabase credentials.
      </div>
    );
  }

  const visibleTickets = tickets.filter(
    (tk) => statusFilter === 'all' || tk.status === statusFilter
  );

  return (
    <div className="animate-fade-in space-y-4">
      {/* Client Live Pipeline Progress */}
      {isClient && myClient && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">{myClient.shop_name}</h2>
              <p className="text-xs text-slate-500">Token: {myClient.token}</p>
            </div>
            <span className="rounded-full bg-brand-100 px-3 py-1 text-xs font-bold text-brand-900">
              {myClient.pipeline_stage}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            {PIPELINE_STAGES.map((st, idx) => {
              const reached = idx <= PIPELINE_STAGES.indexOf(myClient.pipeline_stage);
              return (
                <div
                  key={st}
                  className={`rounded-xl border p-2 text-center text-[11px] font-semibold ${
                    reached
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 text-slate-400'
                  }`}
                >
                  {reached && <CheckCircle2 className="mx-auto mb-1 h-4 w-4 text-emerald-600" />}
                  {st}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* In-app notifications */}
      {notifications.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Bell className="h-3.5 w-3.5 text-brand-700" /> Notifications
          </div>
          <div className="space-y-1">
            {notifications.slice(0, 3).map((n) => (
              <div key={n.id} className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                <strong>{n.title}:</strong> {n.body}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Raise Ticket Form */}
        <form
          onSubmit={handleCreateTicket}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
        >
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Plus className="h-4 w-4 text-brand-700" /> Raise Support Ticket
          </h3>
          {!isClient && (
            <select
              value={clientIdInput}
              onChange={(e) => setClientIdInput(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            >
              {clientsList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.token} — {c.shop_name}
                </option>
              ))}
            </select>
          )}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Issue title"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            required
          />
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe website change, licence update, or issue..."
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            required
          />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as typeof priority)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="low">Low Priority</option>
            <option value="medium">Medium Priority</option>
            <option value="high">High Priority</option>
            <option value="urgent">Urgent</option>
          </select>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
            className="w-full text-xs"
          />
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <button
            type="submit"
            className="w-full rounded-xl bg-brand-700 py-2.5 text-xs font-bold text-white"
          >
            Submit Ticket
          </button>
        </form>

        {/* Ticket Inbox */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Support Tickets</h3>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
            >
              <option value="all">All Status</option>
              <option value="Open">Open</option>
              <option value="In progress">In progress</option>
              <option value="Resolved">Resolved</option>
            </select>
          </div>

          <div className="space-y-2">
            {visibleTickets.map((tk) => (
              <button
                key={tk.id}
                type="button"
                onClick={() => openTicket(tk)}
                className={`w-full rounded-xl border p-3 text-left text-xs ${
                  selectedTicket?.id === tk.id
                    ? 'border-brand-600 bg-brand-50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{tk.title}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold">
                    {tk.status} • {tk.priority}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-slate-600">{tk.description}</p>
              </button>
            ))}
          </div>

          {selectedTicket && (
            <div className="space-y-3 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-xs font-bold">
                  <MessageSquare className="h-3.5 w-3.5" /> Conversation: {selectedTicket.title}
                </h4>
                {!isClient && (
                  <div className="flex gap-1">
                    {(['Open', 'In progress', 'Resolved'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleUpdateTicketStatus(st)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                          selectedTicket.status === st
                            ? 'bg-brand-700 text-white'
                            : 'border border-slate-300 text-slate-700'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {comments.map((cm) => (
                  <div key={cm.id} className="rounded-lg bg-slate-50 p-2 text-xs">
                    <div className="font-semibold">
                      {cm.author_name} ({cm.author_role})
                    </div>
                    <div className="text-slate-700">{cm.body}</div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddComment} className="flex gap-2">
                <input
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Write a reply..."
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
                >
                  Reply
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
