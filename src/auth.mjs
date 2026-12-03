import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ensure, audit, limit } from './http.mjs';

const OWNER_EMAIL = 'shahob0044@gmail.com';
const sessionDuration = 7 * 24 * 60 * 60 * 1000;
const attemptDuration = 10 * 60 * 1000;
const random = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createAuth(db, env, origin, fetcher = fetch) {
  const secure = origin.startsWith('https:');
  const cookieName = secure ? '__Host-eco_session' : 'eco_session';
  const attemptName = secure ? '__Host-eco_oauth' : 'eco_oauth';
  const providers = {
    google: {
      id: env.GOOGLE_CLIENT_ID,
      secret: env.GOOGLE_CLIENT_SECRET,
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      keys: 'https://www.googleapis.com/oauth2/v3/certs',
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      scope: 'openid email profile',
    },
    telegram: {
      id: env.TELEGRAM_CLIENT_ID,
      secret: env.TELEGRAM_CLIENT_SECRET,
      authorize: 'https://oauth.telegram.org/auth',
      token: 'https://oauth.telegram.org/token',
      keys: 'https://oauth.telegram.org/.well-known/jwks.json',
      issuer: 'https://oauth.telegram.org',
      scope: 'openid profile',
    },
  };
  const resolvers = new Map();

  function cookie(req, name) {
    return (req.headers.cookie || '').split(';').map(part => part.trim())
      .find(part => part.startsWith(name + '='))?.slice(name.length + 1) || '';
  }

  function setCookie(res, name, value, duration) {
    res.appendHeader('Set-Cookie', name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
      Math.floor(duration / 1000) + (secure ? '; Secure' : ''));
  }

  function session(req) {
    const token = cookie(req, cookieName);
    if (!token) return null;
    return db.one(`SELECT u.*, s.provider AS session_provider, p.user_id IS NOT NULL AS registered FROM sessions s
      JOIN users u ON u.id=s.user_id LEFT JOIN profiles p ON p.user_id=u.id
      WHERE s.token_hash=? AND s.expires>? AND u.suspended=0`, digest(token), Date.now()) || null;
  }

  function logout(req, res) {
    const token = cookie(req, cookieName);
    if (token) db.run('DELETE FROM sessions WHERE token_hash=?', digest(token));
    setCookie(res, cookieName, '', 0);
  }

  function login(req, res, user, provider) {
    ensure(!user.suspended, 403, 'This account is suspended.');
    logout(req, res);
    const token = random();
    db.run('INSERT INTO sessions (token_hash,user_id,expires,provider) VALUES (?,?,?,?)', digest(token), user.id, Date.now() + sessionDuration, provider);
    setCookie(res, cookieName, token, sessionDuration);
  }

  function verifiedGoogle(payload) {
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    ensure(payload.email_verified === true && /^[^\s@]+@[^\s@]+$/.test(email), 403, 'Use a Google account with a verified email.');
    return db.transaction(() => {
      const existing = db.one('SELECT * FROM users WHERE google_subject=?', payload.sub);
      const owner = Number(email === OWNER_EMAIL);
      ensure(!existing?.suspended, 403, 'This account is suspended.');
      ensure(!existing?.is_owner || owner, 403, 'The owner must use the designated Google account.');
      if (existing) {
        db.run("UPDATE users SET email=?,is_owner=?,membership_state=CASE WHEN ?=1 THEN 'Approved' ELSE membership_state END WHERE id=?",
          email, owner, owner, existing.id);
        if (owner && !existing.is_owner) audit(db, existing, 'owner.verified', 'user', existing.id);
        return db.one('SELECT * FROM users WHERE id=?', existing.id);
      }
      const result = db.run('INSERT INTO users (google_subject,email,is_owner,membership_state) VALUES (?,?,?,?)',
        payload.sub, email, owner, owner ? 'Approved' : 'Pending');
      const user = db.one('SELECT * FROM users WHERE id=?', Number(result.lastInsertRowid));
      if (owner) audit(db, user, 'owner.verified', 'user', user.id);
      return user;
    });
  }

  function telegramAccount(payload, attempt, actor) {
    if (!attempt.user_id) {
      const linked = db.one(`SELECT u.* FROM identities i JOIN users u ON u.id=i.user_id
        WHERE i.provider='telegram' AND i.subject=?`, payload.sub);
      ensure(linked && !linked.is_owner, 403, 'Sign in with Google to link Telegram or access the owner account.');
      return linked;
    }
    ensure(actor?.id === attempt.user_id && actor.session_provider === 'google', 403, 'Sign in again to link Telegram.');
    const username = typeof payload.preferred_username === 'string' ? payload.preferred_username : null;
    db.transaction(() => {
      const sameSubject = db.one("SELECT user_id FROM identities WHERE provider='telegram' AND subject=?", payload.sub);
      ensure(!sameSubject || sameSubject.user_id === actor.id, 409, 'This Telegram account is already linked.');
      db.run(`INSERT INTO identities VALUES ('telegram',?,?,?)
        ON CONFLICT(provider,user_id) DO UPDATE SET subject=excluded.subject,username=excluded.username`,
        payload.sub, actor.id, username);
    });
    return actor;
  }

  async function handle(req, res, url, providerName, phase) {
    const provider = providers[providerName];
    ensure(provider?.id && provider.secret, 503, 'This sign-in method is awaiting configuration.');
    limit(db, 'oauth:' + req.socket.remoteAddress, [[60000, 40], [3600000, 160]]);
    const callback = origin + '/auth/' + providerName + '/callback';
    const actor = session(req);
    if (phase === 'start') {
      const isLink = providerName === 'telegram' && url.searchParams.get('link') === '1';
      ensure(!isLink || actor?.session_provider === 'google', 401, 'Sign in with Google to link Telegram.');
      const handleToken = random();
      const state = random();
      const nonce = random();
      const verifier = random();
      db.run('DELETE FROM oauth_attempts WHERE expires<=?', Date.now());
      db.run('DELETE FROM sessions WHERE expires<=?', Date.now());
      db.run('DELETE FROM rate_limits WHERE bucket<?', Date.now() - 86400000);
      db.run('INSERT INTO oauth_attempts VALUES (?,?,?,?,?,?,?)',
        digest(handleToken), state, nonce, verifier, providerName, isLink ? actor.id : null, Date.now() + attemptDuration);
      setCookie(res, attemptName, handleToken, attemptDuration);
      const target = new URL(provider.authorize);
      target.search = new URLSearchParams({
        client_id: provider.id, redirect_uri: callback, response_type: 'code', scope: provider.scope, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        ...(providerName === 'google' ? { nonce, prompt: 'select_account' } : {}),
      });
      res.writeHead(303, { Location: target.href }).end();
      return;
    }

    const token = cookie(req, attemptName);
    ensure(token, 400, 'Your sign-in attempt expired. Start again.');
    const attempt = db.one('SELECT * FROM oauth_attempts WHERE token_hash=?', digest(token));
    ensure(attempt && attempt.provider === providerName && attempt.expires > Date.now() &&
      equal(attempt.state, url.searchParams.get('state')), 400, 'Your sign-in attempt expired. Start again.');
    ensure(db.run('DELETE FROM oauth_attempts WHERE token_hash=?', digest(token)).changes === 1, 400, 'Start a new sign-in attempt.');
    setCookie(res, attemptName, '', 0);
    const code = url.searchParams.get('code');
    ensure(code, 400, 'Sign-in was cancelled.');
    const basic = providerName === 'telegram';
    const response = await fetcher(provider.token, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(basic ? { Authorization: 'Basic ' + Buffer.from(provider.id + ':' + provider.secret).toString('base64') } : {}),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: callback, client_id: provider.id, code_verifier: attempt.verifier,
        ...(basic ? {} : { client_secret: provider.secret }),
      }),
      signal: AbortSignal.timeout(10000),
    });
    ensure(response.ok, 502, 'The sign-in provider could not complete this request.');
    const { id_token } = await response.json();
    ensure(typeof id_token === 'string', 502, 'The sign-in provider returned an incomplete response.');
    const { createRemoteJWKSet, customFetch, jwtVerify } = await import('jose');
    if (!resolvers.has(providerName)) resolvers.set(providerName, createRemoteJWKSet(new URL(provider.keys), { [customFetch]: fetcher }));
    let payload;
    try {
      ({ payload } = await jwtVerify(id_token, resolvers.get(providerName), {
        algorithms: ['RS256'], issuer: provider.issuer, audience: provider.id,
        requiredClaims: ['iat', 'exp', 'sub'], maxTokenAge: '10 minutes', clockTolerance: 30,
      }));
    } catch {
      ensure(false, 403, 'The sign-in provider could not verify this account.');
    }
    ensure(typeof payload.sub === 'string' && payload.sub.length > 0 &&
      (providerName !== 'google' || (equal(payload.nonce, attempt.nonce) && (!payload.azp || payload.azp === provider.id))), 403, 'The sign-in provider could not verify this account.');
    const user = providerName === 'google' ? verifiedGoogle(payload) : telegramAccount(payload, attempt, actor);
    login(req, res, user, attempt.user_id ? 'google' : providerName);
    res.writeHead(303, { Location: attempt.user_id ? '/#profile' : '/#dashboard' }).end();
  }

  return {
    session, logout, handle,
    available: Object.fromEntries(Object.entries(providers).map(([key, provider]) => [key, Boolean(provider.id && provider.secret)])),
  };
}
