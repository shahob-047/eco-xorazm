import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db.mjs';
import { createApp } from '../src/server.mjs';
import { limit } from '../src/http.mjs';

test('JSON data survives restart and rolled-back transactions are not saved', () => {
  const directory = mkdtempSync(join(tmpdir(), 'eco-json-db-'));
  try {
    let db = openDatabase(directory, join(directory, 'missing.sqlite'));
    const result = db.run('INSERT INTO users (google_subject,email) VALUES (?,?)', 'persisted-user', 'saved@example.test');
    const userId = Number(result.lastInsertRowid);
    limit(db, 'test-limit', [[1000, 1]], 1000);
    assert.throws(() => db.transaction(() => {
      db.run('UPDATE users SET email=? WHERE id=?', 'rolled-back@example.test', userId);
      throw new Error('rollback');
    }), /rollback/);
    db.close();

    assert.deepEqual(readdirSync(directory).sort(), ['accounts.json', 'activity.json', 'content.json']);
    const accounts = JSON.parse(readFileSync(join(directory, 'accounts.json'), 'utf8'));
    assert.equal(accounts.users.find(user => user.id === userId).email, 'saved@example.test');
    delete accounts.password_reset_codes;
    writeFileSync(join(directory, 'accounts.json'), JSON.stringify(accounts));
    db = openDatabase(directory, join(directory, 'missing.sqlite'));
    assert.equal(db.one('SELECT email FROM users WHERE id=?', userId).email, 'saved@example.test');
    assert.throws(() => limit(db, 'test-limit', [[1000, 1]], 1100), /Too many requests/);
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('password authentication and sessions survive an app restart using JSON files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'eco-json-auth-'));
  const env = { APP_ORIGIN: 'http://localhost:3000', DATA_DIRECTORY: directory,
    LEGACY_DATABASE_PATH: join(directory, 'missing.sqlite'), GMAIL_USER: 'sender@gmail.com',
    GMAIL_APP_PASSWORD: 'test-app-password' };
  const sentMail = [];
  let resolveMail;
  const sendMail = async message => {
    sentMail.push(message);
    resolveMail?.(message);
  };
  const first = createApp({ env, sendMail });
  let firstClosed = false;
  try {
    first.server.listen(0, '127.0.0.1');
    await once(first.server, 'listening');
    const origin = 'http://127.0.0.1:' + first.server.address().port;
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'persisted@example.test', password: 'a-strong-password-123' }),
    });
    assert.equal(registered.status, 201);
    const cookie = registered.headers.getSetCookie().reverse()
      .find(value => value.startsWith('eco_session=') && !value.includes('Max-Age=0')).split(';')[0];
    await new Promise(resolve => first.server.close(resolve));
    first.db.close();
    firstClosed = true;

    const second = createApp({ env, sendMail });
    try {
      second.server.listen(0, '127.0.0.1');
      await once(second.server, 'listening');
      const restarted = await fetch('http://127.0.0.1:' + second.server.address().port + '/api/session', {
        headers: { Cookie: cookie },
      });
      assert.equal(restarted.status, 200);
      const session = await restarted.json();
      assert.equal(session.user.registered, false);
      assert.equal(session.user.id, 1);
      assert.equal(session.providers.password, true);

      const requestReset = email => fetch('http://127.0.0.1:' + second.server.address().port + '/api/auth/reset/request', {
        method: 'POST',
        headers: { Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const unknown = await requestReset('unknown@example.test');
      assert.equal(unknown.status, 200);
      assert.deepEqual(await unknown.json(), { ok: true });
      assert.equal(sentMail.length, 0);

      const codeSent = new Promise(resolve => { resolveMail = resolve; });
      const requested = await requestReset('persisted@example.test');
      assert.equal(requested.status, 200);
      assert.deepEqual(await requested.json(), { ok: true });
      const mail = await codeSent;
      assert.match(mail.code, /^\d{8}$/);

      const confirmReset = code => fetch('http://127.0.0.1:' + second.server.address().port + '/api/auth/reset/confirm', {
        method: 'POST',
        headers: { Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'persisted@example.test', code, new_password: 'a-new-strong-password-456' }),
      });
      const wrongCode = await confirmReset(mail.code === '99999999' ? '10000000' : '99999999');
      assert.equal(wrongCode.status, 400);
      const changed = await confirmReset(mail.code);
      assert.equal(changed.status, 200);
      assert.equal((await confirmReset(mail.code)).status, 400);
      const oldSession = await fetch('http://127.0.0.1:' + second.server.address().port + '/api/session', {
        headers: { Cookie: cookie },
      }).then(response => response.json());
      assert.equal(oldSession.user, null);
      const oldPassword = await fetch('http://127.0.0.1:' + second.server.address().port + '/api/auth/login', {
        method: 'POST',
        headers: { Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'persisted@example.test', password: 'a-strong-password-123' }),
      });
      assert.equal(oldPassword.status, 401);
      const newPassword = await fetch('http://127.0.0.1:' + second.server.address().port + '/api/auth/login', {
        method: 'POST',
        headers: { Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'persisted@example.test', password: 'a-new-strong-password-456' }),
      });
      assert.equal(newPassword.status, 200);
    } finally {
      await new Promise(resolve => second.server.close(resolve));
      second.db.close();
    }
  } finally {
    if (!firstClosed) {
      await new Promise(resolve => first.server.close(resolve));
      first.db.close();
    }
    rmSync(directory, { recursive: true, force: true });
  }
});
