import { supabase } from './supabase';
import type { UserRole } from '../types';

async function getAccessToken(): Promise<string> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Active login session required');
  return token;
}

export async function adminCreateUserApi(payload: {
  full_name: string;
  email?: string;
  phone?: string;
  password: string;
  role: UserRole;
  agent_code?: string;
  client_id?: string;
  send_welcome_email: boolean;
}): Promise<{ ok: boolean; emailSent: boolean; emailError?: string | null }> {
  const token = await getAccessToken();
  const resp = await fetch('/api/admin-create-user', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  const json = await resp.json();
  if (!resp.ok) throw new Error(json.error || 'Failed to create user');
  return json;
}

export async function sendAgencyEmailApi(payload: {
  to: string;
  template: 'onboarding_receipt' | 'stage_update' | 'ticket_update' | 'custom';
  subject?: string;
  message?: string;
  data?: Record<string, string>;
}): Promise<{ ok: boolean; messageId: string }> {
  const token = await getAccessToken();
  const resp = await fetch('/api/send-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  const json = await resp.json();
  if (!resp.ok) throw new Error(json.error || 'Failed to send email');
  return json;
}
