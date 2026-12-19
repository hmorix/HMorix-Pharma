import { Capacitor } from '@capacitor/core';
import { db } from './db';
import { registerSameDevice } from './device';
import { supabase } from './supabase';

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface BiometricAvailability {
  available: boolean;
  mode: 'capacitor_native' | 'webauthn_platform' | 'none';
  label: string;
}

export async function checkBiometricSupport(): Promise<BiometricAvailability> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
      const res = await NativeBiometric.isAvailable();
      if (res.isAvailable) {
        return {
          available: true,
          mode: 'capacitor_native',
          label: 'Android Biometric (Fingerprint / Face Unlock)'
        };
      }
    } catch {
      // Fallback to WebAuthn check
    }
  }

  if (
    typeof window !== 'undefined' &&
    window.PublicKeyCredential &&
    typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  ) {
    try {
      const ok = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      if (ok) {
        return {
          available: true,
          mode: 'webauthn_platform',
          label: 'Device Fingerprint / Face Unlock (WebAuthn)'
        };
      }
    } catch {
      return { available: false, mode: 'none', label: 'Unavailable' };
    }
  }

  return { available: false, mode: 'none', label: 'Biometrics unavailable on this browser' };
}

export async function enrollBiometricLogin(
  userId: string,
  emailOrLabel: string,
  role: string,
  refreshToken: string
): Promise<{ credentialId: string; mode: string }> {
  const support = await checkBiometricSupport();
  if (!support.available) {
    throw new Error('Fingerprint / Face Unlock hardware is not available on this device/browser.');
  }

  let credentialId = '';

  if (support.mode === 'capacitor_native') {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
    await NativeBiometric.verifyIdentity({
      reason: 'Confirm Fingerprint or Face to enable HMorix Pharma Biometric Login',
      title: 'Enable Biometric Login',
      subtitle: emailOrLabel
    });
    credentialId = `cap-${userId.slice(0, 8)}-${Date.now()}`;
    await NativeBiometric.setCredentials({
      username: emailOrLabel,
      password: refreshToken,
      server: 'in.hmorix.pharma'
    });
  } else {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userIdBytes = new TextEncoder().encode(userId);
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'HMorix Pharma',
          id: window.location.hostname
        },
        user: {
          id: userIdBytes,
          name: emailOrLabel,
          displayName: emailOrLabel
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 }
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'discouraged'
        },
        timeout: 60000
      }
    })) as PublicKeyCredential | null;

    if (!cred) {
      throw new Error('Biometric enrollment cancelled');
    }
    credentialId = toBase64(cred.rawId);
  }

  // Encrypt refresh token with WebCrypto AES-GCM for local vault unlock after biometric assertion
  const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt'
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(refreshToken)
  );
  const exportedKey = await crypto.subtle.exportKey('jwk', aesKey);

  await db.biometricVault.put({
    id: 'active_biometric',
    user_id: userId,
    email_or_label: emailOrLabel,
    role,
    credential_id: credentialId,
    encrypted_refresh_token: toBase64(cipher),
    iv_base64: toBase64(iv),
    aes_key_jwk: exportedKey,
    updated_at: new Date().toISOString()
  });

  if (supabase) {
    await supabase.from('webauthn_credentials').upsert(
      {
        user_id: userId,
        credential_id: credentialId,
        public_key: 'platform-bound',
        device_label: navigator.userAgent.slice(0, 60),
        authenticator_type:
          support.mode === 'capacitor_native' ? 'capacitor_biometric' : 'webauthn_platform',
        last_used_at: new Date().toISOString()
      },
      { onConflict: 'credential_id' }
    );
    await supabase.from('profiles').update({ biometric_enabled: true }).eq('id', userId);
    await registerSameDevice(userId, true);
  }

  return { credentialId, mode: support.mode };
}

export async function updateBiometricVaultToken(
  userId: string,
  newRefreshToken: string
): Promise<void> {
  const vault = await db.biometricVault.get('active_biometric');
  if (!vault || vault.user_id !== userId || !newRefreshToken) return;

  const aesKey = await crypto.subtle.importKey(
    'jwk',
    vault.aes_key_jwk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(newRefreshToken)
  );
  await db.biometricVault.update('active_biometric', {
    encrypted_refresh_token: toBase64(cipher),
    iv_base64: toBase64(iv),
    updated_at: new Date().toISOString()
  });
}

export async function authenticateWithBiometrics(): Promise<{
  refreshToken: string;
  emailOrLabel: string;
  userId: string;
  role: string;
}> {
  const vault = await db.biometricVault.get('active_biometric');
  if (!vault) {
    throw new Error('No biometric profile enrolled on this device yet. Sign in once and enable Fingerprint/Face in Security.');
  }

  const support = await checkBiometricSupport();
  if (!support.available) {
    throw new Error('Biometric sensor unavailable on this device.');
  }

  if (support.mode === 'capacitor_native') {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
    await NativeBiometric.verifyIdentity({
      reason: 'Verify Fingerprint or Face to unlock HMorix Pharma',
      title: 'HMorix Pharma Unlock',
      subtitle: vault.email_or_label
    });
  } else {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            id: fromBase64(vault.credential_id),
            type: 'public-key'
          }
        ],
        userVerification: 'required',
        timeout: 60000
      }
    });
    if (!assertion) {
      throw new Error('Biometric verification failed');
    }
  }

  const aesKey = await crypto.subtle.importKey(
    'jwk',
    vault.aes_key_jwk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(vault.iv_base64) },
    aesKey,
    fromBase64(vault.encrypted_refresh_token)
  );
  const refreshToken = new TextDecoder().decode(plainBuf);

  return {
    refreshToken,
    emailOrLabel: vault.email_or_label,
    userId: vault.user_id,
    role: vault.role
  };
}

export async function clearBiometricEnrollment(): Promise<void> {
  await db.biometricVault.delete('active_biometric');
  await db.settings.delete('device_pin_vault');
}

interface DevicePinVault {
  user_id: string;
  email_or_label: string;
  role: string;
  pin_hash: string;
  salt: string;
  encrypted_refresh_token: string;
  iv_base64: string;
  aes_key_jwk: JsonWebKey;
}

async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${salt}:${pin}`)
  );
  return toBase64(buf);
}

export async function enrollDevicePin(
  userId: string,
  emailOrLabel: string,
  role: string,
  refreshToken: string,
  pin: string
): Promise<void> {
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error('Device PIN must be 4 to 6 digits');
  }
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  const pinHash = await hashPinWithSalt(pin, salt);
  const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt'
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(refreshToken)
  );
  const payload: DevicePinVault = {
    user_id: userId,
    email_or_label: emailOrLabel,
    role,
    pin_hash: pinHash,
    salt,
    encrypted_refresh_token: toBase64(cipher),
    iv_base64: toBase64(iv),
    aes_key_jwk: await crypto.subtle.exportKey('jwk', aesKey)
  };
  await db.settings.put({ key: 'device_pin_vault', value: JSON.stringify(payload) });
}

export async function getDevicePinEnrolledLabel(): Promise<string | null> {
  const row = await db.settings.get('device_pin_vault');
  if (!row?.value) return null;
  try {
    return (JSON.parse(row.value) as DevicePinVault).email_or_label;
  } catch {
    return null;
  }
}

export async function authenticateWithDevicePin(pin: string): Promise<{
  refreshToken: string;
  emailOrLabel: string;
  userId: string;
  role: string;
}> {
  const row = await db.settings.get('device_pin_vault');
  if (!row?.value) {
    throw new Error('No Device PIN set on this device.');
  }
  const vault = JSON.parse(row.value) as DevicePinVault;
  const check = await hashPinWithSalt(pin, vault.salt);
  if (check !== vault.pin_hash) {
    throw new Error('Incorrect Device PIN');
  }
  const aesKey = await crypto.subtle.importKey(
    'jwk',
    vault.aes_key_jwk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(vault.iv_base64) },
    aesKey,
    fromBase64(vault.encrypted_refresh_token)
  );
  return {
    refreshToken: new TextDecoder().decode(plainBuf),
    emailOrLabel: vault.email_or_label,
    userId: vault.user_id,
    role: vault.role
  };
}
