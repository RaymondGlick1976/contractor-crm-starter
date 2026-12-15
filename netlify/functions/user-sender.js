// Emails a team member sends go out from their own address and they get a copy.
// The address is app_users.sender_email ("Email for sending" on the team member form),
// falling back to their sign-in email.

// auth = the result of requireStaff(event)
async function getUserSender(auth) {
  let name = (auth && auth.member && auth.member.name) || '';
  let email = '';
  try {
    const { data: me } = await auth.db.from('app_users')
      .select('name, email, sender_email').eq('id', auth.member.id).maybeSingle();
    name = ((me && me.name) || name || '').trim();
    email = String((me && (me.sender_email || me.email)) || (auth.user && auth.user.email) || '').trim().toLowerCase();
  } catch (err) {
    console.error('Could not load sender details (non-blocking):', err);
  }
  return { name, email: EMAIL_RE.test(email) ? email : '' };
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map(e => String(e || '').trim()).filter(Boolean);

// Send one email through Resend as the user.
//   sender   { name, email } from getUserSender() (email '' = no personal address)
//   from     the usual sender, used when there is no personal address or Resend refuses it
//   replyTo  the usual reply-to for that sender
//   message  { to, cc, bcc, subject, html, text, ... } — cc/bcc may be a list or comma-separated text
//   copySender  false = don't CC the user (bulk sends)
// Resend only accepts a from address on a domain verified in the Resend account. If the
// user's address is refused, the email is sent from the usual sender with replies going
// to the user instead.
// Returns { response, sentFrom, cc }: response is the final fetch response (body unread),
// sentFrom is the user's address when it was used, otherwise null.
async function sendAsUser({ apiKey, sender, from, replyTo, message, copySender = true }) {
  const senderEmail = (sender && sender.email) || '';
  const { to, cc, bcc, ...rest } = message;
  const toLower = toList(to).map(e => e.toLowerCase());
  const ccList = toList(cc);
  if (copySender && senderEmail && !toLower.includes(senderEmail)
      && !ccList.some(e => e.toLowerCase() === senderEmail)) {
    ccList.push(senderEmail);
  }
  const bccList = toList(bcc);

  const post = (fromValue, replyToValue) => fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: fromValue,
      ...(replyToValue ? { reply_to: replyToValue } : {}),
      to,
      ...(ccList.length ? { cc: ccList } : {}),
      ...(bccList.length ? { bcc: bccList } : {}),
      ...rest
    })
  });

  if (senderEmail) {
    const fallbackName = (String(from || '').match(/^\s*(.*?)\s*</) || [])[1] || '';
    const displayName = String(sender.name || fallbackName).replace(/[<>"]/g, '').trim();
    const response = await post(displayName ? `${displayName} <${senderEmail}>` : senderEmail, null);
    if (response.ok) return { response, sentFrom: senderEmail, cc: ccList };
    const firstError = await response.json().catch(() => ({}));
    console.warn('Could not send from', senderEmail, '- using the usual sender:', firstError);
    return { response: await post(from, senderEmail), sentFrom: null, cc: ccList };
  }
  return { response: await post(from, replyTo || null), sentFrom: null, cc: ccList };
}

module.exports = { getUserSender, sendAsUser };
