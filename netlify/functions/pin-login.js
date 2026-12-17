// =============================================
// PIN LOGIN (public endpoint - nobody is signed in yet)
// POST { username, pin }  →  { access_token, refresh_token }
// The browser hands the tokens to supabase.auth.setSession().
// Wrong answers always look the same (no hint whether the username exists), and an
// account locks for a while after too many wrong PINs.
// =============================================

const { createClient } = require('@supabase/supabase-js');
const { getSupabase, success, error, handleCors, parseBody } = require('./utils');
const { USERNAME_RE, PIN_RE, MAX_ATTEMPTS, LOCK_MINUTES, normalizeUsername, pinToPassword } = require('./pin-utils');

const BAD = 'Incorrect username or PIN.';

exports.handler = async (event) => {
  const cors = handleCors(event);
  if (cors) return cors;
  if (event.httpMethod !== 'POST') return error('Method not allowed', 405);

  const body = parseBody(event);
  const username = normalizeUsername(body.username);
  const pin = String(body.pin || '').trim();
  if (!USERNAME_RE.test(username) || !PIN_RE.test(pin)) return error(BAD, 401);

  try {
    const admin = getSupabase();
    const { data: rows } = await admin.from('app_users')
      .select('id, user_id, is_active, pin_failed_attempts, pin_locked_until')
      .eq('username', username).limit(1);
    const row = rows && rows[0];
    if (!row || !row.user_id || !row.is_active) return error(BAD, 401);

    if (row.pin_locked_until && new Date(row.pin_locked_until) > new Date()) {
      return error(`Too many wrong tries. Try again in ${LOCK_MINUTES} minutes, or ask your admin to reset your PIN.`, 429);
    }

    const { data: authUser, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
    if (userErr || !authUser?.user?.email) return error(BAD, 401);

    // A throwaway client so this sign-in doesn't create a session on the server
    const anon = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: signIn, error: signErr } = await anon.auth.signInWithPassword({
      email: authUser.user.email,
      password: pinToPassword(row.user_id, pin)
    });

    if (signErr || !signIn?.session) {
      const attempts = (row.pin_failed_attempts || 0) + 1;
      const lock = attempts >= MAX_ATTEMPTS;
      await admin.from('app_users').update({
        pin_failed_attempts: lock ? 0 : attempts,
        pin_locked_until: lock ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString() : null
      }).eq('id', row.id);
      return error(BAD, 401);
    }

    if (row.pin_failed_attempts || row.pin_locked_until) {
      await admin.from('app_users').update({ pin_failed_attempts: 0, pin_locked_until: null }).eq('id', row.id);
    }
    return success({
      access_token: signIn.session.access_token,
      refresh_token: signIn.session.refresh_token
    });
  } catch (err) {
    console.error('[pin-login] error:', err);
    return error('Sign-in failed. Please try again.', 500);
  }
};
