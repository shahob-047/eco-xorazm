import { test } from 'node:test';
import assert from 'node:assert/strict';
import { login } from '../public/views.mjs';

test('login shows Google sign-in mark when Google is configured', () => {
  const html = login({ user: null, providers: { google: true, telegram: false } });
  assert.match(html, /href="\/auth\/google\/start"/);
  assert.match(html, /class="google-mark" aria-hidden="true">G<\/span>/);
});

test('login explains when Google sign-in is not configured', () => {
  const html = login({ user: null, providers: { google: false, telegram: false } });
  assert.match(html, /Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server/);
  assert.doesNotMatch(html, /href="\/auth\/google\/start"/);
});
