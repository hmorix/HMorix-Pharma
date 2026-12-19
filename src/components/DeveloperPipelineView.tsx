import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { sendAgencyEmailApi } from '../lib/emailClient';
import { supabase } from '../lib/supabase';
import { PIPELINE_STAGES, type PipelineStage, type Profile } from '../types';
import { t, type Lang } from '../i18n/translations';

const AUDIT_ITEMS = [
  { key: 'drug_licence', label: 'Form 20/21 Drug Licence numbers & validity verified' },
  { key: 'pharmacist_verified', label: 'Pharmacist details & live photo match certificate' },
  { key: 'docs_uploaded', label: 'All signed agreement PDF & shop photos uploaded' },
  { key: 'privacy_policy', label: 'DPDP Act 2023 Privacy Policy & Consent timestamp verified' },
  { key: 'compliance_footer', label: 'Website footer shows Licence No, Pharmacist & UP Address' },
  { key: 'no_schedule_x', label: 'No unlawful Schedule H/H1/X online sale enabled' }
] as const;

interface PipelineClientRow {
  id: string;
  token: string;
  shop_name: string;
  district: string;
  email?: string | null;
  pipeline_stage: PipelineStage;
  audit_checklist_state: Record<string, boolean>;
}

interface AuditLogRow {
  id: string;
  actor_name: string;
  from_stage?: string;
  to_stage: string;
  device_info: string;
  created_at: string;
}

export function DeveloperPipelineView({
  lang,
  isOnline
}: {
  lang: Lang;
  profile: Profile;
  isOnline: boolean;
}) {
  const [clients, setClients] = useState<PipelineClientRow[]>([]);
  const [selected, setSelected] = useState<PipelineClientRow | null>(null);
  const [auditChecks, setAuditChecks] = useState<Record<string, boolean>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [pin, setPin] = useState('');
  const [mustChangePin, setMustChangePin] = useState(false);
  const [currentPin, setCurrentPin] = useState('123456');
  const [newPin, setNewPin] = useState('');
  const [targetStage, setTargetStage] = useState<PipelineStage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadClients = async () => {
    if (!supabase || !isOnline) return;
    const { data } = await supabase
      .from('clients')
      .select('id, token, shop_name, district, email, pipeline_stage, audit_checklist_state')
      .order('created_at', { ascending: false });
    if (data) setClients(data as PipelineClientRow[]);

    const { data: pinStatus } = await supabase.rpc('get_pin_status');
    if (pinStatus?.must_change) setMustChangePin(true);
  };

  useEffect(() => {
    loadClients();
  }, [isOnline]);

  const selectClient = async (c: PipelineClientRow) => {
    setSelected(c);
    setAuditChecks(c.audit_checklist_state || {});
    setError(null);
    setNotice(null);
    if (supabase) {
      const { data } = await supabase
        .from('audit_log')
        .select('id, actor_name, from_stage, to_stage, device_info, created_at')
        .eq('client_id', c.id)
        .order('created_at', { ascending: false });
      if (data) setAuditLogs(data as AuditLogRow[]);
    }
  };

  const handleChangeDefaultPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const { error: err } = await supabase.rpc('change_approver_pin', {
        p_current_pin: currentPin,
        p_new_pin: newPin
      });
      if (err) throw new Error(err.message);
      setMustChangePin(false);
      setNewPin('');
      setNotice('Approver PIN updated securely (bcrypt hashed in Postgres).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN change failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceStage = async () => {
    if (!supabase || !selected || !targetStage) return;
    if (targetStage === 'Documents verified') {
      const allTicked = AUDIT_ITEMS.every((i) => auditChecks[i.key]);
      if (!allTicked) {
        setError('Complete all FSDA + DPDP audit checklist items before passing audit stage.');
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const deviceInfo = `${navigator.platform || 'Web'} | ${navigator.userAgent.slice(0, 50)}`;
      const { error: rpcErr } = await supabase.rpc('verify_and_advance_stage', {
        p_client_id: selected.id,
        p_to_stage: targetStage,
        p_pin: pin,
        p_device_info: deviceInfo,
        p_audit_checklist: auditChecks
      });
      if (rpcErr) {
        if (rpcErr.message.includes('PIN_CHANGE_REQUIRED')) {
          setMustChangePin(true);
        }
        throw new Error(rpcErr.message);
      }
      if (selected.email) {
        sendAgencyEmailApi({
          to: selected.email,
          template: 'stage_update',
          data: {
            shopName: selected.shop_name,
            token: selected.token,
            stage: targetStage
          }
        }).catch(() => {});
      }
      setPin('');
      setTargetStage(null);
      setNotice(`Stage updated to "${targetStage}" and logged to audit_log.`);
      await loadClients();
      await selectClient({ ...selected, pipeline_stage: targetStage, audit_checklist_state: auditChecks });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN verification failed');
    } finally {
      setBusy(false);
    }
  };

  if (!isOnline || !supabase) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center text-sm font-medium text-amber-900">
        Developer Pipeline is Online-Only (requires live Postgres bcrypt PIN verification & audit_log).
      </div>
    );
  }

  return (
    <div className="animate-fade-in space-y-4">
      {mustChangePin && (
        <form
          onSubmit={handleChangeDefaultPin}
          className="space-y-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
            <Lock className="h-4 w-4" />
            {t(lang, 'pinMustChange')}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="password"
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value)}
              placeholder="Current PIN (default 123456)"
              className="rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs"
              maxLength={6}
            />
            <input
              type="password"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="New 6-digit PIN (not 123456)"
              className="rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs"
              maxLength={6}
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-amber-700 px-4 py-2 text-xs font-bold text-white"
          >
            {t(lang, 'changePin')}
          </button>
        </form>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
          <h3 className="text-xs font-bold uppercase text-slate-600">Clients in Pipeline</h3>
          {clients.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => selectClient(c)}
              className={`w-full rounded-xl border p-3 text-left text-xs ${
                selected?.id === c.id
                  ? 'border-brand-600 bg-brand-50'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-brand-900">{c.token}</span>
                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold">
                  {c.pipeline_stage}
                </span>
              </div>
              <div className="mt-1 font-semibold text-slate-800">{c.shop_name}</div>
            </button>
          ))}
        </div>

        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-2">
          {!selected ? (
            <p className="text-xs text-slate-500">Select a pharmacy on the left to manage pipeline stages.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {selected.token} — {selected.shop_name}
                  </h3>
                  <p className="text-xs text-slate-600">Current Stage: {selected.pipeline_stage}</p>
                </div>
              </div>

              {/* Stages Progress */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {PIPELINE_STAGES.map((stage, idx) => {
                  const currentIdx = PIPELINE_STAGES.indexOf(selected.pipeline_stage);
                  const done = idx <= currentIdx;
                  return (
                    <button
                      key={stage}
                      type="button"
                      onClick={() => setTargetStage(stage)}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        done
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-500'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold">{idx + 1}.</span>
                        {done && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                      </div>
                      <div className="mt-1 font-semibold">{stage}</div>
                    </button>
                  );
                })}
              </div>

              {/* FSDA + DPDP Audit Checklist */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase text-slate-700">
                  <ShieldCheck className="h-4 w-4 text-brand-700" />
                  FSDA + DPDP Audit Checklist (Tick Individually)
                </h4>
                <div className="space-y-1.5">
                  {AUDIT_ITEMS.map((item) => (
                    <label key={item.key} className="flex items-center gap-2 text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={Boolean(auditChecks[item.key])}
                        onChange={(e) =>
                          setAuditChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))
                        }
                        className="h-4 w-4 accent-brand-700"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* 6-digit PIN Approver Box */}
              {targetStage && (
                <div className="rounded-xl border border-brand-300 bg-brand-50 p-3">
                  <div className="mb-2 text-xs font-bold text-brand-950">
                    Approve transition to &ldquo;{targetStage}&rdquo; — {t(lang, 'pinRequired')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder="6-digit PIN"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tracking-widest"
                    />
                    <button
                      type="button"
                      disabled={busy || pin.length !== 6}
                      onClick={handleAdvanceStage}
                      className="rounded-xl bg-brand-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      Verify PIN & Pass Stage
                    </button>
                  </div>
                </div>
              )}

              {notice && <p className="rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800">{notice}</p>}
              {error && <p className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{error}</p>}

              {/* Audit Log */}
              <div className="border-t pt-3">
                <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">Stage Audit Log</h4>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No stage transitions logged yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {auditLogs.map((a) => (
                      <div key={a.id} className="rounded-lg bg-slate-50 p-2 text-xs">
                        <span className="font-semibold">
                          {a.from_stage || '-'} → {a.to_stage}
                        </span>{' '}
                        by {a.actor_name}
                        <div className="text-[11px] text-slate-500">
                          {new Date(a.created_at).toLocaleString('en-IN')} • {a.device_info}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
