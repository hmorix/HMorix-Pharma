import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ClipboardCheck,
  CloudUpload,
  FilePlus2,
  Link2,
  LogOut,
  MapPin,
  MessageSquare,
  Shield,
  Wifi,
  WifiOff,
  Wrench
} from 'lucide-react';
import { db, DEFAULT_FSDA_CHECKLIST, requestPersistentStorage } from './lib/db';
import { supabase } from './lib/supabase';
import { processSyncQueue } from './lib/syncEngine';
import { t, type Lang } from './i18n/translations';
import { LoginView } from './components/LoginView';
import { RegistrationWizard } from './components/RegistrationWizard';
import { ClientsAndMapView } from './components/ClientsAndMapView';
import { SyncQueueView } from './components/SyncQueueView';
import { DeveloperPipelineView } from './components/DeveloperPipelineView';
import { TicketsAndPortalView } from './components/TicketsAndPortalView';
import { LinkedAccountsView } from './components/LinkedAccountsView';
import { FsdaAdminView } from './components/FsdaAdminView';
import { SecuritySettingsView } from './components/SecuritySettingsView';
import type { Profile, UserRole } from './types';

type TabKey =
  | 'register'
  | 'clients'
  | 'sync'
  | 'pipeline'
  | 'tickets'
  | 'accounts'
  | 'fsda'
  | 'security';

export default function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('register');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [autoSync, setAutoSync] = useState<boolean>(true);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);

  const pendingCount = useLiveQuery(() => db.syncQueue.count(), []) || 0;

  useEffect(() => {
    requestPersistentStorage();
    db.fsdaChecklist.count().then((cnt) => {
      if (cnt === 0) db.fsdaChecklist.bulkPut(DEFAULT_FSDA_CHECKLIST);
    });
    db.settings.get('auto_sync').then((row) => {
      if (row) setAutoSync(row.value === 'true');
    });

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const sb = supabase;
    if (sb) {
      sb.auth.getSession().then(async ({ data }) => {
        if (data.session?.user) {
          const { data: prof } = await sb
            .from('profiles')
            .select('*')
            .eq('id', data.session.user.id)
            .maybeSingle();
          if (prof) {
            const p = prof as Profile;
            setProfile(p);
            if (p.role === 'client') setActiveTab('tickets');
          }
        }
      });
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Sync FSDA checklist from Supabase when online
  useEffect(() => {
    if (!supabase || !isOnline || !profile) return;
    supabase
      .from('fsda_checklist_items')
      .select('*')
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) {
          db.fsdaChecklist.bulkPut(data);
        }
      });
  }, [isOnline, profile?.id]);

  // Auto-sync when back online
  useEffect(() => {
    if (!isOnline || !autoSync || !profile || !supabase || pendingCount === 0) return;
    processSyncQueue(profile.id).then((res) => {
      if (res.clientsSynced > 0 || res.filesSynced > 0) {
        setSyncBanner(`Auto-synced ${res.clientsSynced} client(s) & ${res.filesSynced} file(s).`);
        setTimeout(() => setSyncBanner(null), 4000);
      }
    });
  }, [isOnline, autoSync, pendingCount, profile?.id]);

  const handleToggleAutoSync = async (val: boolean) => {
    setAutoSync(val);
    await db.settings.put({ key: 'auto_sync', value: String(val) });
  };

  const handleDemoLogin = (role: UserRole) => {
    const names: Record<UserRole, string> = {
      super_admin: 'HMorix Owner (Demo)',
      field_agent: 'UP Field Agent 01',
      developer: 'HMorix Dev 01',
      client: 'Shri Ram Medical (Client)'
    };
    const demoProfile: Profile = {
      id: `00000000-0000-0000-0000-00000000000${
        role === 'super_admin' ? '1' : role === 'field_agent' ? '2' : role === 'developer' ? '3' : '4'
      }`,
      role,
      full_name: names[role],
      agent_code: role === 'field_agent' ? 'AGT-UP01' : 'ADM-01',
      biometric_enabled: false
    };
    setProfile(demoProfile);
    setActiveTab(role === 'client' ? 'tickets' : role === 'developer' ? 'pipeline' : 'register');
  };

  const handleSignOut = async () => {
    if (supabase) await supabase.auth.signOut();
    setProfile(null);
  };

  if (!profile) {
    return (
      <LoginView
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
        onDemoLogin={handleDemoLogin}
        onAuthenticated={(prof) => {
          setProfile(prof);
          setActiveTab(prof.role === 'client' ? 'tickets' : 'register');
        }}
      />
    );
  }

  const isClient = profile.role === 'client';
  const navItems: Array<{ key: TabKey; label: string; icon: typeof FilePlus2; show: boolean }> = [
    { key: 'register', label: t(lang, 'navRegister'), icon: FilePlus2, show: !isClient },
    { key: 'clients', label: t(lang, 'navClients'), icon: MapPin, show: !isClient },
    {
      key: 'sync',
      label: `${t(lang, 'navSync')}${pendingCount > 0 ? ` (${pendingCount})` : ''}`,
      icon: CloudUpload,
      show: !isClient
    },
    {
      key: 'pipeline',
      label: t(lang, 'navPipeline'),
      icon: Wrench,
      show: profile.role === 'super_admin' || profile.role === 'developer'
    },
    {
      key: 'tickets',
      label: isClient ? t(lang, 'navPortal') : t(lang, 'navTickets'),
      icon: MessageSquare,
      show: true
    },
    { key: 'accounts', label: t(lang, 'navAccounts'), icon: Link2, show: !isClient },
    {
      key: 'fsda',
      label: t(lang, 'navFsdaAdmin'),
      icon: ClipboardCheck,
      show: profile.role === 'super_admin'
    },
    { key: 'security', label: t(lang, 'navSettings'), icon: Shield, show: true }
  ];

  return (
    <div className="min-h-screen bg-slate-100 pb-20">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 border-b border-brand-800 bg-brand-900 text-white shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-bold tracking-tight">{t(lang, 'appTitle')}</span>
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold uppercase">
                {profile.role.replace('_', ' ')}
              </span>
            </div>
            <p className="text-[11px] text-brand-100">{profile.full_name}</p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                isOnline ? 'bg-emerald-500/20 text-emerald-100' : 'bg-amber-500/30 text-amber-100'
              }`}
            >
              {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {isOnline ? t(lang, 'online') : t(lang, 'offline')}
            </span>
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
              className="rounded-lg border border-white/25 px-2.5 py-1 text-xs font-semibold"
            >
              {lang === 'en' ? 'हिंदी' : 'EN'}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20"
              title={t(lang, 'signOut')}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 pb-2">
          {navItems
            .filter((i) => i.show)
            .map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === item.key
                      ? 'bg-white text-brand-900 shadow-sm'
                      : 'text-brand-100 hover:bg-white/10'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4">
        {syncBanner && (
          <div className="mb-3 rounded-xl border border-emerald-300 bg-emerald-50 p-2.5 text-xs font-semibold text-emerald-900">
            {syncBanner}
          </div>
        )}

        {activeTab === 'register' && (
          <RegistrationWizard
            lang={lang}
            profile={profile}
            onRegistered={() => {}}
          />
        )}
        {activeTab === 'clients' && <ClientsAndMapView lang={lang} profile={profile} />}
        {activeTab === 'sync' && (
          <SyncQueueView
            lang={lang}
            profile={profile}
            autoSync={autoSync}
            onToggleAutoSync={handleToggleAutoSync}
            isOnline={isOnline}
          />
        )}
        {activeTab === 'pipeline' && (
          <DeveloperPipelineView lang={lang} profile={profile} isOnline={isOnline} />
        )}
        {activeTab === 'tickets' && <TicketsAndPortalView profile={profile} isOnline={isOnline} />}
        {activeTab === 'accounts' && <LinkedAccountsView profile={profile} isOnline={isOnline} />}
        {activeTab === 'fsda' && <FsdaAdminView isOnline={isOnline} />}
        {activeTab === 'security' && <SecuritySettingsView profile={profile} />}
      </main>
    </div>
  );
}
