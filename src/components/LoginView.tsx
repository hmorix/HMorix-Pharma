import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Lock,
  Mail,
  ScanFace,
  ShieldCheck,
  Smartphone,
  UserPlus
} from 'lucide-react';
import { getSiteUrl, supabase, phoneToAuthEmail } from '../lib/supabase';
import {
  authenticateWithBiometrics,
  authenticateWithDevicePin,
  checkBiometricSupport,
  enrollBiometricLogin,
  enrollDevicePin,
  getDevicePinEnrolledLabel,
  updateBiometricVaultToken
} from '../lib/biometrics';
import { db } from '../lib/db';
import { getDeviceFriendlyLabel, registerSameDevice } from '../lib/device';
import { LiveCameraCapture } from './LiveCameraCapture';
import { t, type Lang } from '../i18n/translations';
import type { Profile } from '../types';

interface LoginViewProps {
  lang: Lang;
  onToggleLang: () => void;
  onAuthenticated: (profile: Profile) => void;
}

export function LoginView({
  lang,
  onToggleLang,
  onAuthenticated
}: LoginViewProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'otp' | 'device'>('signin');
  const [idType, setIdType] = useState<'email' | 'phone'>('email');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);

  const [requireLiveFace, setRequireLiveFace] = useState(false);
  const [faceVerified, setFaceVerified] = useState(false);
  const [facePreview, setFacePreview] = useState<string | null>(null);

  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioEnrolledLabel, setBioEnrolledLabel] = useState<string | null>(null);
  const [pinEnrolledLabel, setPinEnrolledLabel] = useState<string | null>(null);
  const [quickPinInput, setQuickPinInput] = useState('');
  const [newDevicePin, setNewDevicePin] = useState('');

  const [pendingBind, setPendingBind] = useState<{
    profile: Profile;
    refreshToken: string;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    checkBiometricSupport().then((s) => setBioAvailable(s.available));
    Promise.all([
      db.biometricVault.get('active_biometric'),
      getDevicePinEnrolledLabel()
    ]).then(([bio, pinLabel]) => {
      if (bio) setBioEnrolledLabel(bio.email_or_label);
      if (pinLabel) setPinEnrolledLabel(pinLabel);
      if (bio || pinLabel) setMode('device');
    });
  }, []);

  const fetchProfile = async (uid: string, userEmail?: string | null): Promise<Profile> => {
    if (!supabase) throw new Error('Supabase configuration missing in environment');
    const { data, error: fetchErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (data) return data as Profile;

    const fallback: Profile = {
      id: uid,
      role: 'client',
      full_name: userEmail?.split('@')[0] || 'User',
      email: userEmail || null,
      biometric_enabled: false
    };
    await supabase.from('profiles').upsert(fallback);
    return fallback;
  };

  const finishAuthSession = async (
    uid: string,
    userEmail?: string | null,
    refreshToken?: string
  ) => {
    const profile = await fetchProfile(uid, userEmail);
    await db.settings.put({ key: 'cached_profile', value: JSON.stringify(profile) });
    registerSameDevice(uid, Boolean(bioEnrolledLabel)).catch(() => {});

    const existingBio = await db.biometricVault.get('active_biometric');
    const existingPin = await getDevicePinEnrolledLabel();

    if (existingBio && existingBio.user_id === uid && refreshToken) {
      await updateBiometricVaultToken(uid, refreshToken);
    }

    if (!existingBio && !existingPin && refreshToken) {
      setPendingBind({ profile, refreshToken });
      return;
    }
    onAuthenticated(profile);
  };

  const completeDeviceUnlock = async (unlocked: {
    refreshToken: string;
    emailOrLabel: string;
    userId: string;
    role: string;
  }) => {
    // 1. Offline unlock path: immediately unlock cached profile locally
    if (!navigator.onLine || !supabase) {
      const cachedRow = await db.settings.get('cached_profile');
      if (cachedRow?.value) {
        const cached = JSON.parse(cachedRow.value) as Profile;
        if (cached.id === unlocked.userId) {
          onAuthenticated(cached);
          return;
        }
      }
      onAuthenticated({
        id: unlocked.userId,
        role: (unlocked.role as Profile['role']) || 'field_agent',
        full_name: unlocked.emailOrLabel,
        email: unlocked.emailOrLabel,
        biometric_enabled: true
      });
      return;
    }

    // 2. Online unlock path: check active session first, else refresh stored token
    const { data: currentSess } = await supabase.auth.getSession();
    if (currentSess.session?.user?.id === unlocked.userId) {
      if (currentSess.session.refresh_token) {
        await updateBiometricVaultToken(unlocked.userId, currentSess.session.refresh_token);
      }
      const profile = await fetchProfile(unlocked.userId, currentSess.session.user.email);
      await db.settings.put({ key: 'cached_profile', value: JSON.stringify(profile) });
      registerSameDevice(unlocked.userId, true).catch(() => {});
      onAuthenticated(profile);
      return;
    }

    const { data, error: refErr } = await supabase.auth.refreshSession({
      refresh_token: unlocked.refreshToken
    });
    if (refErr || !data.user) {
      throw new Error(
        'Saved device session expired. Please sign in once with Password or OTP to refresh this device.'
      );
    }
    if (data.session?.refresh_token) {
      await updateBiometricVaultToken(data.user.id, data.session.refresh_token);
    }
    const profile = await fetchProfile(data.user.id, data.user.email);
    await db.settings.put({ key: 'cached_profile', value: JSON.stringify(profile) });
    registerSameDevice(data.user.id, true).catch(() => {});
    onAuthenticated(profile);
  };

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase environment variables are not configured.');
      return;
    }
    if (requireLiveFace && !faceVerified) {
      setError('Please complete Live Face Verification before signing in.');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const authEmail = idType === 'phone' ? phoneToAuthEmail(phone) : email.trim();
      const { data, error: signErr } = await supabase.auth.signInWithPassword({
        email: authEmail,
        password
      });
      if (signErr) throw signErr;
      if (data.user) {
        await finishAuthSession(
          data.user.id,
          data.user.email,
          data.session?.refresh_token
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase environment variables are not configured.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (requireLiveFace && !faceVerified) {
      setError('Please verify your face with the camera before creating account.');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const cleanPhone = phone.replace(/\D/g, '').slice(-10);
      const authEmail = email.trim() || (cleanPhone ? phoneToAuthEmail(cleanPhone) : '');
      if (!authEmail) throw new Error('Enter a valid Email or 10-digit Mobile Number');

      const { data, error: upErr } = await supabase.auth.signUp({
        email: authEmail,
        password,
        options: {
          emailRedirectTo: getSiteUrl(),
          data: {
            full_name: fullName.trim(),
            phone: cleanPhone || null
          }
        }
      });
      if (upErr) throw upErr;

      if (data.session && data.user) {
        await finishAuthSession(
          data.user.id,
          data.user.email,
          data.session.refresh_token
        );
      } else {
        setMessage(
          'Account created! Check your email for the verification link/OTP, then sign in on this device.'
        );
        setMode('signin');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign up failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase environment variables are not configured.');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: getSiteUrl() }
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
        await finishAuthSession(
          data.user.id,
          data.user.email,
          data.session?.refresh_token
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      const unlocked = await authenticateWithBiometrics();
      await completeDeviceUnlock(unlocked);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDevicePinSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const unlocked = await authenticateWithDevicePin(quickPinInput);
      await completeDeviceUnlock(unlocked);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect Device PIN');
    } finally {
      setLoading(false);
    }
  };

  const handleBindSameDeviceBio = async () => {
    if (!pendingBind) return;
    setLoading(true);
    setError(null);
    try {
      await enrollBiometricLogin(
        pendingBind.profile.id,
        pendingBind.profile.email || pendingBind.profile.phone || pendingBind.profile.full_name,
        pendingBind.profile.role,
        pendingBind.refreshToken
      );
      onAuthenticated(pendingBind.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric enrollment failed. You can set a Quick Device PIN below instead.');
    } finally {
      setLoading(false);
    }
  };

  const handleBindDevicePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingBind) return;
    setLoading(true);
    setError(null);
    try {
      await enrollDevicePin(
        pendingBind.profile.id,
        pendingBind.profile.email || pendingBind.profile.phone || pendingBind.profile.full_name,
        pendingBind.profile.role,
        pendingBind.refreshToken,
        newDevicePin
      );
      onAuthenticated(pendingBind.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Device PIN');
    } finally {
      setLoading(false);
    }
  };

  if (pendingBind) {
    return (
      <div className="animate-fade-in flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-950 via-brand-900 to-slate-900 p-4">
        <div className="animate-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-100 text-brand-700">
            <Fingerprint className="h-9 w-9" />
          </div>
          <h2 className="mt-4 text-center text-lg font-bold text-slate-900">
            {t(lang, 'sameDeviceBind')}
          </h2>
          <p className="mt-1 text-center text-xs text-slate-600">
            Device: <strong>{getDeviceFriendlyLabel()}</strong>. Bind Fingerprint/Face or set a quick
            4–6 digit Device PIN so you can unlock instantly — even offline!
          </p>

          {error && (
            <p className="mt-3 rounded-xl bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
              {error}
            </p>
          )}

          <div className="mt-5 space-y-3">
            {bioAvailable && (
              <button
                type="button"
                disabled={loading}
                onClick={handleBindSameDeviceBio}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-700 py-3.5 text-sm font-bold text-white shadow-sm transition active:scale-[0.98]"
              >
                <CheckCircle2 className="h-4 w-4" />
                Enable Fingerprint / Face Unlock
              </button>
            )}

            <form onSubmit={handleBindDevicePin} className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-700">
                Or Set Offline Quick Device PIN (4–6 digits)
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={newDevicePin}
                  onChange={(e) => setNewDevicePin(e.target.value.replace(/\D/g, ''))}
                  placeholder="e.g. 2580"
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tracking-widest"
                />
                <button
                  type="submit"
                  disabled={loading || newDevicePin.length < 4}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  Save PIN
                </button>
              </div>
            </form>

            <button
              type="button"
              onClick={() => onAuthenticated(pendingBind.profile)}
              className="w-full rounded-2xl py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
            >
              Continue to App (Skip for now)
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-950 via-brand-900 to-slate-900 px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-md">
        <div className="animate-fade-in mb-5 flex items-center justify-between text-white">
          <div className="flex items-center gap-3">
            <img
              src="/icons/icon.svg"
              alt="HMorix Pharma"
              className="h-12 w-12 rounded-2xl shadow-lg ring-2 ring-white/20"
            />
            <div>
              <h1 className="text-xl font-extrabold tracking-tight">{t(lang, 'appTitle')}</h1>
              <p className="text-[11px] text-brand-100">{t(lang, 'appSubtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleLang}
            className="rounded-full border border-white/30 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur transition active:scale-95"
          >
            {lang === 'en' ? 'हिंदी' : 'EN'}
          </button>
        </div>

        <div className="animate-slide-up rounded-3xl bg-white p-5 shadow-2xl">
          {/* Segmented Android Mode Switcher */}
          <div className="mb-4 grid grid-cols-4 gap-1 rounded-2xl bg-slate-100 p-1 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => { setMode('signin'); setError(null); }}
              className={`flex flex-col items-center gap-1 rounded-xl py-2.5 transition ${
                mode === 'signin' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {t(lang, 'signIn')}
            </button>
            <button
              type="button"
              onClick={() => { setMode('signup'); setError(null); }}
              className={`flex flex-col items-center gap-1 rounded-xl py-2.5 transition ${
                mode === 'signup' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              Sign Up
            </button>
            <button
              type="button"
              onClick={() => { setMode('otp'); setError(null); }}
              className={`flex flex-col items-center gap-1 rounded-xl py-2.5 transition ${
                mode === 'otp' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              OTP
            </button>
            <button
              type="button"
              onClick={() => { setMode('device'); setError(null); }}
              className={`flex flex-col items-center gap-1 rounded-xl py-2.5 transition ${
                mode === 'device' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Fingerprint className="h-3.5 w-3.5" />
              Device
            </button>
          </div>

          {/* Optional Live Face Verification */}
          {(mode === 'signin' || mode === 'signup') && (
            <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-3">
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
                    label="Verify Live Face"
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

          {/* SIGN IN */}
          {mode === 'signin' && (
            <form onSubmit={handlePasswordSignIn} className="animate-fade-in space-y-3">
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setIdType('email')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                    idType === 'email' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <Mail className="h-3.5 w-3.5" /> Email
                </button>
                <button
                  type="button"
                  onClick={() => setIdType('phone')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                    idType === 'phone' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" /> Mobile
                </button>
              </div>

              {idType === 'email' ? (
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@hmorix.in"
                  className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm focus:border-brand-600 focus:outline-none"
                />
              ) : (
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit Mobile Number"
                  className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm focus:border-brand-600 focus:outline-none"
                />
              )}

              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm focus:border-brand-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-2xl bg-brand-700 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-brand-800 active:scale-[0.98] disabled:opacity-50"
              >
                {loading ? 'Signing in...' : t(lang, 'signIn')}
              </button>
            </form>
          )}

          {/* SIGN UP */}
          {mode === 'signup' && (
            <form onSubmit={handleSignUp} className="animate-fade-in space-y-3">
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name *"
                className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm"
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email Address *"
                className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm"
              />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit Mobile (optional)"
                className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm"
              />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 8 characters) *"
                className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-700 py-3.5 text-sm font-bold text-white shadow-md transition active:scale-[0.98] disabled:opacity-50"
              >
                <UserPlus className="h-4 w-4" />
                {loading ? 'Creating Account...' : t(lang, 'createAccount')}
              </button>
            </form>
          )}

          {/* OTP */}
          {mode === 'otp' && (
            <div className="animate-fade-in space-y-3">
              <form onSubmit={handleSendOtp} className="space-y-3">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email Address"
                  className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-2xl bg-brand-700 py-3.5 text-sm font-bold text-white"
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
                    className="w-full rounded-2xl border border-slate-300 px-3.5 py-3 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-2xl bg-emerald-600 py-3 text-sm font-bold text-white"
                  >
                    {t(lang, 'verifyOtp')}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* SAME-DEVICE FINGERPRINT / FACE / PIN UNLOCK */}
          {mode === 'device' && (
            <div className="animate-fade-in space-y-4 py-2 text-center">
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-brand-50 text-brand-700 shadow-inner">
                <Fingerprint className="h-11 w-11" />
              </div>

              {bioEnrolledLabel ? (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-900">
                    Same-Device Biometric Ready
                  </div>
                  <div className="text-xs font-semibold text-brand-800">{bioEnrolledLabel}</div>
                  <button
                    type="button"
                    disabled={loading || !bioAvailable}
                    onClick={handleBiometricSignIn}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-700 py-3.5 text-sm font-bold text-white shadow-md transition active:scale-[0.98] disabled:opacity-50"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {loading ? 'Unlocking...' : t(lang, 'loginBiometric')}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-600">
                  Fingerprint / Face is not bound on this browser yet. Sign in once with Password or
                  OTP to bind this device.
                </p>
              )}

              {pinEnrolledLabel && (
                <form
                  onSubmit={handleDevicePinSignIn}
                  className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-left"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Lock className="h-3.5 w-3.5 text-brand-700" />
                    Quick Device PIN ({pinEnrolledLabel})
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={quickPinInput}
                      onChange={(e) => setQuickPinInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter Device PIN"
                      className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tracking-widest"
                    />
                    <button
                      type="submit"
                      disabled={loading || quickPinInput.length < 4}
                      className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      Unlock
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {message && (
            <p className="animate-fade-in mt-3 rounded-2xl bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
              {message}
            </p>
          )}
          {error && (
            <p className="animate-fade-in mt-3 rounded-2xl bg-rose-50 p-3 text-xs font-medium text-rose-700">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
