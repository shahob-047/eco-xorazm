import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../src/auth.mjs';
import { openDatabase } from '../src/db.mjs';

test('OWNER_PASSWORD provisions an owner account and authenticates it', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const password = 'owner-test-password-2026';
  const auth = createAuth(db, { OWNER_PASSWORD: password }, 'http://localhost:3000');
  const headers = [];
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
  const res = { appendHeader: (name, value) => headers.push([name, value]) };

  await auth.passwordLogin(req, res, { email: 'SHAHOB0044@GMAIL.COM', password });

  const owner = db.one('SELECT id,is_owner,membership_state FROM users WHERE lower(email)=?',
    'shahob0044@gmail.com');
  assert.equal(owner.is_owner, 1);
  assert.equal(owner.membership_state, 'Approved');
  const credential = db.one('SELECT salt,password_hash FROM password_credentials WHERE user_id=?', owner.id);
  assert.ok(credential.salt);
  assert.notEqual(credential.password_hash, password);
  const sessionCookie = headers.filter(([name]) => name === 'Set-Cookie').at(-1)[1].split(';')[0];
  assert.equal(auth.session({ headers: { cookie: sessionCookie } }).is_owner, 1);
  await assert.rejects(auth.passwordLogin(req, res, { email: 'shahob0044@gmail.com', password: 'wrong-password-2026' }),
    /Email or password is incorrect/);
});

test('OWNER_PASSWORD rejects weak configured values', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  assert.throws(() => createAuth(db, { OWNER_PASSWORD: 'short' }, 'http://localhost:3000'),
    /OWNER_PASSWORD must be between 12 and 128 characters/);
});
