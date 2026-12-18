// =============================================
// TEAM CHAT @MENTION EMAIL (staff endpoint)
// POST { message_id }
//
// When someone is @mentioned in Team Chat they get a to-do on the Today list (made in the
// browser, see notifyMentions in public/js/team-chat.js). This also emails each of them at
// their "Email for sending" address, or their sign-in email when they have none (never a
// placeholder noemail+ address). Only for a note posted in the last 10 minutes, so an old
// note can't be used to send email again later.
// =============================================

const { requireStaff, getOrgSetting, getSiteUrl, platformFrom, success, error } = require('./utils');
const { isPlaceholderEmail } = require('./pin-utils');

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const MAX_AGE_MS = 10 * 60 * 1000;
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, body: '' };
  if (event.httpMethod !== 'POST') return error('Method not allowed', 405);

  const auth = await requireStaff(event);
  if (auth.response) return auth.response;

  let messageId = '';
  try { messageId = String(JSON.parse(event.body || '{}').message_id || ''); } catch (e) { /* bad body */ }
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return error('message_id required', 400);

  try {
    // Read as the signed-in staff member: RLS keeps this to their own business
    const { data: msg, error: msgErr } = await auth.db.from('chat_messages')
      .select('id, user_id, user_name, body, mentions, created_at').eq('id', messageId).maybeSingle();
    if (msgErr) throw msgErr;
    if (!msg) return error('Message not found', 404);
    if (Date.now() - new Date(msg.created_at).getTime() > MAX_AGE_MS) return success({ sent: 0, skipped: 'too old' });

    const ids = (Array.isArray(msg.mentions) ? msg.mentions : []).filter(id => id && id !== msg.user_id);
    if (!ids.length) return success({ sent: 0 });

    const { data: people, error: pplErr } = await auth.db.from('app_users')
      .select('id, name, email, sender_email, is_active').in('id', ids);
    if (pplErr) throw pplErr;
    const recipients = (people || []).filter(p => p.is_active !== false).map(p => {
      const candidates = [p.sender_email, p.email].map(e => String(e || '').trim().toLowerCase());
      return { name: p.name || '', email: candidates.find(e => EMAIL_RE.test(e) && !isPlaceholderEmail(e)) || '' };
    }).filter(p => p.email);
    if (!recipients.length) return success({ sent: 0, skipped: 'no email addresses' });

    if (!process.env.RESEND_API_KEY) return success({ sent: 0, skipped: 'email not configured' });

    const company = await getOrgSetting(auth.db, auth.orgId, 'company');
    const companyName = company.name || 'Our team';
    const replyTo = EMAIL_RE.test(String(company.email || '')) ? company.email : undefined;
    const siteUrl = getSiteUrl();
    const author = msg.user_name || 'Someone';
    const body = String(msg.body || '').trim() || '(attachment)';

    let sent = 0;
    for (const r of recipients) {
      const html = `
        <div style="font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; font-size: 15px; color: #1f2937; max-width: 560px;">
          <p>Hi ${esc(r.name.split(' ')[0] || 'there')},</p>
          <p><strong>${esc(author)}</strong> tagged you in Team Chat. It's on your Today list.</p>
          <blockquote style="margin: 16px 0; padding: 12px 16px; background: #f3f4f6; border-left: 4px solid #6b7280; white-space: pre-wrap;">${esc(body)}</blockquote>
          <p><a href="${siteUrl}/admin/today.html">Open my Today list</a> &nbsp;·&nbsp; <a href="${siteUrl}/admin/team-chat.html">Open Team Chat</a></p>
          <p style="color: #6b7280; font-size: 13px;">${esc(companyName)}</p>
        </div>`;
      const text = `${author} tagged you in Team Chat. It's on your Today list.\n\n"${body}"\n\nToday list: ${siteUrl}/admin/today.html\nTeam Chat: ${siteUrl}/admin/team-chat.html`;
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: platformFrom(companyName), to: r.email,
            ...(replyTo ? { reply_to: replyTo } : {}),
            subject: `${author} tagged you in Team Chat`, html, text
          })
        });
        if (res.ok) sent++;
        else console.error('[chat-mention-email] Resend refused', r.email, await res.text().catch(() => ''));
      } catch (err) {
        console.error('[chat-mention-email] send failed', r.email, err);
      }
    }
    return success({ sent });
  } catch (err) {
    console.error('[chat-mention-email] error:', err);
    return error('Could not send mention emails', 500);
  }
};
