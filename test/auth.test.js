// Needs the Firebase emulators. Run from the project folder: npm run test:auth
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const AUTH = 'http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1';
const DB = 'http://127.0.0.1:9123/olc_ai';
const NS = 'olc-ai-desktop-default-rtdb';
const PUBLIC = 'http://127.0.0.1:47911';
const DESKTOP = 'http://127.0.0.1:47912';
const LOCAL = 'a'.repeat(64);
let failed = 0;
let passed = 0;

const json = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = { Authorization: 'Bearer owner' };

async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; console.log(`FAIL ${name}: ${err.message}`); }
}
async function db(status, method, p, token, body, query = '') {
  const r = await fetch(`${DB}${p}.json?ns=${NS}${token && token !== 'owner' ? `&auth=${token}` : ''}${query}`, {
    method, headers: token === 'owner' ? admin : {}, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const out = await r.json();
  assert.equal(r.status, status, `${method} ${p} gave ${r.status}, wanted ${status}`);
  return out;
}
async function user(email, { verified = true, claims } = {}) {
  const u = await (await fetch(`${AUTH}/accounts:signUp?key=x`, json({ email, password: 'secret12', returnSecureToken: true }))).json();
  await fetch(`${AUTH}/projects/olc-ai-desktop/accounts:update`, json({ localId: u.localId, emailVerified: verified, customAttributes: JSON.stringify(claims || {}) }, admin));
  const t = await (await fetch(`${AUTH}/accounts:signInWithPassword?key=x`, json({ email, password: 'secret12', returnSecureToken: true }))).json();
  return { token: t.idToken, uid: u.localId };
}
async function call(base, p, body, headers) {
  const r = await fetch(base + p, json(body, headers));
  return { status: r.status, ...(await r.json()) };
}
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const local = { 'X-OLC-Local': LOCAL };

function start(port, extra) {
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      PORT: port,
      OLC_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'olc-test-')),
      FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9123',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9199',
      OLC_API_URL: PUBLIC,
      ...extra
    },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  return child;
}
async function up(base) {
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${base} did not start`);
}

(async () => {
  const servers = [start(47911, { OLC_LOCAL_TOKEN: '' }), start(47912, { OLC_LOCAL_TOKEN: LOCAL })];
  try {
    const [ana, bob, fake, boss] = await Promise.all([
      user('ana.test@example.com'),
      user('bob@example.com'),
      user('eve@example.com', { verified: false }),
      user('boss@example.com', { claims: { admin: true } }),
      up(PUBLIC),
      up(DESKTOP)
    ]);
    const A = 'ana,test@example,com';
    const B = 'bob@example,com';
    const E = 'eve@example,com';
    const record = (email, more) => ({ email, name: 'x', role: 'user', tier: 'free', unlimited: false, credits: 100, isLifetime: false, createdAt: 1, updatedAt: 1, ...more });
    await db(200, 'PUT', `/users/${B}`, 'owner', record('bob@example.com'));
    await db(200, 'PUT', '/codes/AAAAAAAAAAA', 'owner', { code: 'AAAAAAAAAAA', type: 'credits', creditsAmount: 50, status: 'unused' });

    await test('account import, password by email and admin mark', async () => {
      const run = (...a) => new Promise((done) => {
        let out = '';
        const c = spawn(process.execPath, ['server/accounts.js', ...a], {
          env: { ...process.env, FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9123', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9199' }
        });
        c.stdout.on('data', (d) => { out += d; });
        c.stderr.on('data', (d) => { out += d; });
        c.on('close', () => done(out));
      });
      await db(200, 'PUT', '/users/old@example,com', 'owner', record('old@example.com', { passwordHash: 'x', tier: 'pro' }));
      assert.match(await run('import'), /2 users, 1 without/);
      assert.match(await run('import', '--apply'), /Created 1, failed 0/);
      assert.match(await run('admin', 'old@example.com', '--apply'), /not confirmed/);
      await fetch(`${AUTH}/accounts:sendOobCode?key=x`, json({ requestType: 'PASSWORD_RESET', email: 'old@example.com' }));
      const { oobCodes } = await (await fetch('http://127.0.0.1:9199/emulator/v1/projects/olc-ai-desktop/oobCodes')).json();
      const { oobCode } = oobCodes.filter((o) => o.email === 'old@example.com').pop();
      await fetch(`${AUTH}/accounts:resetPassword?key=x`, json({ oobCode, newPassword: 'secret12' }));
      const signIn = async () => (await (await fetch(`${AUTH}/accounts:signInWithPassword?key=x`, json({ email: 'old@example.com', password: 'secret12', returnSecureToken: true }))).json()).idToken;
      assert.equal((await db(200, 'GET', '/users/old@example,com', await signIn())).tier, 'pro');
      await db(401, 'GET', '/users', await signIn());
      assert.match(await run('admin', 'old@example.com', '--apply'), /Marked/);
      await db(200, 'GET', '/users', await signIn());
    });

    // Rules
    for (const n of ['', '/users', '/codes', '/api_keys', '/chats', '/memory', '/usage', '/remote', '/sites', '/shared_chats', '/reports', `/users/${B}`, '/codes/AAAAAAAAAAA', '/google_links/x', '/desktop_login_codes/x']) {
      await test(`no login: read ${n}`, () => db(401, 'GET', n));
      await test(`no login: write ${n}`, () => db(401, 'PUT', `${n}/x`, null, { a: 1 }));
      await test(`other user: read ${n}`, () => db(401, 'GET', n, ana.token));
    }
    await test('unverified email reaches nothing', () => db(401, 'PUT', `/chats/${E}/c`, fake.token, { id: 'c' }));
    for (const n of ['chats', 'memory', 'remote']) {
      await test(`own ${n}`, async () => {
        await db(200, 'PUT', `/${n}/${A}/c`, ana.token, { id: 'c' });
        await db(200, 'GET', `/${n}/${A}`, ana.token);
        await db(401, 'GET', `/${n}/${A}`, bob.token);
        await db(401, 'PUT', `/${n}/${A}/c`, bob.token, { id: 'x' });
        await db(200, 'DELETE', `/${n}/${A}`, ana.token);
      });
    }
    await test('new user cannot pick a paid plan', async () => {
      await db(401, 'PUT', `/users/${A}`, ana.token, record('ana.test@example.com', { tier: 'infinity' }));
      await db(401, 'PUT', `/users/${A}`, ana.token, record('ana.test@example.com', { role: 'admin' }));
      await db(401, 'PUT', `/users/${A}`, ana.token, record('ana.test@example.com', { credits: 999 }));
      await db(200, 'PUT', `/users/${A}`, ana.token, record('ana.test@example.com'));
      await db(401, 'PATCH', `/users/${A}`, ana.token, { credits: 999 });
    });
    await test('usage only goes up by one', async () => {
      await db(200, 'PUT', `/usage/${A}/d`, ana.token, { messages: 1 });
      await db(401, 'PUT', `/usage/${A}/d`, ana.token, { messages: 1 });
      await db(200, 'PUT', `/usage/${A}/d`, ana.token, { messages: 2 });
    });
    await test('shared chats are public, read-only', async () => {
      await db(401, 'PUT', '/shared_chats/s', ana.token, { id: 's', owner: bob.uid });
      await db(200, 'PUT', '/shared_chats/s', ana.token, { id: 's', owner: ana.uid });
      await db(200, 'GET', '/shared_chats/s');
      await db(401, 'PUT', '/shared_chats/s', ana.token, { id: 's', owner: ana.uid, title: 'x' });
      await db(401, 'DELETE', '/shared_chats/s', bob.token);
      await db(200, 'GET', '/shared_chats', ana.token, undefined, `&orderBy="owner"&equalTo="${ana.uid}"`);
      await db(200, 'DELETE', '/shared_chats/s', ana.token);
    });
    await test('sites belong to their owner', async () => {
      await db(200, 'PUT', '/sites/my-site', ana.token, { slug: 'my-site', html: 'x', owner: ana.uid });
      await db(200, 'GET', '/sites/my-site');
      await db(401, 'PUT', '/sites/my-site', bob.token, { slug: 'my-site', html: 'y', owner: bob.uid });
    });
    await test('config and reports', async () => {
      await db(200, 'GET', '/config/cloudProxyUrl');
      await db(401, 'PUT', '/config/cloudProxyUrl', ana.token, 'x');
      await db(200, 'PUT', '/config/cloudProxyUrl', boss.token, 'https://example.com');
      await db(200, 'PUT', '/reports/r', ana.token, { id: 'r' });
      await db(401, 'GET', '/reports/r', ana.token);
    });
    await test('admin reads lists', async () => {
      const users = await db(200, 'GET', '/users', boss.token);
      assert.ok(users[B]);
      await db(200, 'GET', '/codes', boss.token);
    });

    // Server
    await test('server refuses missing, broken and unverified tokens', async () => {
      for (const p of ['/api/chat', '/api/relay', '/api/keys/list', '/api/codes/redeem', '/api/admin/overview', '/api/auth/desktop-code']) {
        assert.equal((await call(PUBLIC, p, { email: 'bob@example.com' })).status, 401, p);
        assert.equal((await call(PUBLIC, p, {}, bearer('a.b.c'))).status, 401, p);
        assert.equal((await call(PUBLIC, p, {}, bearer(fake.token))).status, 401, p);
      }
    });
    await test('admin routes need the admin claim', async () => {
      for (const p of ['/api/admin/overview', '/api/admin/credits', '/api/codes/generate', '/api/codes/delete']) {
        assert.equal((await call(PUBLIC, p, { targetEmail: 'ana.test@example.com' }, bearer(ana.token))).status, 403, p);
      }
      assert.equal((await call(PUBLIC, '/api/admin/overview', {}, bearer(boss.token))).status, 200);
    });
    await test('desktop-only routes stay closed online', async () => {
      for (const p of ['/api/os/action', '/api/fs/list', '/api/chats/list', '/api/auth/login', '/api/auth/session']) {
        assert.equal((await call(PUBLIC, p, {}, bearer(boss.token))).status, 403, p);
      }
    });
    await test('keys: identity comes from the token, not the body', async () => {
      const made = await call(PUBLIC, '/api/keys/create', { email: 'bob@example.com', name: 'k' }, bearer(ana.token));
      assert.equal(made.apiKey.ownerEmail, 'ana.test@example.com');
      const mine = await db(200, 'GET', '/api_keys', ana.token, undefined, '&orderBy="ownerEmail"&equalTo="ana.test@example.com"');
      assert.ok(mine[made.apiKey.id]);
      await db(401, 'GET', '/api_keys', ana.token, undefined, '&orderBy="ownerEmail"&equalTo="bob@example.com"');
      await db(401, 'DELETE', `/api_keys/${made.apiKey.id}`, bob.token);
      assert.equal((await call(PUBLIC, '/api/keys/delete', { keyId: made.apiKey.id }, bearer(bob.token))).status, 403);
      await db(200, 'DELETE', `/api_keys/${made.apiKey.id}`, ana.token);
      assert.equal((await call(PUBLIC, '/v1/chat/completions', { prompt: 'x' }, bearer(made.apiKey.key))).status, 401);
    });
    await test('a code is redeemed once', async () => {
      const all = await Promise.all([1, 2, 3, 4].map(() => call(PUBLIC, '/api/codes/redeem', { code: 'AAAAAAAAAAA' }, bearer(ana.token))));
      assert.equal(all.filter((r) => r.ok).length, 1);
      assert.equal((await db(200, 'GET', `/users/${A}`, ana.token)).credits, 150);
    });

    // Desktop app
    await test('desktop signs in with a code from the web', async () => {
      assert.equal((await call(DESKTOP, '/api/auth/session', {}, local)).ok, false);
      assert.equal((await call(DESKTOP, '/api/auth/session', {})).status, 403);
      const { code } = await call(PUBLIC, '/api/auth/desktop-code', {}, bearer(ana.token));
      assert.match(code, /^\d{12}$/);
      const inn = await call(DESKTOP, '/api/auth/redeem-login-code', { code }, local);
      assert.equal(inn.user?.email, 'ana.test@example.com', inn.error);
      assert.equal(inn.isAdmin, false);
      assert.equal((await call(DESKTOP, '/api/auth/redeem-login-code', { code }, local)).ok, false, 'code worked twice');
    });
    await test('desktop chats, usage, keys and credits', async () => {
      assert.ok((await call(DESKTOP, '/api/chats/save', { email: 'bob@example.com', chat: { id: 'd1', title: 't', messages: [] } }, local)).ok);
      assert.ok((await db(200, 'GET', `/chats/${A}/d1`, ana.token)).id);
      assert.equal(await db(200, 'GET', `/chats/${B}`, bob.token), null);
      assert.equal((await call(DESKTOP, '/api/chats/list', {}, local)).chats.length, 1);
      assert.ok((await call(DESKTOP, '/api/keys/create', { name: 'd' }, local)).apiKey);
      assert.equal((await call(DESKTOP, '/api/usage', {}, local)).usage.credits, 150);
      assert.equal((await call(DESKTOP, '/api/credits/use', {}, local)).credits, 149);
      assert.equal((await call(DESKTOP, '/api/admin/overview', {}, local)).status, 403);
    });
    await test('saved sign-in answers several calls at once after a restart', async () => {
      process.env.FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9123';
      process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9199';
      const { session } = require('../server/firebase');
      let saved = null;
      session.store = { load: () => saved, save: (t) => { saved = t; } };
      await session.signIn('ana.test@example.com', 'secret12');
      Object.assign(session, { current: null, loaded: false });
      const all = await Promise.all([session.get(), session.get(), session.get()]);
      assert.ok(all.every((u) => u?.email === 'ana.test@example.com'));
    });
    await test('desktop password sign-in, change and sign-out', async () => {
      assert.equal((await call(DESKTOP, '/api/auth/login', { email: 'bob@example.com', password: 'wrong-one' }, local)).status, 401);
      const un = await call(DESKTOP, '/api/auth/login', { email: 'eve@example.com', password: 'secret12' }, local);
      assert.match(un.error, /Confirm your email/);
      assert.equal((await call(DESKTOP, '/api/auth/login', { email: 'boss@example.com', password: 'secret12' }, local)).isAdmin, true);
      assert.equal((await call(DESKTOP, '/api/admin/overview', {}, local)).ok, true);
      assert.equal((await call(DESKTOP, '/api/auth/change-password', { currentPassword: 'nope', newPassword: 'secret34' }, local)).ok, false);
      assert.equal((await call(DESKTOP, '/api/auth/change-password', { currentPassword: 'secret12', newPassword: 'secret34' }, local)).ok, true);
      await call(DESKTOP, '/api/auth/logout', {}, local);
      assert.equal((await call(DESKTOP, '/api/chats/list', {}, local)).status, 401);
    });
  } catch (err) {
    failed++;
    console.log('FAIL setup:', err);
  } finally {
    servers.forEach((s) => s.kill());
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
