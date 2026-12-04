import { createHash, randomBytes, randomInt, scrypt as scryptCallback, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ensure, audit, limit } from './http.mjs';

const OWNER_EMAIL = 'shahob0044@gmail.com';
const sessionDuration = 7 * 24 * 60 * 60 * 1000;
const attemptDuration = 10 * 60 * 1000;
const derive = promisify(scryptCallback);
const random = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

function credentials(email, password) {
  ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, 400, 'Enter a valid email address.');
  ensure(typeof password === 'string' && password.length >= 12 && password.length <= 128,
    400, 'Password must be between 12 and 128 characters.');
}

export function createAuth(db, env, origin, fetcher = fetch, sendMail, logger = console) {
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
  let lastCleanup = 0;

  function configureOwnerPassword(password) {
    if (password == null || password === '') return;
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
      throw new Error('OWNER_PASSWORD must be between 12 and 128 characters.');
    }

    const account = db.one('SELECT * FROM users WHERE lower(email)=?', OWNER_EMAIL);
    const owner = db.one('SELECT id FROM users WHERE is_owner=1');
    if (owner && owner.id !== account?.id) {
      throw new Error('Cannot configure OWNER_PASSWORD because a different owner account already exists.');
    }
    const current = account && db.one('SELECT salt,password_hash FROM password_credentials WHERE user_id=?', account.id);
    if (account?.is_owner && current &&
      equal(scryptSync(password, current.salt, 64).toString('hex'), current.password_hash)) return;

    const salt = randomBytes(16).toString('hex');
    const passwordHash = scryptSync(password, salt, 64).toString('hex');
    db.transaction(() => {
      let userId;
      if (account) {
        db.run("UPDATE users SET is_owner=1,membership_state='Approved' WHERE id=?", account.id);
        userId = account.id;
      } else {
        const result = db.run('INSERT INTO users (google_subject,email,is_owner,membership_state) VALUES (?,?,1,?)',
          'password:' + random(), OWNER_EMAIL, 'Approved');
        userId = Number(result.lastInsertRowid);
      }
      db.run(`INSERT INTO password_credentials (user_id,salt,password_hash) VALUES (?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET salt=excluded.salt,password_hash=excluded.password_hash`,
        userId, salt, passwordHash);
      db.run('DELETE FROM password_reset_codes WHERE user_id=?', userId);
      db.run('DELETE FROM sessions WHERE user_id=?', userId);
    });
  }

  configureOwnerPassword(env.OWNER_PASSWORD);

  function cleanupAuthState() {
    const now = Date.now();
    if (now - lastCleanup < 60 * 60 * 1000) return;
    db.transaction(() => {
      db.run('DELETE FROM oauth_attempts WHERE expires<=?', now);
      db.run('DELETE FROM sessions WHERE expires<=?', now);
      db.run('DELETE FROM password_reset_codes WHERE expires<=?', now);
      db.run('DELETE FROM rate_limits WHERE bucket<?', now - 86400000);
    });
    lastCleanup = now;
  }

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
    return db.one(`SELECT u.*, s.auth_method AS session_provider, p.user_id IS NOT NULL AS registered FROM sessions s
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
    db.run('INSERT INTO sessions (token_hash,user_id,expires,provider,auth_method) VALUES (?,?,?,?,?)',
      digest(token), user.id, Date.now() + sessionDuration, provider === 'password' ? 'google' : provider,
      provider);
    setCookie(res, cookieName, token, sessionDuration);
  }

  function verifiedGoogle(payload) {
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    ensure(payload.email_verified === true && /^[^\s@]+@[^\s@]+$/.test(email), 403, 'Use a Google account with a verified email.');
    return db.transaction(() => {
      let existing = db.one('SELECT * FROM users WHERE google_subject=?', payload.sub);
      const emailMatch = db.one('SELECT * FROM users WHERE lower(email)=?', email);
      if (!existing && emailMatch) {
        ensure(emailMatch.google_subject.startsWith('password:'), 409, 'This email is already associated with another account.');
        db.run('UPDATE users SET google_subject=? WHERE id=?', payload.sub, emailMatch.id);
        existing = emailMatch;
      }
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
      cleanupAuthState();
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

  async function register(req, res, input) {
    const email = normalizeEmail(input.email);
    credentials(email, input.password);
    ensure(email !== OWNER_EMAIL, 403, 'The club owner must use the designated Google account.');
    cleanupAuthState();
    limit(db, 'password-register:' + req.socket.remoteAddress, [[3600000, 8]]);
    ensure(!db.one('SELECT id FROM users WHERE lower(email)=?', email), 409, 'An account with this email already exists.');
    const salt = randomBytes(16).toString('hex');
    const passwordHash = (await derive(input.password, salt, 64)).toString('hex');
    const user = db.transaction(() => {
      ensure(!db.one('SELECT id FROM users WHERE lower(email)=?', email), 409, 'An account with this email already exists.');
      const result = db.run('INSERT INTO users (google_subject,email) VALUES (?,?)', 'password:' + random(), email);
      const userId = Number(result.lastInsertRowid);
      db.run('INSERT INTO password_credentials (user_id,salt,password_hash) VALUES (?,?,?)', userId, salt, passwordHash);
      return db.one('SELECT * FROM users WHERE id=?', userId);
    });
    login(req, res, user, 'password');
    return { ok: true };
  }

  async function passwordLogin(req, res, input) {
    const email = normalizeEmail(input.email);
    ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, 400, 'Enter a valid email address.');
    ensure(typeof input.password === 'string' && input.password.length > 0 && input.password.length <= 128,
      400, 'Enter your password.');
    cleanupAuthState();
    limit(db, 'password-login-ip:' + req.socket.remoteAddress, [[60000, 20], [3600000, 120]]);
    limit(db, 'password-login-account:' + email, [[60000, 8], [3600000, 30]]);
    const account = db.one(`SELECT u.*,c.salt,c.password_hash FROM password_credentials c
      JOIN users u ON u.id=c.user_id WHERE lower(u.email)=?`, email);
    const salt = account?.salt || '00000000000000000000000000000000';
    const candidate = (await derive(input.password, salt, 64)).toString('hex');
    ensure(account && equal(candidate, account.password_hash), 401, 'Email or password is incorrect.');
    login(req, res, account, 'password');
    return { ok: true };
  }

  async function sendPasswordResetEmail(to, code) {
    if (sendMail) return sendMail({ to, code });
    const nodemailer = await import('nodemailer');
    const transport = nodemailer.default.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD.replace(/\s/g, '') },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    });
    try {
      await transport.sendMail({
        from: '"Eco Khwarizmi" <' + env.GMAIL_USER + '>',
        to,
        subject: 'Your Eco Khwarizmi password reset code',
        text: 'Your password reset code is ' + code + '. It expires in 10 minutes. If you did not request this, ignore this email.',
      });
    } finally {
      transport.close();
    }
  }

  async function requestPasswordReset(req, input) {
    const email = normalizeEmail(input.email);
    ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, 400, 'Enter a valid email address.');
    ensure(env.GMAIL_USER && env.GMAIL_APP_PASSWORD, 503, 'Password recovery is not configured.');
    cleanupAuthState();
    limit(db, 'password-reset-request-ip:' + req.socket.remoteAddress, [[3600000, 10]]);
    limit(db, 'password-reset-request-email:' + email, [[3600000, 3]]);
    const account = db.one(`SELECT u.id FROM users u JOIN password_credentials c ON c.user_id=u.id
      WHERE lower(u.email)=?`, email);
    const code = String(randomInt(10000000, 100000000));
    const salt = randomBytes(16).toString('hex');
    const codeHash = (await derive(code, salt, 64)).toString('hex');
    if (account) {
      const expires = Date.now() + 10 * 60 * 1000;
      db.transaction(() => {
        db.run('DELETE FROM password_reset_codes WHERE user_id=?', account.id);
        db.run('INSERT INTO password_reset_codes (user_id,salt,code_hash,expires) VALUES (?,?,?,?)',
          account.id, salt, codeHash, expires);
      });
      setImmediate(() => {
        try {
          if (!db.one('SELECT 1 FROM password_reset_codes WHERE user_id=? AND code_hash=?', account.id, codeHash)) return;
          void sendPasswordResetEmail(email, code).catch(error => {
            logger.error(error);
            try {
              db.run('DELETE FROM password_reset_codes WHERE user_id=? AND code_hash=?', account.id, codeHash);
            } catch (cleanupError) {
              logger.error(cleanupError);
            }
          });
        } catch (error) {
          logger.error(error);
        }
      });
    }
    return { ok: true };
  }

  async function resetPassword(req, res, input) {
    const email = normalizeEmail(input.email);
    ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, 400, 'Enter a valid email address.');
    credentials(email, input.new_password);
    ensure(typeof input.code === 'string' && /^\d{8}$/.test(input.code), 400, 'Enter the 8-digit reset code.');
    limit(db, 'password-reset-confirm-ip:' + req.socket.remoteAddress, [[3600000, 20]]);
    const account = db.one(`SELECT u.id FROM users u JOIN password_credentials c ON c.user_id=u.id
      WHERE lower(u.email)=?`, email);
    const reset = account && db.transaction(() => {
      const row = db.one('SELECT * FROM password_reset_codes WHERE user_id=?', account.id);
      if (!row || row.expires <= Date.now() || row.attempts >= 5) return null;
      if (db.run(`UPDATE password_reset_codes SET attempts=attempts+1
        WHERE user_id=? AND code_hash=? AND attempts<5 AND expires>?`,
        account.id, row.code_hash, Date.now()).changes !== 1) return null;
      return row;
    });
    ensure(reset, 400, 'The reset code is invalid or expired.');
    const candidate = (await derive(input.code, reset.salt, 64)).toString('hex');
    ensure(equal(candidate, reset.code_hash), 400, 'The reset code is invalid or expired.');
    const salt = randomBytes(16).toString('hex');
    const passwordHash = (await derive(input.new_password, salt, 64)).toString('hex');
    db.transaction(() => {
      const current = db.one('SELECT * FROM password_reset_codes WHERE user_id=?', account.id);
      ensure(current?.code_hash === reset.code_hash && current.expires > Date.now(),
        400, 'The reset code is invalid or expired.');
      db.run('UPDATE password_credentials SET salt=?,password_hash=? WHERE user_id=?', salt, passwordHash, account.id);
      db.run('DELETE FROM password_reset_codes WHERE user_id=?', account.id);
      db.run('DELETE FROM sessions WHERE user_id=?', account.id);
    });
    logout(req, res);
    return { ok: true };
  }

  return {
    session, logout, handle, register, passwordLogin, requestPasswordReset, resetPassword,
    available: { ...Object.fromEntries(Object.entries(providers).map(([key, provider]) =>
      [key, Boolean(provider.id && provider.secret)])), password: true,
      passwordRecovery: Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD) },
  };
}
