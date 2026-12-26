// Firebase Auth and Realtime Database over REST, with no npm packages.
const crypto = require('crypto');
const fs = require('fs');

const PROJECT_ID = 'olc-ai-desktop';
// Public web config value, the same one the website ships.
const API_KEY = 'AIzaSyD6wtXr12RsJlRE805lksqTqJnaYcqUK6U';
const DB_HOST = 'https://olc-ai-desktop-default-rtdb.europe-west1.firebasedatabase.app';
const DB_EMULATOR = process.env.FIREBASE_DATABASE_EMULATOR_HOST || '';
// Emulator tokens are unsigned, so they count only together with the emulated database.
const AUTH_EMULATOR = DB_EMULATOR ? (process.env.FIREBASE_AUTH_EMULATOR_HOST || '') : '';

const IDENTITY_URL = AUTH_EMULATOR
  ? `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1`
  : 'https://identitytoolkit.googleapis.com/v1';
const TOKEN_URL = AUTH_EMULATOR
  ? `http://${AUTH_EMULATOR}/securetoken.googleapis.com/v1/token`
  : 'https://securetoken.googleapis.com/v1/token';
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const b64 = (v) => Buffer.from(v).toString('base64url');
const parsePart = (p) => JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));

let account = null;
let access = null;

function loadServiceAccount(file) {
  account = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  return Boolean(account);
}

function signJwt(claims) {
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64(JSON.stringify(claims));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), account.private_key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

// OAuth token for the server's own database access.
async function getAccessToken() {
  if (access && access.expires > Date.now() + 60000) return access.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/identitytoolkit',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(8000)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Service account was refused: ${j.error || r.status}`);
  access = { token: j.access_token, expires: Date.now() + j.expires_in * 1000 };
  return access.token;
}

function createCustomToken(uid) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: account?.client_email || 'emulator@example.com',
    sub: account?.client_email || 'emulator@example.com',
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now,
    exp: now + 300,
    uid
  };
  if (account) return signJwt(claims);
  if (!AUTH_EMULATOR) throw new Error('The server has no service account.');
  return `${b64(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}.`;
}

let certs = null;
async function getCerts() {
  if (certs && certs.expires > Date.now()) return certs.keys;
  const r = await fetch(CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Could not load the sign-in certificates.');
  const maxAge = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') || '')?.[1] || 3600);
  certs = { keys: await r.json(), expires: Date.now() + maxAge * 1000 };
  return certs.keys;
}

// Returns { uid, email, admin, idToken } or null. Unverified emails do not count.
async function verifyIdToken(token) {
  try {
    const [h, p, s] = String(token || '').split('.');
    if (!h || !p) return null;
    const head = parsePart(h);
    const claims = parsePart(p);
    if (!AUTH_EMULATOR) {
      if (head.alg !== 'RS256' || !s) return null;
      const keys = await getCerts();
      if (!Object.hasOwn(keys, head.kid)) return null;
      if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), keys[head.kid], Buffer.from(s, 'base64url'))) return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (claims.aud !== PROJECT_ID || claims.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return null;
    if (!(claims.exp > now) || !(claims.iat <= now + 300) || !claims.sub) return null;
    if (!claims.email || claims.email_verified !== true) return null;
    return { uid: claims.sub, email: claims.email.toLowerCase(), admin: claims.admin === true, idToken: token };
  } catch (_) {
    return null;
  }
}

// auth: { server: true } for the server's own access, or { idToken } for a user.
async function dbRequest(subPath, method = 'GET', body = null, auth = {}) {
  const url = new URL(`${DB_EMULATOR ? `http://${DB_EMULATOR}` : DB_HOST}/olc_ai${subPath}.json`);
  if (DB_EMULATOR) url.searchParams.set('ns', `${PROJECT_ID}-default-rtdb`);
  const headers = { 'Content-Type': 'application/json' };
  if (auth.server) headers.Authorization = `Bearer ${DB_EMULATOR ? 'owner' : await getAccessToken()}`;
  else if (auth.idToken) url.searchParams.set('auth', auth.idToken);
  const r = await fetch(url, {
    method,
    headers,
    body: body === null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(6500)
  });
  if (!r.ok) throw new Error(`Database error (${r.status})`);
  return r.json();
}

const AUTH_ERRORS = {
  EMAIL_EXISTS: 'Account already exists. Sign in or reset your password.',
  INVALID_LOGIN_CREDENTIALS: 'Wrong email or password. If you have not signed in since the update, use Forgot password to set a new one.',
  EMAIL_NOT_FOUND: 'Wrong email or password.',
  INVALID_PASSWORD: 'Wrong email or password.',
  INVALID_EMAIL: 'Enter a valid email address.',
  USER_DISABLED: 'This account is disabled.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts. Wait a few minutes and try again.',
  PASSWORD_LOGIN_DISABLED: 'Email sign-in is not turned on yet.',
  OPERATION_NOT_ALLOWED: 'Email sign-in is not turned on yet.'
};

async function identity(action, body) {
  const r = await fetch(`${IDENTITY_URL}/accounts:${action}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = String(j.error?.message || '').split(' ')[0];
    if (code === 'WEAK_PASSWORD') throw new Error('Password must be at least 6 characters.');
    throw new Error(AUTH_ERRORS[code] || 'Sign-in failed. Try again.');
  }
  return j;
}

// The signed-in user of the desktop app. The refresh token is kept by desktop/main.js.
const session = {
  store: { load: () => null, save: () => {} },
  current: null,
  loaded: false,
  refreshing: null,

  async accept(j) {
    const who = await verifyIdToken(j.idToken);
    if (!who) {
      await identity('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: j.idToken });
      throw new Error('Confirm your email first. We sent you a link; open it, then sign in.');
    }
    this.current = { ...who, refreshToken: j.refreshToken, expires: Date.now() + Number(j.expiresIn || 3600) * 1000 };
    this.loaded = true;
    this.store.save(j.refreshToken);
    return this.current;
  },
  async signIn(email, password) {
    return this.accept(await identity('signInWithPassword', { email, password, returnSecureToken: true }));
  },
  async signUp(email, password) {
    return this.accept(await identity('signUp', { email, password, returnSecureToken: true }));
  },
  async signInWithCustomToken(token) {
    return this.accept(await identity('signInWithCustomToken', { token, returnSecureToken: true }));
  },
  async changePassword(currentPassword, password) {
    const me = await this.get();
    if (!me) throw new Error('Sign in first.');
    const fresh = await identity('signInWithPassword', { email: me.email, password: currentPassword, returnSecureToken: true });
    return this.accept(await identity('update', { idToken: fresh.idToken, password, returnSecureToken: true }));
  },
  signOut() {
    this.current = null;
    this.loaded = true;
    this.store.save(null);
  },
  async get() {
    if (this.current && this.current.expires > Date.now() + 120000) return this.current;
    if (this.refreshing) return this.refreshing;
    const refreshToken = this.current?.refreshToken || (this.loaded ? null : this.store.load());
    this.loaded = true;
    if (!refreshToken) return null;
    this.refreshing = this.refresh(refreshToken).finally(() => { this.refreshing = null; });
    return this.refreshing;
  },
  async refresh(refreshToken) {
    let r;
    try {
      r = await fetch(`${TOKEN_URL}?key=${API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
        signal: AbortSignal.timeout(10000)
      });
    } catch (_) {
      this.loaded = false; // Offline: keep the saved sign-in and try again later.
      return null;
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 400) this.signOut();
      else this.loaded = false;
      return null;
    }
    return this.accept({ idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in }).catch(() => {
      this.loaded = false;
      return null;
    });
  }
};

module.exports = {
  loadServiceAccount,
  hasServiceAccount: () => Boolean(account),
  usingEmulator: Boolean(DB_EMULATOR && AUTH_EMULATOR),
  getAccessToken,
  createCustomToken,
  verifyIdToken,
  dbRequest,
  identity,
  session,
  PROJECT_ID,
  IDENTITY_URL
};
