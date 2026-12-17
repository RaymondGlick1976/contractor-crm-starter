// =============================================
// SET USER PIN (staff endpoint) - sets a team member's username and/or PIN
// POST { appUserId?, username?, pin? }
//   - appUserId omitted → the caller's own record
//   - anyone can change their own; changing someone else needs "manage users"
// =============================================

const { success, error, handleCors, parseBody, requireStaff } = require('./utils');
const { USERNAME_RE, PIN_RE, normalizeUsername, pinToPassword } = require('./pin-utils');

exports.handler = async (event) => {
  const cors = handleCors(event);
  if (cors) return cors;
  if (event.httpMethod !== 'POST') return error('Method not allowed', 405);

  const auth = await requireStaff(event);
  if (auth.response) return auth.response;

  const body = parseBody(event);
  const targetId = body.appUserId || auth.member.id;
  if (targetId !== auth.member.id && !auth.member.role?.can_manage_users) {
    return error('You do not have permission to do that.', 403);
  }

  const hasUsername = body.username !== undefined && body.username !== null && String(body.username).trim() !== '';
  const hasPin = body.pin !== undefined && body.pin !== null && String(body.pin).trim() !== '';
  if (!hasUsername && !hasPin) return error('Enter a username or a PIN.');

  const username = normalizeUsername(body.username);
  const pin = String(body.pin || '').trim();
  if (hasUsername && !USERNAME_RE.test(username)) {
    return error('Username must be 3–30 characters: letters, numbers, dot, dash or underscore.');
  }
  if (hasPin && !PIN_RE.test(pin)) return error('PIN must be exactly 6 digits.');

  try {
    const { data: target } = await auth.admin.from('app_users')
      .select('id, user_id, username').eq('id', targetId).eq('org_id', auth.orgId).maybeSingle();
    if (!target || !target.user_id) return error('Team member not found.', 404);

    if (hasUsername && username !== (target.username || '').toLowerCase()) {
      const { data: taken } = await auth.admin.from('app_users')
        .select('id').eq('org_id', auth.orgId).eq('username', username).neq('id', target.id).limit(1);
      if (taken && taken.length) return error('That username is already taken.', 409);
    }
    // A PIN needs a username to go with it
    if (hasPin && !hasUsername && !target.username) return error('Set a username along with the PIN.');

    if (hasPin) {
      const { error: pwErr } = await auth.admin.auth.admin.updateUserById(target.user_id, {
        password: pinToPassword(target.user_id, pin)
      });
      if (pwErr) {
        console.error('[set-user-pin] updateUser failed:', pwErr);
        return error('Could not save the PIN. Please try again.', 500);
      }
    }

    const update = { pin_failed_attempts: 0, pin_locked_until: null };
    if (hasUsername) update.username = username;
    const { error: upErr } = await auth.admin.from('app_users').update(update)
      .eq('id', target.id).eq('org_id', auth.orgId);
    if (upErr) {
      if (/duplicate|unique/i.test(upErr.message || '')) return error('That username is already taken.', 409);
      throw upErr;
    }
    return success({ ok: true });
  } catch (err) {
    console.error('[set-user-pin] error:', err);
    return error('Something went wrong. Please try again.', 500);
  }
};
