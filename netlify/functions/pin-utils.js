// =============================================
// PIN HELPERS (shared by pin-login.js and set-user-pin.js)
// A staff PIN is never used as the Supabase password directly. It is turned into a
// long password with an HMAC keyed by a server-only secret, so the only way to try a
// PIN is through the pin-login function (which locks the account after repeated misses).
// Someone calling Supabase directly with a guessed PIN gets nowhere.
//
// Secret: PIN_PEPPER if set, otherwise SUPABASE_SERVICE_ROLE_KEY. Changing it later
// invalidates every PIN (each person would need a new one set in Settings).
// =============================================

const crypto = require('crypto');

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const PIN_RE = /^\d{6}$/;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function normalizeUsername(v) {
  return String(v || '').trim().toLowerCase();
}

function pinToPassword(userId, pin) {
  const secret = process.env.PIN_PEPPER || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('No secret configured for PIN hashing');
  return crypto.createHmac('sha256', secret).update(`${userId}:${pin}`).digest('hex');
}

// A team member added by hand without an email still needs an address for their Supabase login.
// They get this placeholder: it is never shown and nothing is ever sent to it.
const PLACEHOLDER_PREFIX = 'noemail+';
function placeholderEmail(username, host) {
  return `${PLACEHOLDER_PREFIX}${username}-${crypto.randomBytes(4).toString('hex')}@${host}`;
}
function isPlaceholderEmail(email) {
  return String(email || '').toLowerCase().startsWith(PLACEHOLDER_PREFIX);
}

module.exports = {
  USERNAME_RE, PIN_RE, MAX_ATTEMPTS, LOCK_MINUTES, normalizeUsername, pinToPassword,
  placeholderEmail, isPlaceholderEmail
};
