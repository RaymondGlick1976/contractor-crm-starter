// =============================================
// TEAM CHAT - TEXT ALERT ON @MENTION
//
// Staff endpoint. POST { message_id }; texts each team member mentioned in
// that chat message.
//
// Everything is read through the caller's own client, so row-level security
// keeps it inside their business. The function only ever texts numbers saved
// on app_users, about a message that really exists, once per message.
//
// Needs these Netlify environment variables (does nothing until they are set):
//   TWILIO_ACCOUNT_SID
//   TWILIO_AUTH_TOKEN
//   TWILIO_FROM_NUMBER            e.g. +14135550123
//   (or TWILIO_MESSAGING_SERVICE_SID instead of TWILIO_FROM_NUMBER)
// =============================================

const { requireStaff, getSiteUrl, success, error, handleCors, parseBody } = require('./utils');

// US numbers only: "413-555-0123" / "(413) 555 0123" / "+1 413 555 0123" -> "+14135550123"
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return null;
}

function buildText({ author, dealName, body, link }) {
  let snippet = String(body || '').replace(/\s+/g, ' ').trim();
  if (snippet.length > 160) snippet = snippet.slice(0, 159) + '…';
  const where = dealName ? ` on ${dealName}` : '';
  const quote = snippet ? `: "${snippet}"` : ' (file attached)';
  return `Team Chat: ${author} mentioned you${where}${quote}${link ? ' ' + link : ''}`;
}

function twilioConfigured() {
  return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN &&
    (process.env.TWILIO_FROM_NUMBER || process.env.TWILIO_MESSAGING_SERVICE_SID));
}

async function sendSms(to, text) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const params = new URLSearchParams({ To: to, Body: text });
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) {
    params.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID);
  } else {
    params.set('From', process.env.TWILIO_FROM_NUMBER);
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Twilio ${res.status}: ${detail.slice(0, 300)}`);
  }
}

exports.handler = async (event) => {
  const cors = handleCors(event);
  if (cors) return cors;
  if (event.httpMethod !== 'POST') return error('Method not allowed', 405);

  try {
    const auth = await requireStaff(event);
    if (auth.response) return auth.response;
    const supabase = auth.db; // acts as the caller: RLS limits every query to their business

    const { message_id: messageId } = parseBody(event);
    if (!messageId) return error('Missing message_id');

    if (!twilioConfigured()) return success({ configured: false, sent: 0 });

    const { data: message, error: msgError } = await supabase
      .from('chat_messages').select('*').eq('id', messageId).maybeSingle();
    if (msgError) throw msgError;
    if (!message) return error('Message not found', 404);

    const mentions = Array.isArray(message.mentions) ? message.mentions : [];
    if (message.alerted_at || !mentions.length) return success({ configured: true, sent: 0 });

    // Claim the message before sending so a repeat call can never text twice
    const { data: claimed, error: claimError } = await supabase
      .from('chat_messages').update({ alerted_at: new Date().toISOString() })
      .eq('id', messageId).is('alerted_at', null).select('id');
    if (claimError) throw claimError;
    if (!claimed || !claimed.length) return success({ configured: true, sent: 0 });

    const { data: users, error: userError } = await supabase
      .from('app_users').select('id, name, phone, chat_text_alerts, is_active').in('id', mentions);
    if (userError) throw userError;

    let dealName = '';
    if (message.job_id) {
      const { data: job } = await supabase.from('jobs').select('name').eq('id', message.job_id).maybeSingle();
      dealName = job?.name || '';
    }

    const siteUrl = getSiteUrl();
    const text = buildText({
      author: message.user_name || 'Someone',
      dealName,
      body: message.body,
      link: siteUrl ? `${siteUrl}/admin/team-chat.html` : '',
    });

    let sent = 0;
    const failed = [];
    for (const user of users || []) {
      if (user.id === message.user_id) continue;            // never text the author
      if (user.is_active === false) continue;
      if (user.chat_text_alerts === false) continue;
      const to = normalizePhone(user.phone);
      if (!to) continue;
      try {
        await sendSms(to, text);
        sent++;
      } catch (smsError) {
        console.error(`Chat alert to ${user.name} failed:`, smsError.message);
        failed.push(user.name);
      }
    }

    return success({ configured: true, sent, failed });
  } catch (err) {
    console.error('chat-mention-alert error:', err);
    return error('Failed to send chat alert', 500);
  }
};

// Exposed for tests
exports._test = { normalizePhone, buildText };
