// Sign-in (Firebase Auth), database calls with the user's token, and signing for Remote access.
(() => {
  const SDK = 'https://www.gstatic.com/firebasejs/13.4.0';
  const CONFIG = {
    projectId: 'olc-ai-desktop',
    appId: '1:368541444239:web:297d9ba5960b4c5718e8fa',
    databaseURL: 'https://olc-ai-desktop-default-rtdb.europe-west1.firebasedatabase.app',
    storageBucket: 'olc-ai-desktop.firebasestorage.app',
    apiKey: 'AIzaSyD6wtXr12RsJlRE805lksqTqJnaYcqUK6U',
    authDomain: 'olc-ai-desktop.firebaseapp.com',
    messagingSenderId: '368541444239'
  };
  // Local testing only: localStorage.olc_emulator = '1' on this computer.
  const EMULATOR = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && localStorage.getItem('olc_emulator') === '1';
  const PUBLIC_READ = /^\/(sites\/|shared_chats\/|config\/|health$)/;

  let kitPromise = null;
  function kit() {
    kitPromise = kitPromise || (async () => {
      const [{ initializeApp, getApps }, mod] = await Promise.all([import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`)]);
      const auth = mod.getAuth(getApps()[0] || initializeApp(CONFIG));
      if (EMULATOR) mod.connectAuthEmulator(auth, 'http://127.0.0.1:9199', { disableWarnings: true });
      await auth.authStateReady();
      return { auth, mod };
    })().catch((err) => {
      kitPromise = null;
      throw err;
    });
    return kitPromise;
  }

  async function token() {
    const { auth } = await kit();
    if (!auth.currentUser) throw new Error('Sign in again to continue.');
    return auth.currentUser.getIdToken();
  }

  async function db(subPath, method = 'GET', body = null, query = null) {
    const url = new URL(`${EMULATOR ? 'http://127.0.0.1:9123' : CONFIG.databaseURL}/olc_ai${subPath}.json`);
    if (EMULATOR) url.searchParams.set('ns', 'olc-ai-desktop-default-rtdb');
    if (query) {
      url.searchParams.set('orderBy', JSON.stringify(query.by));
      url.searchParams.set('equalTo', JSON.stringify(query.equals));
    }
    if (method !== 'GET' || !PUBLIC_READ.test(subPath)) url.searchParams.set('auth', await token());
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (body !== null) opts.body = JSON.stringify(body);
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(`Database error (${r.status})`);
    return r.json();
  }

  async function me() {
    const { auth, mod } = await kit();
    const u = auth.currentUser;
    if (!u) return null;
    const { claims } = await mod.getIdTokenResult(u);
    return {
      uid: u.uid,
      email: String(u.email || '').toLowerCase(),
      name: u.displayName || '',
      verified: claims.email_verified === true,
      admin: claims.admin === true,
      google: u.providerData.find((p) => p.providerId === 'google.com')?.email || null,
      hasPassword: u.providerData.some((p) => p.providerId === 'password')
    };
  }

  // Tells the page when the signed-in account changes, for example in another tab.
  const onChange = async (cb) => {
    const { auth, mod } = await kit();
    mod.onAuthStateChanged(auth, (u) => cb(u ? u.uid : null));
  };

  const refresh = async () => (await kit()).auth.currentUser?.getIdToken(true);

  async function signIn(email, password, remember) {
    const { auth, mod } = await kit();
    await mod.setPersistence(auth, remember ? mod.browserLocalPersistence : mod.browserSessionPersistence);
    await mod.signInWithEmailAndPassword(auth, email, password);
  }

  async function signUp(email, password, name) {
    const { auth, mod } = await kit();
    const { user } = await mod.createUserWithEmailAndPassword(auth, email, password);
    if (name) await mod.updateProfile(user, { displayName: name });
  }

  // Returns false when the page is about to leave for Google.
  async function google(link = false) {
    const { auth, mod } = await kit();
    const provider = new mod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await (link ? mod.linkWithPopup(auth.currentUser, provider) : mod.signInWithPopup(auth, provider));
      return true;
    } catch (err) {
      if (err?.code !== 'auth/popup-blocked' && err?.code !== 'auth/cancelled-popup-request') throw err;
      await (link ? mod.linkWithRedirect(auth.currentUser, provider) : mod.signInWithRedirect(auth, provider));
      return false;
    }
  }

  async function redirectResult() {
    const { auth, mod } = await kit();
    return Boolean(await mod.getRedirectResult(auth));
  }

  async function unlinkGoogle() {
    const { auth, mod } = await kit();
    await mod.unlink(auth.currentUser, 'google.com');
  }

  // Asks for the password again, or for Google when the account has no password.
  async function confirmUser(password) {
    const { auth, mod } = await kit();
    const u = auth.currentUser;
    if ((await me()).hasPassword) await mod.reauthenticateWithCredential(u, mod.EmailAuthProvider.credential(u.email, password));
    else await mod.reauthenticateWithPopup(u, new mod.GoogleAuthProvider());
  }

  async function changePassword(current, next) {
    const { auth, mod } = await kit();
    await confirmUser(current);
    await mod.updatePassword(auth.currentUser, next);
  }

  const sendVerification = async () => {
    const { auth, mod } = await kit();
    await mod.sendEmailVerification(auth.currentUser);
  };
  const resetPassword = async (email) => {
    const { auth, mod } = await kit();
    await mod.sendPasswordResetEmail(auth, email);
  };
  const signOut = async () => {
    const { auth, mod } = await kit();
    await mod.signOut(auth);
  };
  const deleteUser = async () => {
    const { auth, mod } = await kit();
    await mod.deleteUser(auth.currentUser);
  };

  function errorText(err) {
    const texts = {
      'auth/invalid-credential': 'Wrong email or password. If you have not signed in since the update, use Forgot password to set a new one.',
      'auth/wrong-password': 'Wrong password.',
      'auth/user-not-found': 'Wrong email or password.',
      'auth/email-already-in-use': 'Account already exists. Sign in or reset your password.',
      'auth/weak-password': 'Password must be at least 6 characters.',
      'auth/invalid-email': 'Enter a valid email address.',
      'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
      'auth/network-request-failed': 'No connection. Check your internet and try again.',
      'auth/operation-not-allowed': 'This way of signing in is not turned on yet.',
      'auth/unauthorized-domain': 'Sign-in is not allowed from this address.',
      'auth/popup-closed-by-user': 'The Google window was closed.',
      'auth/credential-already-in-use': 'That Google account already belongs to another OLC account.',
      'auth/email-already-exists': 'That Google account already belongs to another OLC account.',
      'auth/provider-already-linked': 'A Google account is already linked.'
    };
    return texts[err?.code] || (err?.code ? 'Sign-in failed. Try again.' : err?.message) || 'Sign-in failed. Try again.';
  }

  // Calls the OLC server as the signed-in user.
  async function server(baseUrl, path, body) {
    const auth = await token();
    const r = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
      body: JSON.stringify(body || {})
    }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!j) throw new Error('The OLC server is offline. Try again later.');
    if (!j.ok) throw new Error(j.error || 'Request failed.');
    return j;
  }

  // This browser's own key for Remote access. The private part cannot be read, not even by this page.
  function keyStore(mode, run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('olc-remote', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('keys');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const req = run(open.result.transaction('keys', mode).objectStore('keys'));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      };
    });
  }

  let remoteKeyPromise = null;
  function remoteKey() {
    remoteKeyPromise = remoteKeyPromise || (async () => {
      const { uid } = await me();
      let rec = await keyStore('readonly', (s) => s.get(uid));
      if (!rec) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
        const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
        rec = { clientId: `web_${crypto.randomUUID()}`, privateKey: pair.privateKey, key: { x, y } };
        await keyStore('readwrite', (s) => s.put(rec, uid));
      }
      return rec;
    })().catch((err) => {
      remoteKeyPromise = null;
      throw err;
    });
    return remoteKeyPromise;
  }

  // Must match pairingCode in desktop/app.js.
  async function pairingCode(deviceId) {
    const { clientId, key } = await remoteKey();
    const text = [deviceId, clientId, key.x, key.y].join('|');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
    const code = Array.from(hash.slice(0, 8)).map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  }

  async function signJob(job) {
    const { clientId, privateKey } = await remoteKey();
    const payload = JSON.stringify(job);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(payload)));
    return { clientId, payload, sig: btoa(String.fromCharCode(...sig)) };
  }

  window.olcAuth = {
    CONFIG, kit, db, me, onChange, refresh, token, server, signIn, signUp, google, redirectResult, unlinkGoogle,
    confirmUser, changePassword, sendVerification, resetPassword, signOut, deleteUser, errorText,
    remoteKey, pairingCode, signJob, forgetRemoteKey: () => { remoteKeyPromise = null; }
  };
})();
