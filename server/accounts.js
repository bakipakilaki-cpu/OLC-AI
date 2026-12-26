// Account setup, run by hand on the machine that holds the service account.
//   node server/accounts.js import [--apply]        create sign-in accounts for everyone in /users
//   node server/accounts.js admin <email> [--apply] mark one existing account as admin
// Without --apply it only says what it would do.
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const firebase = require('./firebase');

const FILE = process.env.OLC_SERVICE_ACCOUNT || path.join(process.env.OLC_DATA_DIR || path.join(os.homedir(), '.olc-desktop'), 'service-account.json');
const apply = process.argv.includes('--apply');
const [command, target] = process.argv.slice(2).filter((a) => !a.startsWith('--'));

async function auth(action, body) {
  const token = firebase.usingEmulator ? 'owner' : await firebase.getAccessToken();
  const r = await fetch(`${firebase.IDENTITY_URL}/projects/${firebase.PROJECT_ID}/accounts:${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || `Request failed (${r.status})`);
  return j;
}
const find = async (email) => (await auth('lookup', { email: [email] })).users?.[0] || null;

async function importUsers() {
  const users = Object.values((await firebase.dbRequest('/users', 'GET', null, { server: true })) || {});
  const emails = [...new Set(users.map((u) => String(u?.email || '').trim().toLowerCase()).filter((e) => e.includes('@')))];
  const missing = [];
  for (const email of emails) if (!(await find(email))) missing.push(email);
  console.log(`${emails.length} users, ${missing.length} without a sign-in account.`);
  if (!apply || !missing.length) return;
  // Not verified: opening the password reset link proves the address.
  const res = await auth('batchCreate', {
    users: missing.map((email) => ({ localId: crypto.randomBytes(14).toString('hex'), email, emailVerified: false }))
  });
  console.log(`Created ${missing.length - (res.error?.length || 0)}, failed ${res.error?.length || 0}.`);
}

async function makeAdmin(email) {
  const user = await find(String(email || '').toLowerCase());
  if (!user) throw new Error('No sign-in account with that email.');
  if (!user.emailVerified) throw new Error('That email is not confirmed yet. Set a password through the emailed link first.');
  if (apply) await auth('update', { localId: user.localId, customAttributes: JSON.stringify({ admin: true }) });
  console.log(apply ? 'Marked as admin. Sign out and in again to use it.' : 'Found. Add --apply to mark it as admin.');
}

(async () => {
  if (!firebase.usingEmulator && !firebase.loadServiceAccount(FILE)) throw new Error(`No service account at ${FILE}`);
  if (command === 'import') await importUsers();
  else if (command === 'admin') await makeAdmin(target);
  else console.log('Usage: node server/accounts.js import|admin <email> [--apply]');
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
