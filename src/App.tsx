import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ClipboardCheck,
  CloudUpload,
  FilePlus2,
  Link2,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Shield,
  Users,
  Wifi,
  WifiOff,
  Wrench,
  X
} from 'lucide-react';
import { db, DEFAULT_FSDA_CHECKLIST, requestPersistentStorage } from './lib/db';
import { updateBiometricVaultToken } from './lib/biometrics';
import { registerSameDevice } from './lib/device';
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
import { UsersAdminView } from './components/UsersAdminView';
import type { Profile } from './types';

type TabKey =
  | 'register'
  | 'clients'
  | 'sync'
  | 'pipeline'
  | 'tickets'
  | 'accounts'
  | 'fsda'
  | 'team'
  | 'security';

export default function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authBooting, setAuthBooting] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<TabKey>('register');
  const [moreSheetOpen, setMoreSheetOpen] = useState<boolean>(false);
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

    const cacheProfile = async (p: Profile) => {
      await db.settings.put({ key: 'cached_profile', value: JSON.stringify(p) });
    };

    const loadCachedProfile = async (): Promise<Profile | null> => {
      const row = await db.settings.get('cached_profile');
      if (!row?.value) return null;
      try {
        return JSON.parse(row.value) as Profile;
      } catch {
        return null;
      }
    };

    const sb = supabase;
    let subscription: { unsubscribe: () => void } | null = null;

    if (sb) {
      const { data: subData } = sb.auth.onAuthStateChange(async (event, session) => {
        if (session?.user && session.refresh_token) {
          await updateBiometricVaultToken(session.user.id, session.refresh_token);
        }
        if (event === 'SIGNED_OUT') {
          await db.settings.delete('cached_profile');
        }
      });
      subscription = subData.subscription;

      sb.auth
        .getSession()
        .then(async ({ data }) => {
          if (data.session?.user) {
            if (data.session.refresh_token) {
              await updateBiometricVaultToken(data.session.user.id, data.session.refresh_token);
            }
            if (navigator.onLine) {
              const { data: prof } = await sb
                .from('profiles')
                .select('*')
                .eq('id', data.session.user.id)
                .maybeSingle();
              if (prof) {
                const p = prof as Profile;
                setProfile(p);
                await cacheProfile(p);
                registerSameDevice(p.id, p.biometric_enabled).catch(() => {});
                if (p.role === 'client') setActiveTab('tickets');
                else if (p.role === 'developer') setActiveTab('pipeline');
                return;
              }
            }
            // Offline or network unreachable: keep user logged in from cached profile
            const cached = await loadCachedProfile();
            if (cached && cached.id === data.session.user.id) {
              setProfile(cached);
              if (cached.role === 'client') setActiveTab('tickets');
              else if (cached.role === 'developer') setActiveTab('pipeline');
            }
          } else if (!navigator.onLine) {
            const cached = await loadCachedProfile();
            if (cached) {
              setProfile(cached);
              if (cached.role === 'client') setActiveTab('tickets');
              else if (cached.role === 'developer') setActiveTab('pipeline');
            }
          }
        })
        .catch(async () => {
          const cached = await loadCachedProfile();
          if (cached) setProfile(cached);
        })
        .finally(() => setAuthBooting(false));
    } else {
      setAuthBooting(false);
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const sb = supabase;
    if (!sb || !isOnline || !profile) return;
    sb.from('fsda_checklist_items')
      .select('*')
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) db.fsdaChecklist.bulkPut(data);
      });
  }, [isOnline, profile?.id]);

  useEffect(() => {
    if (!isOnline || !autoSync || !profile || !supabase || pendingCount === 0) return;
    processSyncQueue(profile.id).then((res) => {
      if (res.clientsSynced > 0 || res.filesSynced > 0) {
        setSyncBanner(`Auto-synced ${res.clientsSynced} store(s) & ${res.filesSynced} file(s).`);
        setTimeout(() => setSyncBanner(null), 4000);
      }
    });
  }, [isOnline, autoSync, pendingCount, profile?.id]);

  const handleToggleAutoSync = async (val: boolean) => {
    setAutoSync(val);
    await db.settings.put({ key: 'auto_sync', value: String(val) });
  };

  const handleSignOut = async () => {
    setMoreSheetOpen(false);
    await db.settings.delete('cached_profile');
    // Use local scope so server refresh token in biometricVault remains valid for Same-Device Unlock
    if (supabase) await supabase.auth.signOut({ scope: 'local' });
    setProfile(null);
  };

  if (authBooting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-brand-900 text-white">
        <img src="/icons/icon.svg" alt="HMorix Pharma" className="h-16 w-16 animate-pulse rounded-2xl" />
        <p className="mt-3 text-sm font-semibold text-brand-100">Loading HMorix Pharma...</p>
      </div>
    );
  }

  if (!profile) {
    return (
      <LoginView
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
        onAuthenticated={(prof) => {
          db.settings.put({ key: 'cached_profile', value: JSON.stringify(prof) });
          setProfile(prof);
          setActiveTab(
            prof.role === 'client' ? 'tickets' : prof.role === 'developer' ? 'pipeline' : 'register'
          );
        }}
      />
    );
  }

  const isClient = profile.role === 'client';

  const primaryBottomTabs: Array<{
    key: TabKey;
    label: string;
    icon: typeof FilePlus2;
    badge?: number;
  }> = isClient
    ? [
        { key: 'tickets', label: t(lang, 'navPortal'), icon: MessageSquare },
        { key: 'security', label: t(lang, 'navSettings'), icon: Shield }
      ]
    : [
        { key: 'register', label: t(lang, 'navRegister'), icon: FilePlus2 },
        { key: 'clients', label: t(lang, 'navClients'), icon: MapPin },
        { key: 'sync', label: t(lang, 'navSync'), icon: CloudUpload, badge: pendingCount },
        profile.role === 'super_admin' || profile.role === 'developer'
          ? { key: 'pipeline', label: t(lang, 'navPipeline'), icon: Wrench }
          : { key: 'tickets', label: t(lang, 'navTickets'), icon: MessageSquare }
      ];

  const drawerItems: Array<{ key: TabKey; label: string; icon: typeof FilePlus2; show: boolean }> = [
    { key: 'tickets', label: t(lang, 'navTickets'), icon: MessageSquare, show: !isClient },
    { key: 'accounts', label: t(lang, 'navAccounts'), icon: Link2, show: !isClient },
    { key: 'fsda', label: t(lang, 'navFsdaAdmin'), icon: ClipboardCheck, show: profile.role === 'super_admin' },
    { key: 'team', label: t(lang, 'navTeam'), icon: Users, show: profile.role === 'super_admin' },
    { key: 'security', label: t(lang, 'navSettings'), icon: Shield, show: true }
  ];

  const selectTab = (key: TabKey) => {
    setActiveTab(key);
    setMoreSheetOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-100 pb-24">
      {/* Android Material Top App Bar */}
      <header className="sticky top-0 z-40 bg-brand-900 text-white shadow-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src="/icons/icon.svg" alt="Logo" className="h-9 w-9 rounded-xl shadow-sm" />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-bold tracking-tight">{t(lang, 'appTitle')}</span>
                <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold uppercase">
                  {profile.role.replace('_', ' ')}
                </span>
              </div>
              <p className="text-[11px] text-brand-100">{profile.full_name}</p>
            </div>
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
              className="rounded-full border border-white/25 px-2.5 py-1 text-xs font-semibold active:scale-95"
            >
              {lang === 'en' ? 'हिंदी' : 'EN'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="animate-fade-in mx-auto max-w-5xl px-3 py-4 sm:px-4">
        {syncBanner && (
          <div className="mb-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900 shadow-sm">
            {syncBanner}
          </div>
        )}

        {activeTab === 'register' && (
          <RegistrationWizard lang={lang} profile={profile} onRegistered={() => {}} />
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
        {activeTab === 'team' && <UsersAdminView isOnline={isOnline} />}
        {activeTab === 'security' && <SecuritySettingsView profile={profile} />}
      </main>

      {/* Android Material 3 Bottom Navigation Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md shadow-[0_-4px_20px_rgba(15,23,42,0.08)]">
        <div
          className={`mx-auto grid max-w-3xl ${
            isClient ? 'grid-cols-3' : 'grid-cols-5'
          } px-1 py-1.5`}
        >
          {primaryBottomTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectTab(item.key)}
                className="relative flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-semibold active:scale-95"
              >
                <div
                  className={`relative flex h-8 w-14 items-center justify-center rounded-full transition ${
                    active ? 'bg-brand-100 text-brand-900' : 'text-slate-600'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-600 px-1 text-[10px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className={active ? 'text-brand-900' : 'text-slate-600'}>{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreSheetOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-semibold text-slate-600 active:scale-95"
          >
            <div className="flex h-8 w-14 items-center justify-center rounded-full">
              <Menu className="h-4 w-4" />
            </div>
            <span>{t(lang, 'navMore')}</span>
          </button>
        </div>
      </nav>

      {/* Android Material Bottom Sheet Drawer */}
      {moreSheetOpen && (
        <div
          className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
          onClick={() => setMoreSheetOpen(false)}
        >
          <div
            className="animate-slide-up w-full max-w-lg rounded-t-3xl bg-white p-5 pb-8 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-slate-300" />
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{profile.full_name}</h3>
                <p className="text-xs text-slate-500">
                  {profile.email || profile.phone} • {profile.role.replace('_', ' ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreSheetOpen(false)}
                className="rounded-full bg-slate-100 p-2 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              {drawerItems
                .filter((i) => i.show)
                .map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => selectTab(item.key)}
                      className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-semibold transition ${
                        active
                          ? 'bg-brand-50 text-brand-900'
                          : 'text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="h-4 w-4 text-brand-700" />
                      {item.label}
                    </button>
                  );
                })}

              <button
                type="button"
                onClick={handleSignOut}
                className="mt-2 flex w-full items-center gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-left text-sm font-bold text-rose-700"
              >
                <LogOut className="h-4 w-4" />
                {t(lang, 'signOut')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
