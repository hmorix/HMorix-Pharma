import { Capacitor } from '@capacitor/core';
import { db } from './db';
import { supabase } from './supabase';

const DEVICE_STORAGE_KEY = 'hmorix_device_uuid';

export async function getOrCreateDeviceId(): Promise<string> {
  const fromDb = await db.settings.get(DEVICE_STORAGE_KEY);
  if (fromDb?.value) return fromDb.value;

  const fromLs = typeof localStorage !== 'undefined' ? localStorage.getItem(DEVICE_STORAGE_KEY) : null;
  const id = fromLs || crypto.randomUUID();
  await db.settings.put({ key: DEVICE_STORAGE_KEY, value: id });
  if (typeof localStorage !== 'undefined') localStorage.setItem(DEVICE_STORAGE_KEY, id);
  return id;
}

export function getDeviceFriendlyLabel(): string {
  if (Capacitor.isNativePlatform()) {
    return `Android App (${Capacitor.getPlatform()})`;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'Android Browser / PWA';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser / PWA';
  return 'Desktop Browser';
}

export async function registerSameDevice(userId: string, biometricBound = false): Promise<void> {
  if (!supabase) return;
  const deviceUuid = await getOrCreateDeviceId();
  await supabase.from('trusted_devices').upsert(
    {
      user_id: userId,
      device_uuid: deviceUuid,
      device_name: getDeviceFriendlyLabel(),
      platform: Capacitor.isNativePlatform() ? 'android_apk' : 'web_pwa',
      biometric_bound: biometricBound,
      last_seen_at: new Date().toISOString()
    },
    { onConflict: 'user_id,device_uuid' }
  );
}
