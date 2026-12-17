import { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, Mail, ScanFace, ShieldCheck, Smartphone } from 'lucide-react';
import { supabase, isSupabaseConfigured, phoneToAuthEmail } from '../lib/supabase';
import { authenticateWithBiometrics, checkBiometricSupport } from '../lib/biometrics';
import { db } from '../lib/db';
import { LiveCameraCapture } from './LiveCameraCapture';
import { t, type Lang } from '../i18n/translations';
import type { Profile, UserRole } from '../types';

interface LoginViewProps {
  lang: Lang;
  onToggleLang: () => void;
  onDemoLogin: (role: UserRole) => void;
  onAuthenticated: (profile: Profile) => void;
}

export function LoginView({
  lang,
  onToggleLang,
  onDemoLogin,
  onAuthenticated
}: LoginViewProps) {
  const [tab, setTab] = useState<'email' | 'phone' | 'biometric'>('email');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);

  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');

  const [requireLiveFace, setRequireLiveFace] = useState(false);
  const [faceVerified, setFaceVerified] = useState(false);
  const [facePreview, setFacePreview] = useState<string | null>(null);

  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioEnrolledLabel, setBioEnrolledLabel] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    checkBiometricSupport().then((s) => setBioAvailable(s.available));
    db.biometricVault.get('active_biometric').then((v) => {
      if (v) setBioEnrolledLabel(v.email_or_label);
    });
  }, []);

  const loadOrCreateProfile = async (uid: string, userEmail?: string | null): Promise<Profile> => {
    if (!supabase) throw new Error('Supabase not configured');
    const { data, error: fetchErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (data) return data as Profile;

    const newProfile: Profile = {
      id: uid,
      role: 'client',
      full_name: userEmail?.split('@')[0] || 'Pharmacy Owner',
      email: userEmail || null,
      biometric_enabled: false
    };
    await supabase.from('profiles').insert(newProfile);
    return newProfile;
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase credentials not set yet. Use Demo Mode below or configure .env');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: window.location.origin
        }
      });
      if (otpErr) throw otpErr;
      setOtpSent(true);
      setMessage('Check your email for the 6-digit OTP code or Magic Link.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    if (requireLiveFace && !faceVerified) {
      setError('Please complete Live Face Verification before continuing.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data, error: verErr } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: otpCode.trim(),
        type: 'email'
      });
      if (verErr) throw verErr;
      if (data.user) {
        const profile = await loadOrCreateProfile(data.user.id, data.user.email);
        onAuthenticated(profile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid OTP');
    } finally {
      setLoading(false);
    }
  };

  const handlePhoneLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase credentials not set yet. Use Demo Mode below or configure .env');
      return;
    }
    if (requireLiveFace && !faceVerified) {
      setError('Please complete Live Face Verification before signing in.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const mappedEmail = phoneToAuthEmail(phone);
      const { data, error: signErr } = await supabase.auth.signInWithPassword({
        email: mappedEmail,
        password
      });
      if (signErr) throw signErr;
      if (data.user) {
        const profile = await loadOrCreateProfile(data.user.id, data.user.email);
        onAuthenticated(profile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid phone or password');
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      const unlocked = await authenticateWithBiometrics();
      if (unlocked.refreshToken === 'demo-refresh-token') {
        onDemoLogin((unlocked.role as UserRole) || 'field_agent');
        return;
      }
      if (!supabase) {
        throw new Error('Supabase offline/unconfigured; only demo biometric unlock available.');
      }
      const { data, error: refErr } = await supabase.auth.refreshSession({
        refresh_token: unlocked.refreshToken
      });
      if (refErr || !data.user) {
        throw new Error(refErr?.message || 'Session expired. Sign in once with OTP/Password and re-enable biometrics.');
      }
      const profile = await loadOrCreateProfile(data.user.id, data.user.email);
      onAuthenticated(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-900 via-brand-800 to-slate-900 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-md">
        <div className="mb-4 flex items-center justify-between text-white">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t(lang, 'appTitle')}</h1>
            <p className="text-xs text-brand-100">{t(lang, 'appSubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onToggleLang}
            className="rounded-lg border border-white/30 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white"
          >
            {lang === 'en' ? 'हिंदी' : 'English'}
          </button>
        </div>

        <div className="rounded-2xl bg-white p-5 shadow-xl">
          <h2 className="mb-4 text-lg font-bold text-slate-800">{t(lang, 'loginTitle')}</h2>

          {!isSupabaseConfigured && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              Supabase URL/Key not configured in <code>.env</code> yet. You can test the complete
              offline-first app immediately using Demo Mode below.
            </div>
          )}

          {/* Method tabs */}
          <div className="mb-4 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTab('email')}
              className={`flex items-center justify-center gap-1 rounded-lg py-2 ${
                tab === 'email' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Mail className="h-3.5 w-3.5" /> Email OTP
            </button>
            <button
              type="button"
              onClick={() => setTab('phone')}
              className={`flex items-center justify-center gap-1 rounded-lg py-2 ${
                tab === 'phone' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" /> Phone
            </button>
            <button
              type="button"
              onClick={() => setTab('biometric')}
              className={`flex items-center justify-center gap-1 rounded-lg py-2 ${
                tab === 'biometric' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Fingerprint className="h-3.5 w-3.5" /> Bio / Face
            </button>
          </div>

          {/* Optional Live Face Verification Toggle */}
          {tab !== 'biometric' && (
            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <label className="flex cursor-pointer items-center justify-between text-xs font-semibold text-slate-700">
                <span className="flex items-center gap-1.5">
                  <ScanFace className="h-4 w-4 text-brand-700" />
                  {t(lang, 'loginFaceVerify')}
                </span>
                <input
                  type="checkbox"
                  checked={requireLiveFace}
                  onChange={(e) => {
                    setRequireLiveFace(e.target.checked);
                    setFaceVerified(false);
                  }}
                  className="h-4 w-4 accent-brand-700"
                />
              </label>
              {requireLiveFace && (
                <div className="mt-2">
                  <LiveCameraCapture
                    label="Verify Live Face (Front Camera)"
                    facingMode="user"
                    requireFaceCheck
                    previewUrl={facePreview}
                    onCapture={(blob) => {
                      setFaceVerified(true);
                      setFacePreview(URL.createObjectURL(blob));
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'email' && (
            <div className="space-y-3">
              <form onSubmit={handleSendOtp} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Email Address (Free OTP / Magic Link)
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@medicalstore.in"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-brand-700 py-2.5 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                >
                  {t(lang, 'sendOtp')}
                </button>
              </form>

              {otpSent && (
                <form onSubmit={handleVerifyOtp} className="space-y-2 border-t pt-3">
                  <input
                    type="text"
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter 6-digit email OTP"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white"
                  >
                    {t(lang, 'verifyOtp')}
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === 'phone' && (
            <form onSubmit={handlePhoneLogin} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  10-Digit Mobile Number (Admin-provisioned, No SMS OTP)
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 py-2.5 text-sm font-semibold text-white hover:bg-brand-800"
              >
                <KeyRound className="h-4 w-4" />
                {t(lang, 'signIn')}
              </button>
            </form>
          )}

          {tab === 'biometric' && (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                <Fingerprint className="h-9 w-9" />
              </div>
              <p className="text-xs text-slate-600">
                {bioEnrolledLabel
                  ? `Enrolled device profile: ${bioEnrolledLabel}`
                  : 'Use Android Fingerprint / Face Unlock (WebAuthn Passkey or Native Biometric) after signing in once and enabling it in Security.'}
              </p>
              <button
                type="button"
                disabled={loading || !bioAvailable}
                onClick={handleBiometricSignIn}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 py-3 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" />
                {t(lang, 'loginBiometric')}
              </button>
              {!bioAvailable && (
                <p className="text-xs text-amber-700">
                  Platform biometric sensor not detected in this browser context (requires HTTPS or APK).
                </p>
              )}
            </div>
          )}

          {message && (
            <p className="mt-3 rounded-lg bg-emerald-50 p-2.5 text-xs font-medium text-emerald-800">
              {message}
            </p>
          )}
          {error && (
            <p className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
              {error}
            </p>
          )}

          {/* Offline Demo Role Switcher */}
          <div className="mt-5 border-t border-slate-200 pt-4">
            <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Offline Sandbox / Role Preview
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['super_admin', 'Super Admin'],
                  ['field_agent', 'Field Agent'],
                  ['developer', 'Developer'],
                  ['client', 'Pharmacy Client']
                ] as const
              ).map(([role, label]) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => onDemoLogin(role)}
                  className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-brand-600 hover:bg-brand-50"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
