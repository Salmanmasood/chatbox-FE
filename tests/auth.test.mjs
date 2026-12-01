import assert from 'node:assert/strict';
import test from 'node:test';

const base = 'http://127.0.0.1:8080';
test('guest, username login, session and logout through same-origin proxy', async () => {
  const guest = await fetch(base + '/api/moh/auth/me');
  assert.equal(guest.status, 200);
  const profile = await guest.json();
  assert.equal(profile.enabled, true);
  assert.equal(profile.authenticated, false);
  const post = (path, data, cookie) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(data)
  });
  assert.equal((await post('/api/moh/chat', { message: 'hi' })).status, 200);
  assert.equal((await post('/api/moh/auth/login', { username: 'salman', password: 'incorrect' })).status, 401);
  const login = await post('/api/moh/auth/login', { username: 'salman', password: process.env.DEMO_PASSWORD || 'abcd123' });
  assert.equal(login.status, 200);
  const account = await login.json();
  assert.equal(account.id, '223');
  assert.equal(account.username, 'salman');
  assert.equal(account.name, 'Salman Masood');
  const authCookie = login.headers.getSetCookie().find(c => c.startsWith('MohBot.DemoAuth='));
  assert.ok(authCookie);
  assert.match(authCookie, /HttpOnly/i);
  const cookie = authCookie.split(';')[0];
  const me = await fetch(base + '/api/moh/auth/me', { headers: { Cookie: cookie } });
  assert.equal((await me.json()).authenticated, true);
  const logout = await post('/api/moh/auth/logout', {}, cookie);
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.getSetCookie().some(c => c.startsWith('MohBot.DemoAuth=;')));
  assert.equal((await (await fetch(base + '/api/moh/auth/me')).json()).authenticated, false);
});
