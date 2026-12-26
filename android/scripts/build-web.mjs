// Copies web/ into android/www and adds the Android layer. Run through `npm run sync`.
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const android = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.resolve(android, '../web');
const www = path.join(android, 'www');
const skip = /(^|\/)(sw\.js|robots\.txt|sitemap\.xml|manifest\.webmanifest|olc-api-rules\.txt|google[0-9a-f]+\.html|privacy\.html|delete-account\.html|\.DS_Store)$/;

rmSync(www, { recursive: true, force: true });
cpSync(web, www, { recursive: true, filter: (src) => !skip.test(src) });
cpSync(path.join(android, 'native'), www, { recursive: true });

function patch(file, edits) {
  const target = path.join(www, file);
  let text = readFileSync(target, 'utf8');
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`${file}: expected text not found, update build-web.mjs: ${from}`);
    text = text.replaceAll(from, to);
  }
  writeFileSync(target, text);
}

// Test builds use the Firebase emulators on this computer, never real accounts.
const test = process.argv.includes('--emulators')
  ? "<script>localStorage.setItem('olc_emulator', '1'); localStorage.setItem('olc_bridge_url', 'http://127.0.0.1:1');</script>\n  "
  : '';

patch('index.html', [
  ['initial-scale=1.0"', 'initial-scale=1.0, viewport-fit=cover"'],
  ['  <link rel="manifest" href="/manifest.webmanifest" />\n', ''],
  ['<link rel="stylesheet" href="/design.css" />', '<link rel="stylesheet" href="/design.css" />\n  <link rel="stylesheet" href="/android.css" />'],
  ['<script src="/voice.js"></script>', `${test}<script src="/voice.js"></script>`],
  ['<script src="/app.js"></script>', '<script src="/android.js"></script>\n  <script src="/app.js"></script>']
]);
patch('app.js', [
  // Google Play does not allow pointing people to payments outside the app.
  [' Upgrade via bytestore.web.app.', ' It resets tomorrow.'],
  // The app ships its own files, so a service worker would only serve old ones.
  ["'serviceWorker' in navigator && location.protocol.startsWith('http')", 'false']
]);
// The Firebase SDK ships inside the app: a WebView never retries a module that failed to load once.
const cdn = 'https://www.gstatic.com/firebasejs/13.4.0';
mkdirSync(path.join(www, 'firebase'));
for (const name of ['firebase-app.js', 'firebase-auth.js', 'firebase-ai.js']) {
  cpSync(path.join(android, 'node_modules/firebase', name), path.join(www, 'firebase', name));
  if (name !== 'firebase-app.js') patch(`firebase/${name}`, [[`${cdn}/firebase-app.js`, '/firebase/firebase-app.js']]);
}
patch('auth.js', [[cdn, '/firebase']]);
patch('app.js', [[cdn, '/firebase']]);

console.log(`Built ${path.relative(process.cwd(), www)}${test ? ' for the Firebase emulators' : ''}`);
