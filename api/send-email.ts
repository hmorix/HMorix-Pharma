import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  escapeHtml,
  getSiteOrigin,
  getSupabaseAdmin,
  sendGmailMessage,
  verifyCallerFromRequest
} from './_lib/authAndMailer';

interface ApiReq extends IncomingMessage {
  body?: Record<string, unknown>;
}
interface ApiRes extends ServerResponse {
  status: (code: number) => ApiRes;
  json: (payload: unknown) => void;
}

type EmailTemplate = 'onboarding_receipt' | 'stage_update' | 'ticket_update' | 'custom';

export default async function handler(req: ApiReq, res: ApiRes) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const caller = await verifyCallerFromRequest(req.headers.authorization, supabaseAdmin);

    if (!['super_admin', 'field_agent', 'developer'].includes(caller.role)) {
      return res.status(403).json({ error: 'Only authorized staff can send emails' });
    }

    const body = req.body || {};
    const to = String(body.to || '').trim();
    const template = String(body.template || 'custom') as EmailTemplate;
    const data = (body.data || {}) as Record<string, string>;

    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      return res.status(400).json({ error: 'Valid recipient email is required' });
    }

    const siteUrl = getSiteOrigin();
    let subject = '';
    let text = '';
    let html = '';

    if (template === 'onboarding_receipt') {
      const shopName = data.shopName || 'Medical Store';
      const token = data.token || '';
      const sha256 = data.sha256 || 'Pending';
      subject = `HMorix Pharma Onboarding Receipt — Token ${token} (${shopName})`;
      text = `Hello,\n\nYour pharmacy "${shopName}" has been registered with HMorix Pharma.\nToken: ${token}\nAgreement PDF SHA-256: ${sha256}\nTrack live status: ${siteUrl}\n\n— HMorix Pharma (UP FSDA & DPDP Compliant)`;
      html = `
        <div style="font-family:sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:16px;">
          <h2 style="color:#0f766e;margin-top:0;">HMorix Pharma — Onboarding Receipt</h2>
          <p>Your pharmacy <strong>${escapeHtml(shopName)}</strong> has been registered.</p>
          <div style="background:#134e4a;color:#fff;padding:16px;border-radius:12px;text-align:center;margin:16px 0;">
            <div style="font-size:12px;opacity:0.85;">CLIENT TOKEN</div>
            <div style="font-size:32px;font-weight:900;letter-spacing:6px;font-family:monospace;">${escapeHtml(token)}</div>
          </div>
          <p style="font-size:12px;color:#334155;"><strong>Agreement SHA-256:</strong> <code>${escapeHtml(sha256)}</code></p>
          <p style="font-size:13px;">Check your live website progress anytime at <a href="${siteUrl}">${siteUrl}</a>.</p>
        </div>
      `;
    } else if (template === 'stage_update') {
      const shopName = data.shopName || 'Medical Store';
      const token = data.token || '';
      const stage = data.stage || '';
      subject = `Website Progress Update: ${shopName} is now "${stage}"`;
      text = `Hello,\n\nYour pharmacy "${shopName}" (Token: ${token}) has progressed to stage: ${stage}.\nView details: ${siteUrl}\n\n— HMorix Pharma`;
      html = `
        <div style="font-family:sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:16px;">
          <h2 style="color:#0f766e;margin-top:0;">Pipeline Stage Update</h2>
          <p><strong>${escapeHtml(shopName)}</strong> (Token: <code>${escapeHtml(token)}</code>)</p>
          <p style="font-size:16px;">New Stage: <strong style="color:#0d9488;">${escapeHtml(stage)}</strong></p>
          <p><a href="${siteUrl}">Open Client Portal</a></p>
        </div>
      `;
    } else if (template === 'ticket_update') {
      const ticketTitle = data.title || 'Support Ticket';
      const status = data.status || 'Updated';
      subject = `Support Ticket "${ticketTitle}" — ${status}`;
      text = `Hello,\n\nYour support ticket "${ticketTitle}" is now "${status}".\nCheck replies at ${siteUrl}\n\n— HMorix Pharma Support`;
      html = `
        <div style="font-family:sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:16px;">
          <h2 style="color:#0f766e;margin-top:0;">Support Ticket Update</h2>
          <p>Ticket: <strong>${escapeHtml(ticketTitle)}</strong></p>
          <p>Status: <strong>${escapeHtml(status)}</strong></p>
          <p><a href="${siteUrl}">Open HMorix Pharma Portal</a></p>
        </div>
      `;
    } else {
      if (caller.role !== 'super_admin') {
        return res.status(403).json({ error: 'Custom emails are restricted to Super Admin' });
      }
      const customSubject = String(body.subject || '').trim();
      const customMessage = String(body.message || '').trim();
      if (!customSubject || !customMessage) {
        return res.status(400).json({ error: 'Subject and message are required' });
      }
      subject = customSubject;
      text = `${customMessage}\n\n— HMorix Pharma (${siteUrl})`;
      html = `
        <div style="font-family:sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:16px;">
          <h2 style="color:#0f766e;margin-top:0;">HMorix Pharma</h2>
          <p style="white-space:pre-line;">${escapeHtml(customMessage)}</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />
          <p style="font-size:12px;color:#64748b;"><a href="${siteUrl}">${siteUrl}</a></p>
        </div>
      `;
    }

    const result = await sendGmailMessage({ to, subject, html, text });
    return res.status(200).json({ ok: true, messageId: result.messageId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to send email';
    return res.status(500).json({ error: msg });
  }
}
