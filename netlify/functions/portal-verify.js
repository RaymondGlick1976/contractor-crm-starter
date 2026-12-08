// =============================================
// PORTAL VERIFY - Validate Magic Link & Create Session
// =============================================

const { getSupabase, success, error, handleCors, setSessionCookie, generateToken } = require('./utils');

exports.handler = async (event) => {
  // Handle CORS
  const corsResponse = handleCors(event);
  if (corsResponse) return corsResponse;
  
  // Get token from query string OR body
  let token = event.queryStringParameters?.token;
  
  if (!token && event.body) {
    try {
      const body = JSON.parse(event.body);
      token = body.token;
    } catch (e) {
      // ignore parse error
    }
  }
  
  if (!token) {
    return error('Missing token', 400);
  }
  
  const supabase = getSupabase();
  
  try {
    // Find and validate token. Two kinds open a portal session:
    //   magic_link    - single-use, short-lived (customer requested a login link)
    //   portal_access - multi-use, ~30 days, revocable (staff "Send Portal" link)
    const { data: authToken, error: tokenError } = await supabase
      .from('auth_tokens')
      .select('*, customer:customers(*)')
      .eq('token', token)
      .in('token_type', ['magic_link', 'portal_access'])
      .single();

    // Generic message for every failure path so a bad/expired/revoked link
    // never reveals whether the customer exists.
    if (tokenError || !authToken) {
      return error('Invalid or expired token', 400);
    }

    // Revoked (portal_access only) or expired → dead link.
    if (authToken.revoked_at) {
      return error('Invalid or expired token', 400);
    }
    if (new Date(authToken.expires_at) < new Date()) {
      return error('Invalid or expired token', 400);
    }

    if (authToken.token_type === 'magic_link') {
      // Single-use: reject if already consumed, then mark used.
      if (authToken.used_at) return error('Invalid or expired token', 400);
      await supabase
        .from('auth_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('id', authToken.id);
    } else {
      // portal_access stays usable for its whole life; just record the open.
      await supabase
        .from('auth_tokens')
        .update({
          last_opened_at: new Date().toISOString(),
          open_count: (authToken.open_count || 0) + 1,
        })
        .eq('id', authToken.id);
    }

    // Create session token
    const sessionToken = generateToken();
    const sessionExpires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
    
    await supabase
      .from('auth_tokens')
      .insert({
        customer_id: authToken.customer_id,
        token: sessionToken,
        token_type: 'session',
        expires_at: sessionExpires.toISOString(),
        ip_address: event.headers['x-forwarded-for'] || event.headers['client-ip'],
        user_agent: event.headers['user-agent'],
      });
    
    // Update customer last login
    await supabase
      .from('customers')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', authToken.customer_id);
    
    // Log activity
    await supabase
      .from('activity_log')
      .insert({
        customer_id: authToken.customer_id,
        activity_type: 'login',
        description: 'Customer logged in via magic link',
        ip_address: event.headers['x-forwarded-for'] || event.headers['client-ip'],
      });
    
    // Return success with session cookie
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': setSessionCookie(sessionToken),
      },
      body: JSON.stringify({ success: true })
    };
    
  } catch (err) {
    console.error('Verify error:', err);
    return error('Invalid or expired token', 400);
  }
};
