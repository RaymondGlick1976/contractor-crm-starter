// =============================================
// SEND PORTAL - staff emails a customer a direct link to their portal.
//
//   POST { action:'send',  customer_id, message }   -> { results: { email }, any_sent }
//   POST { action:'revoke', customer_id }                    -> revoke active link
//
// The link reuses the existing portal entry point (/portal/verify.html?token=…).
// A 'portal_access' token in auth_tokens is random (uuid_generate_v4 via the DB
// default — never derived from the customer id), lives ~30 days, is multi-use
// and revocable. The full token is NEVER written to logs or any third party.
// =============================================

const { requireStaff, getSiteUrl, platformFrom, getOrgSetting, success, error, handleCors, parseBody } = require('./utils');
const { getUserSender, sendAsUser } = require('./user-sender');

const PORTAL_TOKEN_DAYS = 30;
const RATE_LIMIT_PER_HOUR = 5;

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

exports.handler = async (event) => {
  const corsResponse = handleCors(event);
  if (corsResponse) return corsResponse;

  const auth = await requireStaff(event);
  if (auth.response) return auth.response;
  const supabase = auth.db; // acts as the signed-in staff member → RLS scopes everything to their org

  if (event.httpMethod !== 'POST') return error('Method not allowed', 405);

  const body = parseBody(event);
  const customerId = body.customer_id;
  const action = body.action || 'send';
  if (!customerId) return error('Missing customer_id', 400);

  // The customer must exist in the caller's org (RLS enforces the org match).
  const { data: customer } = await supabase
    .from('customers')
    .select('id, name, first_name, email, phone, email_is_placeholder')
    .eq('id', customerId)
    .single();
  if (!customer) return error('Customer not found', 404);

  // ---- Revoke the active link -----------------------------------------
  if (action === 'revoke') {
    const { error: revErr } = await supabase
      .from('auth_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('customer_id', customerId)
      .eq('token_type', 'portal_access')
      .is('revoked_at', null);
    if (revErr) return error('Could not revoke the link', 500);
    return success({ revoked: true });
  }

  // ---- Send -----------------------------------------------------------
  // Rate limit: a few sends per customer per hour.
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from('portal_sends')
    .select('id', { count: 'exact', head: true })
    .eq('customer_id', customerId)
    .gte('created_at', since);
  if ((count || 0) >= RATE_LIMIT_PER_HOUR) {
    return error('Too many portal links sent to this customer in the last hour. Please try again later.', 429);
  }

  const company = await getOrgSetting(supabase, auth.orgId, 'company');
  const brandingSetting = await getOrgSetting(supabase, auth.orgId, 'branding');
  const businessName = company.name || 'our';
  const brandColor = /^#[0-9a-f]{3,8}$/i.test(brandingSetting.color || '') ? brandingSetting.color : '#3e855f';
  const replyTo = company.email || company.from_email || null;
  const firstName = (customer.first_name || (customer.name || '').split(' ')[0] || 'there');

  // New token each send — revoke any previously active portal link first so
  // only one link per customer is ever live.
  await supabase
    .from('auth_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('customer_id', customerId)
    .eq('token_type', 'portal_access')
    .is('revoked_at', null);

  const expiresAt = new Date(Date.now() + PORTAL_TOKEN_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: tokenRow, error: tokErr } = await supabase
    .from('auth_tokens')
    .insert({ customer_id: customerId, token_type: 'portal_access', expires_at: expiresAt }) // token + org_id filled by DB default / trigger
    .select('id, token')
    .single();
  if (tokErr || !tokenRow) {
    console.error('portal-send token error:', tokErr && tokErr.message);
    return error('Could not create the portal link. Make sure migration 08-portal-send.sql has been run.', 500);
  }

  const link = `${getSiteUrl()}/portal/verify.html?token=${tokenRow.token}`;

  // Resolve the message. The client sends the edited text with {link} still in
  // it; we fill in the private link here (and defensively the name/business).
  let message = String(body.message || '').trim();
  if (!message) {
    message = `Hi {first_name}, here's your personal link to your {business_name} customer portal: {link}`;
  }
  if (!message.includes('{link}') && !message.includes(link)) {
    return error('Your message must include {link} where the portal link should go.', 400);
  }
  message = message
    .replace(/\{first_name\}/g, firstName)
    .replace(/\{business_name\}/g, businessName)
    .replace(/\{link\}/g, link);

  const logSend = async (channel, toAddress, status, errMsg) => {
    try {
      await supabase.from('portal_sends').insert({
        customer_id: customerId,
        token_id: tokenRow.id,
        channel,
        to_address: toAddress || '',
        status,
        error: errMsg || null,
        sent_by: auth.user.id,
      });
    } catch (e) {
      console.error('portal_sends log error:', e.message);
    }
  };

  const results = {};

  // ---- Email ----------------------------------------------------------
  if (!customer.email || customer.email_is_placeholder) {
    results.email = { status: 'failed', error: 'No real email on file' };
    await logSend('email', customer.email || '', 'failed', 'No real email on file');
  } else {
    const sender = await getUserSender(auth);
    const r = await sendPortalEmail({ to: customer.email, firstName, businessName, brandColor, message, link, company, replyTo, sender });
    results.email = r.ok ? { status: 'sent' } : { status: 'failed', error: r.error };
    await logSend('email', customer.email, r.ok ? 'sent' : 'failed', r.ok ? null : r.error);
  }

  const anySent = Object.values(results).some(r => r.status === 'sent');
  // If the email failed, revoke the freshly-minted link so a
  // dead token isn't left active.
  if (!anySent) {
    await supabase.from('auth_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', tokenRow.id);
  }

  return success({ results, any_sent: anySent });
};

// Branded portal-link email. Mirrors the style used by portal-login.js.
async function sendPortalEmail({ to, firstName, businessName, brandColor, message, link, company, replyTo, sender }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: 'Email is not configured (RESEND_API_KEY is missing).' };

  // Render the staff-edited message as paragraphs; the link is also shown as a
  // button and as copy-paste text so it survives plain-text clients.
  const bodyHtml = esc(message)
    .split('\n\n').map(p => p.trim()).filter(Boolean)
    .map(p => `<p style="color:#475569;font-size:16px;line-height:1.6;margin:0 0 15px;white-space:pre-wrap;">${p.replace(/\n/g, '<br>')}</p>`)
    .join('\n');

  const html = `
    <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#2d2d2d;max-width:600px;margin:0 auto;padding:20px;">
      <div style="background:${brandColor};padding:30px;text-align:center;border-radius:8px 8px 0 0;">
        <h1 style="color:#fff;margin:0;font-size:24px;">${esc(businessName)}</h1>
      </div>
      <div style="background:#fff;padding:30px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;">
        ${bodyHtml}
        <div style="text-align:center;margin:30px 0;">
          <a href="${esc(link)}" style="display:inline-block;background:${brandColor};color:#fff;padding:14px 32px;text-decoration:none;border-radius:6px;font-weight:600;">Open My Portal</a>
        </div>
        <p style="color:#8a8a8a;font-size:13px;word-break:break-all;">Or paste this link into your browser:<br>${esc(link)}</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:30px 0;">
        <p style="color:#8a8a8a;font-size:12px;text-align:center;">${esc(businessName)}${company.phone ? ' · ' + esc(company.phone) : ''}</p>
      </div>
    </body></html>`;

  let res;
  try {
    // Sent from the user's own address, with a copy to them (see user-sender.js)
    ({ response: res } = await sendAsUser({
      apiKey,
      sender,
      from: platformFrom(businessName),
      replyTo,
      message: { to, subject: `Your ${businessName} customer portal`, html, text: message }
    }));
  } catch (err) {
    return { ok: false, error: err.message || 'Email send failed' };
  }

  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    const raw = (result && (result.message || result.error)) || `HTTP ${res.status}`;
    // Most common first-run failure: the sending domain isn't verified in Resend.
    if (res.status === 403 || /not verif|verify (a )?domain|domain is not|testing emails/i.test(String(raw))) {
      const fromAddr = process.env.EMAIL_FROM || '(EMAIL_FROM not set)';
      return {
        ok: false,
        error: `Resend rejected the send because the sending domain isn't verified. In Resend → Domains, add the domain of EMAIL_FROM (${fromAddr}) and create the DKIM/SPF (and Return-Path) DNS records it shows at your DNS host, wait for "Verified", then retry. (Resend said: ${raw})`,
      };
    }
    return { ok: false, error: String(raw) };
  }
  return { ok: true };
}
