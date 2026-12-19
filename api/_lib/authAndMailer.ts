import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import nodemailer from 'nodemailer';

export interface VerifiedCaller {
  id: string;
  email: string | null;
  role: 'super_admin' | 'field_agent' | 'developer' | 'client';
  full_name: string;
}

export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('Server missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export async function verifyCallerFromRequest(
  authHeader: string | undefined,
  supabaseAdmin: SupabaseClient
): Promise<VerifiedCaller> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing Authorization Bearer token');
  }
  const jwt = authHeader.slice(7).trim();
  const { data: userRes, error: authErr } = await supabaseAdmin.auth.getUser(jwt);
  if (authErr || !userRes.user) {
    throw new Error('Invalid or expired session');
  }

  const { data: prof, error: profErr } = await supabaseAdmin
    .from('profiles')
    .select('id, role, full_name, email')
    .eq('id', userRes.user.id)
    .single();

  if (profErr || !prof) {
    throw new Error('User profile not found');
  }

  return {
    id: prof.id,
    email: prof.email ?? userRes.user.email ?? null,
    role: prof.role,
    full_name: prof.full_name
  };
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getSiteOrigin(): string {
  return (process.env.VITE_PUBLIC_SITE_URL || 'https://pharma.hmorix.in').replace(/\/+$/, '');
}

export async function sendGmailMessage(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ messageId: string }> {
  const user = process.env.GMAIL_USER;
  const rawPass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !rawPass) {
    throw new Error('Server missing GMAIL_USER or GMAIL_APP_PASSWORD');
  }

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user,
      pass: rawPass.replace(/\s+/g, '')
    }
  });

  const info = await transporter.sendMail({
    from: `"HMorix Pharma" <${user}>`,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html
  });

  return { messageId: info.messageId };
}

export interface VercelLikeReq {
  method?: string;
  headers: { authorization?: string };
  body?: unknown;
  on?: (event: string, cb: (chunk: Buffer) => void) => void;
}

export interface VercelLikeRes {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
  status?: (code: number) => VercelLikeRes;
  json?: (payload: unknown) => void;
}

export function sendJson(res: VercelLikeRes, code: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(code).json(payload);
    return;
  }
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export async function parseRequestBody(req: VercelLikeReq): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (typeof req.on === 'function') {
    const raw = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      req.on!('data', (c: Buffer) => chunks.push(c));
      req.on!('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    if (raw) {
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
  }
  return {};
}
