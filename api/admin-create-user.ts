import {
  escapeHtml,
  getSiteOrigin,
  getSupabaseAdmin,
  parseRequestBody,
  sendGmailMessage,
  sendJson,
  verifyCallerFromRequest,
  type VercelLikeReq,
  type VercelLikeRes
} from './_lib/authAndMailer.js';

export default async function handler(req: VercelLikeReq, res: VercelLikeRes) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const caller = await verifyCallerFromRequest(req.headers.authorization, supabaseAdmin);
    if (caller.role !== 'super_admin') {
      return sendJson(res, 403, { error: 'Only Super Admin can create users' });
    }

    const body = await parseRequestBody(req);
    const fullName = String(body.full_name || '').trim();
    const rawEmail = String(body.email || '').trim().toLowerCase();
    const rawPhone = String(body.phone || '').replace(/\D/g, '').slice(-10);
    const password = String(body.password || '');
    const role = String(body.role || 'client');
    const agentCode = String(body.agent_code || '').trim();
    const clientId = String(body.client_id || '').trim();
    const sendWelcomeEmail = Boolean(body.send_welcome_email);

    if (fullName.length < 2) {
      return sendJson(res, 400, { error: 'Full name is required' });
    }
    if (!['super_admin', 'field_agent', 'developer', 'client'].includes(role)) {
      return sendJson(res, 400, { error: 'Invalid role' });
    }
    if (password.length < 8) {
      return sendJson(res, 400, { error: 'Password must be at least 8 characters' });
    }

    const authEmail = rawEmail || (rawPhone.length === 10 ? `ph_${rawPhone}@phone.hmorix.in` : '');
    if (!authEmail) {
      return sendJson(res, 400, { error: 'Provide either a valid Email or 10-digit Mobile' });
    }

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: authEmail,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        phone: rawPhone || null
      }
    });

    if (createErr || !created.user) {
      return sendJson(res, 400, { error: createErr?.message || 'Failed to create auth user' });
    }

    const newUserId = created.user.id;
    const resolvedAgentCode =
      agentCode ||
      (role === 'field_agent' ? `AGT-${newUserId.slice(0, 4).toUpperCase()}` : null);

    await supabaseAdmin
      .from('profiles')
      .upsert({
        id: newUserId,
        role,
        full_name: fullName,
        phone: rawPhone || null,
        email: rawEmail || authEmail,
        agent_code: resolvedAgentCode
      });

    if (clientId) {
      await supabaseAdmin
        .from('clients')
        .update({ client_user_id: newUserId })
        .eq('id', clientId);
    }

    let emailSent = false;
    let emailError: string | null = null;
    if (sendWelcomeEmail && rawEmail && !rawEmail.endsWith('@phone.hmorix.in')) {
      const siteUrl = getSiteOrigin();
      const safeName = escapeHtml(fullName);
      const safeRole = escapeHtml(role.replace('_', ' ').toUpperCase());
      const safeLoginId = escapeHtml(rawEmail);
      try {
        await sendGmailMessage({
          to: rawEmail,
          subject: 'Welcome to HMorix Pharma Portal — Your Account is Ready',
          text: `Hello ${fullName},\n\nYour HMorix Pharma account (${role}) has been created.\nLogin URL: ${siteUrl}\nLogin Email: ${rawEmail}\n\nPlease sign in and enable Fingerprint / Face Unlock on your phone.\n\n— HMorix Digital Agency`,
          html: `
            <div style="font-family:sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:16px;">
              <h2 style="color:#0f766e;margin-top:0;">Welcome to HMorix Pharma</h2>
              <p>Hello <strong>${safeName}</strong>,</p>
              <p>Your account on <strong>HMorix Pharma</strong> has been activated by ${escapeHtml(caller.full_name)}.</p>
              <div style="background:#f0fdfa;padding:14px;border-radius:12px;margin:16px 0;">
                <div><strong>Role:</strong> ${safeRole}</div>
                <div><strong>Login Email:</strong> ${safeLoginId}</div>
                <div><strong>Portal URL:</strong> <a href="${siteUrl}">${siteUrl}</a></div>
              </div>
              <p style="font-size:13px;color:#475569;">Sign in with the password shared by your administrator, then bind Fingerprint or Face Unlock on your device.</p>
            </div>
          `
        });
        emailSent = true;
      } catch (mailErr) {
        emailError = mailErr instanceof Error ? mailErr.message : 'Email delivery failed';
      }
    }

    return sendJson(res, 200, {
      ok: true,
      user: {
        id: newUserId,
        email: rawEmail || authEmail,
        role,
        full_name: fullName
      },
      emailSent,
      emailError
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return sendJson(res, 500, { error: msg });
  }
}
