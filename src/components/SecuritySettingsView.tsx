import { useEffect, useState } from 'react';
import { Fingerprint, HardDrive, KeyRound, Smartphone, Trash2 } from 'lucide-react';
import {
  checkBiometricSupport,
  clearBiometricEnrollment,
  enrollBiometricLogin,
  enrollDevicePin,
  getDevicePinEnrolledLabel
} from '../lib/biometrics';
import { db, requestPersistentStorage } from '../lib/db';
import { getOrCreateDeviceId } from '../lib/device';
import { supabase } from '../lib/supabase';
import type { Profile } from '../types';

interface TrustedDeviceRow {
  id: string;
  device_uuid: string;
  device_name: string;
  platform: string;
  biometric_bound: boolean;
  last_seen_at: string;
}

export function SecuritySettingsView({ profile }: { profile: Profile }) {
  const [bioSupport, setBioSupport] = useState<string>('Checking...');
  const [enrolledLabel, setEnrolledLabel] = useState<string | null>(null);
  const [pinEnrolledLabel, setPinEnrolledLabel] = useState<string | null>(null);
  const [devicePin, setDevicePin] = useState('');
  const [persisted, setPersisted] = useState<boolean>(false);
  const [currentDeviceId, setCurrentDeviceId] = useState<string>('');
  const [devices, setDevices] = useState<TrustedDeviceRow[]>([]);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    checkBiometricSupport().then((s) => setBioSupport(s.label));
    db.biometricVault.get('active_biometric').then((v) => {
      if (v) setEnrolledLabel(v.email_or_label);
    });
    getDevicePinEnrolledLabel().then(setPinEnrolledLabel);
    requestPersistentStorage().then(setPersisted);
    getOrCreateDeviceId().then(setCurrentDeviceId);

    if (supabase) {
      supabase
        .from('trusted_devices')
        .select('id, device_uuid, device_name, platform, biometric_bound, last_seen_at')
        .eq('user_id', profile.id)
        .order('last_seen_at', { ascending: false })
        .then(({ data }) => {
          if (data) setDevices(data as TrustedDeviceRow[]);
        });
    }
  }, [profile.id]);

  const handleEnrollBiometrics = async () => {
    setErrMsg(null);
    setStatusMsg(null);
    try {
      if (!supabase) throw new Error('Supabase session required');
      const { data } = await supabase.auth.getSession();
      const refreshToken = data.session?.refresh_token;
      if (!refreshToken) {
        throw new Error('Active session token missing. Please sign in again first.');
      }
      const res = await enrollBiometricLogin(
        profile.id,
        profile.email || profile.phone || profile.full_name,
        profile.role,
        refreshToken
      );
      setEnrolledLabel(profile.email || profile.phone || profile.full_name);
      setStatusMsg(`Biometric Fingerprint / Face Unlock bound to this device (${res.mode}).`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Enrollment failed');
    }
  };

  const handleRemoveBiometrics = async () => {
    await clearBiometricEnrollment();
    setEnrolledLabel(null);
    setPinEnrolledLabel(null);
    setStatusMsg('Device biometric & quick PIN enrollment cleared.');
  };

  const handleSaveDevicePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setStatusMsg(null);
    try {
      if (!supabase) throw new Error('Supabase session required');
      const { data } = await supabase.auth.getSession();
      const refreshToken = data.session?.refresh_token;
      if (!refreshToken) throw new Error('Sign in again to bind Device PIN');
      const label = profile.email || profile.phone || profile.full_name;
      await enrollDevicePin(profile.id, label, profile.role, refreshToken, devicePin);
      setPinEnrolledLabel(label);
      setDevicePin('');
      setStatusMsg('Offline Quick Device PIN saved on this device.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save Device PIN');
    }
  };

  const handlePinChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setErrMsg(null);
    setStatusMsg(null);
    const { error } = await supabase.rpc('change_approver_pin', {
      p_current_pin: currentPin,
      p_new_pin: newPin
    });
    if (error) {
      setErrMsg(error.message);
      return;
    }
    setCurrentPin('');
    setNewPin('');
    setStatusMsg('6-digit Approver PIN updated successfully.');
  };

  return (
    <div className="animate-fade-in mx-auto max-w-2xl space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Fingerprint className="h-4 w-4 text-brand-700" />
          Same-Device Fingerprint & Face Unlock
        </h3>
        <p className="mt-1 text-xs text-slate-600">Hardware status: {bioSupport}</p>
        {enrolledLabel ? (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">
            <span>
              Bound on this device for: <strong>{enrolledLabel}</strong>
            </span>
            <button
              type="button"
              onClick={handleRemoveBiometrics}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleEnrollBiometrics}
            className="mt-3 rounded-xl bg-brand-700 px-4 py-2.5 text-xs font-bold text-white"
          >
            Enable Fingerprint / Face Login on This Device
          </button>
        )}

        <form onSubmit={handleSaveDevicePin} className="mt-4 border-t pt-3">
          <div className="mb-1.5 text-xs font-semibold text-slate-700">
            Quick Offline Device PIN {pinEnrolledLabel ? `(Active for ${pinEnrolledLabel})` : '(4–6 digits)'}
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={devicePin}
              onChange={(e) => setDevicePin(e.target.value.replace(/\D/g, ''))}
              placeholder="Set 4–6 digit PIN"
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs tracking-widest"
            />
            <button
              type="submit"
              disabled={devicePin.length < 4}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              Save PIN
            </button>
          </div>
        </form>
      </div>

      {/* Trusted Devices */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-900">
          <Smartphone className="h-4 w-4 text-brand-700" />
          Registered Devices
        </h3>
        <div className="space-y-2 text-xs">
          {devices.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5"
            >
              <div>
                <div className="font-semibold text-slate-900">
                  {d.device_name}{' '}
                  {d.device_uuid === currentDeviceId && (
                    <span className="ml-1 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold text-brand-800">
                      This Device
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  Last active: {new Date(d.last_seen_at).toLocaleString('en-IN')}
                </div>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  d.biometric_bound
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {d.biometric_bound ? 'Biometric Bound' : 'Password/OTP'}
              </span>
            </div>
          ))}
          {devices.length === 0 && (
            <p className="text-slate-500">Current Device ID: {currentDeviceId.slice(0, 12)}...</p>
          )}
        </div>
      </div>

      {(profile.role === 'super_admin' || profile.role === 'developer') && (
        <form
          onSubmit={handlePinChange}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <KeyRound className="h-4 w-4 text-brand-700" />
            Change 6-Digit Approver PIN (Bcrypt in Postgres)
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="password"
              maxLength={6}
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value)}
              placeholder="Current PIN (initial: 123456)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="password"
              maxLength={6}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="New 6-digit PIN"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white"
          >
            Update Approver PIN
          </button>
        </form>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-sm">
        <div className="flex items-center gap-2 font-bold text-slate-900">
          <HardDrive className="h-4 w-4 text-brand-700" />
          Offline IndexedDB Persistent Storage
        </div>
        <p className="mt-1">
          <code>navigator.storage.persist()</code>:{' '}
          <strong>{persisted ? 'Granted (Protected from browser eviction)' : 'Best-effort'}</strong>
        </p>
      </div>

      {statusMsg && <p className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">{statusMsg}</p>}
      {errMsg && <p className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{errMsg}</p>}
    </div>
  );
}
