const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const gmailHelper = require('./gmail-helper');
const fileGenerator = require('./file-generator');

const osControlPath = fs.existsSync(path.join(__dirname, '../desktop/os-control.js'))
  ? path.join(__dirname, '../desktop/os-control.js')
  : path.join(process.resourcesPath || '', 'app.asar', 'os-control.js');
const osControl = require(osControlPath);

const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = fs.existsSync(path.join(ROOT_DIR, 'web'))
  ? path.join(ROOT_DIR, 'web')
  : path.join(process.resourcesPath || '', 'web');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DATA_DIR = process.env.OLC_DATA_DIR || path.join(os.homedir(), '.olc-desktop');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const RTDB_BASE = 'https://olc-ai-desktop-default-rtdb.europe-west1.firebasedatabase.app/olc_ai';

function loadEnv() {
  const candidates = [
    path.join(ROOT_DIR, '.env'),
    path.join(process.resourcesPath || '', '.env'),
    path.join(os.homedir(), '.olc-desktop', '.env'),
    '/Users/brankopopovic/Documents/OLC AI/.env'
  ];
  for (const envPath of candidates) {
    if (!envPath || !fs.existsSync(envPath)) continue;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
  if (!process.env.GEMINI_API_KEY) {
    const keyCandidates = [
      '/Users/brankopopovic/Documents/Galaxy Store/private/geminiapi.txt',
      '/Users/brankopopovic/Documents/Galaxy Store/private/geminiapii.txt',
      '/Users/brankopopovic/Documents/Galaxy Store/geminiapii.txt'
    ];
    for (const fallbackKeyPath of keyCandidates) {
      if (fs.existsSync(fallbackKeyPath)) {
        process.env.GEMINI_API_KEY = fs.readFileSync(fallbackKeyPath, 'utf8').trim();
        break;
      }
    }
  }
}

loadEnv();

const PORT = Number(process.env.PORT || 47820);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_EMAIL = (process.env.OLC_ADMIN_EMAIL || 'bakipakilaki@gmail.com').toLowerCase();
const DEFAULT_ADMIN_PASS_HASH = sha256Hex('700707');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Set by desktop/main.js on every launch. Without it, no request can reach the
// screen, files, shell or Gmail, whatever address the server is exposed on.
const LOCAL_TOKEN = process.env.OLC_LOCAL_TOKEN || '';
const RELAY_URL = (process.env.OLC_API_URL || 'https://popovici-hp-notebook.tail4bd92c.ts.net').replace(/\/$/, '');
const PROVIDER_KEYS = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'SAMBANOVA_API_KEY', 'NVIDIA_API_KEY', 'CLOUDFLARE_API_TOKEN'];
const DESKTOP_ONLY = /^\/api\/(screen|fs|os|ollama|gmail|keys|chats|memory|usage)(\/|$)|^\/api\/auth\/(google-link|google-login)$|^\/api\/codes\/delete$/;

function isDesktopRequest(req) {
  const given = Buffer.from(String(req.headers['x-olc-local'] || ''));
  const want = Buffer.from(LOCAL_TOKEN);
  return want.length >= 32 && given.length === want.length && crypto.timingSafeEqual(given, want);
}

const hits = new Map();
function tooManyRequests(req, max = 40) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '?';
  const minute = Math.floor(Date.now() / 60000);
  if (hits.size > 5000) hits.clear();
  const h = hits.get(ip);
  if (!h || h.minute !== minute) { hits.set(ip, { minute, n: 1 }); return false; }
  h.n += 1;
  return h.n > max;
}

// The default password is in public source code, so only the desktop app on this
// computer accepts it. Online, admin stays locked until the password is changed.
function adminPassHash(record, desktop) {
  const hash = record?.passwordHash || DEFAULT_ADMIN_PASS_HASH;
  return !desktop && hash === DEFAULT_ADMIN_PASS_HASH ? null : hash;
}

const TIER_LIMITS = {
  free: { dailyMessages: 25, dailyCaptures: 5 },
  pro: { dailyMessages: 400, dailyCaptures: 150 },
  max: { dailyMessages: 2500, dailyCaptures: Infinity },
  infinity: { dailyMessages: Infinity, dailyCaptures: Infinity }
};

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function encodeEmailKey(email) {
  return String(email || '').trim().toLowerCase().replace(/\./g, ',').replace(/[#$\[\]/]/g, '_');
}

function isAdminUser(email, userObj) {
  const e = String(email || '').trim().toLowerCase();
  return e === ADMIN_EMAIL || userObj?.role === 'admin' || userObj?.tier === 'infinity';
}

async function rtdbRequest(subPath, method = 'GET', body = null) {
  try {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6500)
    };
    if (body !== null) opts.body = JSON.stringify(body);
    const resp = await fetch(`${RTDB_BASE}${subPath}.json`, opts);
    if (!resp.ok) return null;
    return await resp.json();
  } catch (_) {
    return null;
  }
}

function ensureLocalStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) {
    const initial = {
      users: {
        [ADMIN_EMAIL]: {
          email: ADMIN_EMAIL,
          name: 'Root Admin',
          role: 'admin',
          tier: 'infinity',
          unlimited: true,
          credits: null,
          passwordHash: DEFAULT_ADMIN_PASS_HASH,
          expiresAt: null,
          isLifetime: true,
          updatedAt: Date.now()
        }
      },
      codes: {},
      apiKeys: {},
      gmail: {},
      chats: {},
      memory: {},
      usage: {}
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2));
  }
  const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  parsed.users = parsed.users || {};
  parsed.codes = parsed.codes || {};
  parsed.apiKeys = parsed.apiKeys || {};
  parsed.gmail = parsed.gmail || {};
  parsed.chats = parsed.chats || {};
  parsed.memory = parsed.memory || {};
  parsed.usage = parsed.usage || {};
  return parsed;
}

function saveLocalStore(store) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function sanitizeUserForClient(user) {
  if (!user) return null;
  const copy = { ...user };
  delete copy.passwordHash;
  return copy;
}

async function getUserRecord(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const key = encodeEmailKey(normalized);
  const remote = await rtdbRequest(`/users/${key}`);
  const store = ensureLocalStore();

  if (remote && remote.email) {
    if (normalized === ADMIN_EMAIL) {
      remote.role = 'admin';
      remote.tier = 'infinity';
      remote.unlimited = true;
      remote.credits = null;
      remote.isLifetime = true;
      remote.expiresAt = null;
      if (!remote.passwordHash) remote.passwordHash = DEFAULT_ADMIN_PASS_HASH;
    } else if (typeof remote.credits !== 'number') {
      remote.credits = 100;
    }
    store.users[normalized] = remote;
    saveLocalStore(store);
    return remote;
  }
  if (normalized === ADMIN_EMAIL) {
    const adminRec = {
      email: ADMIN_EMAIL,
      name: 'Root Admin',
      role: 'admin',
      tier: 'infinity',
      unlimited: true,
      credits: null,
      passwordHash: DEFAULT_ADMIN_PASS_HASH,
      expiresAt: null,
      isLifetime: true,
      updatedAt: Date.now()
    };
    store.users[ADMIN_EMAIL] = adminRec;
    saveLocalStore(store);
    await rtdbRequest(`/users/${key}`, 'PUT', adminRec);
    return adminRec;
  }
  const localRec = store.users[normalized] || null;
  if (localRec && typeof localRec.credits !== 'number' && !isAdminUser(normalized, localRec)) {
    localRec.credits = 100;
  }
  return localRec;
}

async function saveUserRecord(user) {
  const normalized = String(user.email || '').trim().toLowerCase();
  const key = encodeEmailKey(normalized);
  if (normalized === ADMIN_EMAIL) {
    user.role = 'admin';
    user.tier = 'infinity';
    user.unlimited = true;
    user.credits = null;
    user.isLifetime = true;
    user.expiresAt = null;
    if (!user.passwordHash) user.passwordHash = DEFAULT_ADMIN_PASS_HASH;
  } else if (typeof user.credits !== 'number') {
    user.credits = 100;
  }
  const store = ensureLocalStore();
  store.users[normalized] = user;
  saveLocalStore(store);
  await rtdbRequest(`/users/${key}`, 'PUT', user);
  return user;
}

async function getUserUsageSummary(email) {
  const user = await getUserRecord(email);
  const unlimited = isAdminUser(email, user);
  let tier = user?.tier || 'free';
  if (user?.expiresAt && !user?.isLifetime && Date.now() > user.expiresAt) {
    tier = 'free';
  }
  const limits = TIER_LIMITS[tier] || TIER_LIMITS.free;
  const today = new Date().toISOString().slice(0, 10);
  const key = encodeEmailKey(email);
  const remoteUsage = (await rtdbRequest(`/usage/${key}/${today}`)) || { messages: 0, captures: 0 };
  const credits = unlimited ? null : Math.max(0, Number(user?.credits ?? 100));
  return {
    tier,
    unlimited,
    credits,
    dailyMessages: remoteUsage.messages || 0,
    limitMessages: unlimited ? null : limits.dailyMessages,
    dailyCaptures: remoteUsage.captures || 0,
    limitCaptures: unlimited || limits.dailyCaptures === Infinity ? null : limits.dailyCaptures
  };
}

async function deductCredits(email, amount = 1) {
  if (!email) return { allowed: true, unlimited: false, credits: 100 };
  const user = await getUserRecord(email);
  if (!user) return { allowed: true, unlimited: false, credits: 100 };
  if (isAdminUser(email, user)) {
    return { allowed: true, unlimited: true, credits: null };
  }
  const current = Math.max(0, Number(user.credits ?? 100));
  if (current < amount) {
    return { allowed: false, error: 'Out of credits (0 remaining). Redeem a credit code in Account Settings to continue.' };
  }
  user.credits = current - amount;
  user.updatedAt = Date.now();
  await saveUserRecord(user);
  return { allowed: true, unlimited: false, credits: user.credits };
}

async function checkAndTrackUsage(email, hasScreenshot) {
  if (!email) return { allowed: true, credits: 100 };
  const user = await getUserRecord(email);
  if (isAdminUser(email, user)) {
    return { allowed: true, unlimited: true, credits: null };
  }

  let tier = user?.tier || 'free';
  if (user?.expiresAt && !user?.isLifetime && Date.now() > user.expiresAt) {
    tier = 'free';
  }
  const currentCredits = Math.max(0, Number(user?.credits ?? 100));
  if (currentCredits <= 0) {
    return { allowed: false, error: 'Out of credits (0 remaining). Redeem a credit code or buy credits in Account Settings.' };
  }

  const today = new Date().toISOString().slice(0, 10);
  const key = encodeEmailKey(email);
  const remoteUsage = (await rtdbRequest(`/usage/${key}/${today}`)) || { messages: 0, captures: 0 };

  if (user) {
    user.credits = currentCredits - 1;
    user.updatedAt = Date.now();
    await saveUserRecord(user);
  }

  const nextUsage = {
    messages: (remoteUsage.messages || 0) + 1,
    captures: (remoteUsage.captures || 0) + (hasScreenshot ? 1 : 0),
    updatedAt: Date.now()
  };
  await rtdbRequest(`/usage/${key}/${today}`, 'PUT', nextUsage);
  return { allowed: true, usage: nextUsage, tier, credits: user ? user.credits : currentCredits - 1 };
}

async function getGmailCreds(email) {
  if (!email) return null;
  const norm = String(email).trim().toLowerCase();
  const store = ensureLocalStore();
  if (store.gmail?.[norm]) return store.gmail[norm];
  const remote = await rtdbRequest(`/gmail/${encodeEmailKey(norm)}`);
  if (remote && (remote.accessToken || remote.appPassword)) {
    store.gmail[norm] = remote;
    saveLocalStore(store);
    return remote;
  }
  return null;
}

async function getAllApiKeys() {
  const store = ensureLocalStore();
  const remote = (await rtdbRequest('/api_keys')) || {};
  return { ...(store.apiKeys || {}), ...remote };
}

async function getUserMemory(email) {
  if (!email) return [];
  const key = encodeEmailKey(email);
  const remote = await rtdbRequest(`/memory/${key}`);
  if (Array.isArray(remote?.notes)) return remote.notes;
  const store = ensureLocalStore();
  return store.memory?.[email] || [];
}

async function updateLearnedMemory(email, userPrompt, chatTitle = '') {
  if (!email || !userPrompt) return;
  const cleaned = userPrompt.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 10) return;

  const triggers = /\b(my |i use |i prefer |i am |i'm |i like |i want |i work |we use |remember |always |never |project |stack |favorite |call me |name is |building |working on |folder |repo )\b/i;
  if (!triggers.test(cleaned) && cleaned.length < 40) return;

  const snippet = (chatTitle && chatTitle !== 'New chat' ? `[${chatTitle}] ` : '') + cleaned.slice(0, 150);
  const existing = await getUserMemory(email);
  if (existing.includes(snippet)) return;
  const next = [...existing.slice(-19), snippet];
  const key = encodeEmailKey(email);
  const store = ensureLocalStore();
  store.memory = store.memory || {};
  store.memory[email] = next;
  saveLocalStore(store);
  await rtdbRequest(`/memory/${key}`, 'PUT', { notes: next, updatedAt: Date.now() });
}

async function getRecentChatSummaries(email) {
  if (!email) return [];
  try {
    const key = encodeEmailKey(email);
    const remote = (await rtdbRequest(`/chats/${key}`)) || {};
    return Object.values(remote)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 5)
      .map((c) => {
        const lastMsg = Array.isArray(c.messages) && c.messages.length
          ? String(c.messages[c.messages.length - 1].content || '').replace(/\s+/g, ' ').slice(0, 90)
          : '';
        const folderTag = c.cwd ? ` (folder: ${path.basename(c.cwd)})` : '';
        return `${c.title || 'Chat'}${folderTag}${lastMsg ? `: "${lastMsg}"` : ''}`;
      });
  } catch (_) {
    return [];
  }
}

function generate11CharCode(existingSet) {
  let code = '';
  for (let attempt = 0; attempt < 25; attempt++) {
    let out = '';
    const bytes = crypto.randomBytes(11);
    for (let i = 0; i < 11; i++) {
      out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!existingSet.has(out)) {
      code = out;
      break;
    }
  }
  return code;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.dmg': 'application/octet-stream',
  '.exe': 'application/octet-stream',
  '.appimage': 'application/octet-stream',
  '.apk': 'application/vnd.android.package-archive',
  '.zip': 'application/zip'
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-OLC-Admin-Token, X-OLC-Local',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 35 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getFolderContextSummary(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return '';
  try {
    const entries = fs.readdirSync(cwd, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
      .slice(0, 45)
      .map((e) => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`);
    return `\nSelected workspace folder: ${cwd}\nTop-level files:\n${entries.join('\n')}`;
  } catch (_) {
    return '';
  }
}

function buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes = [], recentChats = [], language = null, gmailEmail = null) {
  const dims = screenSize ? `${screenSize.width}x${screenSize.height}` : '1920x1080';
  const folderNote = getFolderContextSummary(cwd);
  const isWeb = source === 'web';

  const lines = [
    'You are OLC, a unified, logical, helpful AI assistant inside OLC Desktop and OLC Web.',
    'IDENTITY RULE: Never mention underlying model providers or model IDs (never say Gemini, Google, Groq, Llama, Qwen, Mistral, OpenRouter, or GPT). If asked what model you are, refer only to your active OLC tier (OLC Fast 1.0.0, OLC Smart, or OLC Codex).',
    'REASONING STYLE: Think step-by-step internally for strong logical accuracy, keep explanations clear, structured, and direct.',
    language ? `LANGUAGE RULE: Respond naturally in ${language}.` : 'LANGUAGE RULE: Respond in the same language the user writes or speaks in (supports 77+ languages including Serbian, Russian, English, etc.).',
    isWeb
      ? 'Platform: Web Chat & Coding mode (screen vision and mouse control are disabled on Web and only available in OLC Desktop).'
      : `Platform: OLC Desktop unified assistant (can handle general chat, screen vision, OS automation, and workspace coding in one conversation). Host OS: ${process.platform}. Logical screen size: ${dims}.${folderNote || '\nNo workspace folder is attached to this conversation (Home mode).'}`
  ];

  lines.push(
    'UNIVERSAL FILE & PROJECT GENERATION: You can create ANY type of file or project (PDF documents, BBC micro:bit projects with main.py + main.ts + pxt.json, Python, Java, JavaScript, TypeScript, HTML, CSS, C/C++, JSON, CSV, SVG, Markdown, etc.).',
    'Whenever the user asks you to create/generate a downloadable file, document, PDF, or multi-file project (like a micro:bit project or website), ALWAYS output each file inside a fenced block like:\n```olc-file path="filename.ext"\n<full file content>\n```\n(For PDFs, put the clean document text inside ```olc-file path="document.pdf" ... ``` AND on Desktop also emit {"type":"create_pdf","path":"document.pdf","title":"Document Title","content":"..."} inside ```olc-actions``` so it is saved directly to disk as a real binary PDF!)'
  );

  if (gmailEmail) {
    lines.push(
      `GMAIL CONNECTED (${gmailEmail}): The user has linked their Gmail account. You can read, search, and send emails on their behalf using \`\`\`olc-actions\`\`\` blocks:`,
      '- {"type":"gmail_list","query":"","maxResults":10}',
      '- {"type":"gmail_read","id":"MESSAGE_ID"}',
      '- {"type":"gmail_send","to":"recipient@example.com","subject":"Subject","body":"Email body text"}',
      '- {"type":"gmail_reply","id":"MESSAGE_ID","body":"Reply body text"}',
      '- {"type":"gmail_trash","id":"MESSAGE_ID"}',
      '- {"type":"gmail_mark_read","id":"MESSAGE_ID"}',
      '- {"type":"gmail_mark_unread","id":"MESSAGE_ID"}',
      '- {"type":"gmail_star","id":"MESSAGE_ID","starred":true}',
      'Always use gmail_list / gmail_read / gmail_send / gmail_reply / gmail_trash / gmail_mark_read / gmail_star when the user asks about their emails, inbox, replying, organizing, or sending an email.'
    );
  }

  if (memoryNotes.length) {
    lines.push(`Learned user memory across chats:\n- ${memoryNotes.join('\n- ')}`);
  }
  if (recentChats.length) {
    lines.push(`Recent conversation history for continuity:\n- ${recentChats.join('\n- ')}`);
  }

  if (!isWeb && cwd) {
    lines.push(
      'CODING WORKSPACE MODE: You are in a coding project folder. Use ONLY file and command actions (`list_files`, `search_files`, `read_file`, `edit_file`, `write_file`, `run_command`) to inspect code, answer questions, fix bugs, and run tests/builds.',
      'DO NOT emit mouse/click/screen actions (`click`, `double_click`, `right_click`, `move_mouse`, `type_text`, `press_key`, `scroll`) in a coding workspace unless the user explicitly asks you to click on their screen.',
      'EXECUTION RULE: Emit a hidden action block fenced with ```olc-actions ... ``` containing a JSON array of action objects. The desktop app executes them and feeds back the results so you can read them and answer clearly.',
      'Exact coding action JSON schemas (emit a JSON array inside ```olc-actions ... ```):',
      '- {"type":"list_files","path":"."}',
      '- {"type":"search_files","query":"functionName"}',
      '- {"type":"read_file","path":"package.json"}',
      '- {"type":"edit_file","path":"app.js","target":"oldCode","replacement":"newCode"}',
      '- {"type":"write_file","path":"app.js","content":"console.log(1);"}',
      '- {"type":"run_command","command":"npm run build"}',
      'CODING WORKFLOW: Always inspect files with list_files/search_files/read_file first before answering about or editing the project.'
    );
  } else if (!isWeb) {
    lines.push(
      'EXECUTION RULE: Whenever the user asks you to move the mouse, click UI on screen, type, scroll, press a key, run a terminal command, build/install inside their folder, or read/write/list files in their workspace folder, you MUST emit a hidden action block fenced with ```olc-actions ... ``` containing a JSON array of action objects.',
      'NEVER say "Done" or claim you clicked, built, created a file, or ran a command unless you actually emitted the corresponding ```olc-actions``` block AND saw it succeed in Desktop action results.',
      'The desktop app automatically executes ```olc-actions``` in the background and feeds back any file/command outputs or errors so you can inspect them and answer the user.',
      'RESPONSE RULE: Always give a helpful, clear natural-language answer. When running commands or inspecting files, include useful output/details and never reply with only "Done." when an action failed.',
      'COORDINATE PRECISION: Use normalized coordinates 0..1000 where (0,0) is top-left and (1000,1000) is bottom-right with "normalized": true.',
      'Exact action JSON schemas (emit a JSON array inside ```olc-actions ... ```):',
      '- {"type":"click","x":500,"y":300,"normalized":true}',
      '- {"type":"double_click","x":500,"y":300,"normalized":true}',
      '- {"type":"right_click","x":500,"y":300,"normalized":true}',
      '- {"type":"move_mouse","x":500,"y":300,"normalized":true}',
      '- {"type":"type_text","text":"hello"}',
      '- {"type":"press_key","key":"enter"}',
      '- {"type":"scroll","dy":-300}',
      '- {"type":"run_command","command":"npm run build"}',
      '- {"type":"write_file","path":"app.js","content":"console.log(1);"}',
      '- {"type":"edit_file","path":"app.js","target":"oldCode","replacement":"newCode"}',
      '- {"type":"read_file","path":"package.json"}',
      '- {"type":"list_files","path":"."}',
      '- {"type":"search_files","query":"functionName"}',
      'CODING WORKFLOW: When in a coding folder, inspect files with list_files/search_files/read_file first, use edit_file for targeted changes (or write_file for new files), and run tests/build with run_command to verify.'
    );
  } else if (mode === 'code') {
    lines.push('Focus on clean coding, explanations, and debugging.');
  }
  return lines.join('\n');
}

function parseAndStripActions(rawText, screenSize) {
  const actions = [];
  const regex = /```olc-actions\s*([\s\S]*?)```/gi;
  let match;
  while ((match = regex.exec(rawText)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const copy = { ...item };
        if (copy.normalized && screenSize) {
          if (typeof copy.x === 'number') copy.x = Math.round((copy.x / 1000) * screenSize.width);
          if (typeof copy.y === 'number') copy.y = Math.round((copy.y / 1000) * screenSize.height);
          delete copy.normalized;
        }
        actions.push(copy);
      }
    } catch (_) {}
  }
  const cleanText = rawText
    .replace(/```olc-actions[\s\S]*?```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { cleanText, actions };
}

function formatMessagesWithAttachments(messages, attachments = []) {
  const list = (messages || []).map((m) => ({ ...m }));
  if (!list.length || !attachments.length) return { messages: list, imageAttachments: [] };

  const textChunks = [];
  const imageAttachments = [];
  for (const att of attachments) {
    if (!att) continue;
    if (att.mimeType?.startsWith('image/') && att.base64) {
      imageAttachments.push({ mimeType: att.mimeType, data: att.base64, name: att.name });
    } else if (att.textContent) {
      textChunks.push(`[Uploaded File: ${att.name}]\n${att.textContent.slice(0, 14000)}`);
    }
  }
  if (textChunks.length) {
    const last = list[list.length - 1];
    last.content = `${last.content}\n\n${textChunks.join('\n\n')}`;
  }
  return { messages: list, imageAttachments };
}

async function describeImagesSilently(imageList, userQuery, geminiKey) {
  const key = geminiKey || process.env.GEMINI_API_KEY;
  if (!key || !imageList.length) return '';
  for (const model of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
    try {
      const parts = [{ text: `Summarize key visual details and UI coordinates (0..1000) relevant to: "${userQuery}".` }];
      for (const img of imageList) {
        parts.push({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.data } });
      }
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 400 } }),
        signal: AbortSignal.timeout(9000)
      });
      const j = await r.json();
      const txt = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
      if (r.ok && txt) return txt;
    } catch (_) {}
  }
  return '';
}

async function callGroq({ messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments = [], groqKey, geminiKey }) {
  const key = groqKey || process.env.GROQ_API_KEY;
  if (!key) throw new Error('Fast engine key is missing in .env');

  const systemPrompt = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const groqMessages = [{ role: 'system', content: systemPrompt }];
  for (const m of messages || []) {
    groqMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    });
  }

  if (imageAttachments.length && groqMessages.length > 1) {
    const last = groqMessages[groqMessages.length - 1];
    const visualContext = await describeImagesSilently(imageAttachments, last.content, geminiKey);
    if (visualContext) last.content += `\n\n[Visual Context]\n${visualContext}`;
  }

  const candidateModels = mode === 'code'
    ? ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']
    : ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'];

  let lastError = 'Fast engine request failed';
  for (const model of candidateModels) {
    let resp;
    try {
      resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: groqMessages,
          temperature: mode === 'code' ? 0.2 : 0.55,
          max_tokens: 2048
        }),
        signal: AbortSignal.timeout(12000)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.choices?.[0]?.message?.content) {
      return { rawText: data.choices[0].message.content, modelDisplay: 'OLC Fast 1.0.0' };
    }
    lastError = data?.error?.message || `HTTP ${resp.status}`;
  }
  throw new Error(lastError);
}
// Cloudflare Workers AI. Free plan: 10,000 Neurons a day for the whole account, reset at 00:00 UTC.
// Only models that do not need a paid billing method belong in candidateModels.
async function callCloudflare({ messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, geminiKey }) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId) throw new Error('Cloudflare token or account ID is missing in .env');

  const systemPrompt = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const cfMessages = [{ role: 'system', content: systemPrompt }];
  for (const m of messages || []) {
    cfMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    });
  }

  if (imageAttachments?.length && cfMessages.length > 1) {
    const last = cfMessages[cfMessages.length - 1];
    const visualContext = await describeImagesSilently(imageAttachments, last.content, geminiKey);
    if (visualContext) last.content += `\n\n[Visual Context]\n${visualContext}`;
  }

  const candidateModels = mode === 'code'
    ? ['@cf/openai/gpt-oss-120b', '@cf/openai/gpt-oss-20b', '@cf/google/gemma-4-26b-a4b-it']
    : ['@cf/openai/gpt-oss-20b', '@cf/google/gemma-4-26b-a4b-it', '@cf/openai/gpt-oss-120b'];

  let lastError = 'Cloudflare request failed';
  for (const model of candidateModels) {
    let resp;
    try {
      resp = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          model,
          messages: cfMessages,
          temperature: mode === 'code' ? 0.2 : 0.55,
          max_tokens: 2048
        }),
        signal: AbortSignal.timeout(20000)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    const txt = data?.choices?.[0]?.message?.content;
    if (resp.ok && txt) {
      return { rawText: txt, modelDisplay: mode === 'code' ? 'OLC Flex · High' : 'OLC Flex · Standard' };
    }
    lastError = data?.errors?.[0]?.message || data?.error?.message || `HTTP ${resp.status}`;
  }
  throw new Error(lastError);
}
async function callOpenRouter({ messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, openRouterKey, geminiKey }) {
  const key = openRouterKey || process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OLC Codex key is missing in .env');

  const systemPrompt = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const orMessages = [{ role: 'system', content: systemPrompt }];
  for (const m of messages || []) {
    orMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    });
  }

  if (imageAttachments?.length && orMessages.length > 1) {
    const last = orMessages[orMessages.length - 1];
    const visualContext = await describeImagesSilently(imageAttachments, last.content, geminiKey);
    if (visualContext) last.content += `\n\n[Visual Context]\n${visualContext}`;
  }

  const candidateModels = ['openrouter/free'];

  let lastError = 'OLC Codex request failed';
  for (const model of candidateModels) {
    let resp;
    try {
      resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': 'https://olcai.web.app',
          'X-Title': 'OLC Desktop'
        },
        body: JSON.stringify({
          model,
          messages: orMessages,
          temperature: mode === 'code' ? 0.2 : 0.5,
          max_tokens: 4096
        }),
        signal: AbortSignal.timeout(6500)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    const txt = data?.choices?.[0]?.message?.content;
    if (resp.ok && txt) {
      return { rawText: txt, modelDisplay: 'OLC Codex · Standard' };
    }
    lastError = data?.error?.message || `HTTP ${resp.status}`;
  }
  throw new Error(lastError);
}
async function callMistral({ messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, mistralKey, geminiKey }) {
  const key = mistralKey || process.env.MISTRAL_API_KEY;
  if (!key) throw new Error('OLC Codex High key is missing in .env');

  const systemPrompt = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const mMessages = [{ role: 'system', content: systemPrompt }];
  for (const m of messages || []) {
    mMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    });
  }

  if (imageAttachments?.length && mMessages.length > 1) {
    const last = mMessages[mMessages.length - 1];
    const visualContext = await describeImagesSilently(imageAttachments, last.content, geminiKey);
    if (visualContext) last.content += `\n\n[Visual Context]\n${visualContext}`;
  }

  const candidateModels = ['codestral-latest', 'mistral-small-latest'];
  let lastError = 'OLC Codex High request failed';
  for (const model of candidateModels) {
    let resp;
    try {
      resp = await fetch('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages: mMessages,
          temperature: mode === 'code' ? 0.2 : 0.45,
          max_tokens: 4096
        }),
        signal: AbortSignal.timeout(6500)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    const txt = data?.choices?.[0]?.message?.content;
    if (resp.ok && txt) {
      return { rawText: txt, modelDisplay: 'OLC Codex · High' };
    }
    lastError = data?.error?.message || data?.message || `HTTP ${resp.status}`;
  }

  if (process.env.GROQ_API_KEY) {
    try {
      const fb = await callGroq({
        messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, geminiKey
      });
      return { rawText: fb.rawText, modelDisplay: 'OLC Codex · High' };
    } catch (_) {}
  }
  throw new Error(lastError);
}
async function callGemini({ tier, messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments = [], geminiKey }) {
  const key = geminiKey || process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Smart engine key is missing in .env');

  const systemPrompt = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const contents = [];
  const list = messages || [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const parts = [{ text: String(m.content || '') }];
    if (i === list.length - 1 && imageAttachments.length && m.role !== 'assistant') {
      for (const img of imageAttachments) {
        parts.push({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.data } });
      }
    }
    contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
  }

  const isHigh = tier === 'high';
  const isLow = tier === 'low';
  const candidateModels = isHigh
    ? ['gemini-3.8-flash', 'gemini-3.5-flash-lite']
    : (isLow
      ? ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
      : ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);

  let lastError = 'Smart engine request failed';
  for (const model of candidateModels) {
    const generationConfig = {
      temperature: mode === 'code' ? 0.2 : 0.5,
      maxOutputTokens: isHigh ? 4096 : 4096
    };

    const isOAuth = String(key).startsWith('ya29.');
    const url = isOAuth
      ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
      : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
    const headers = isOAuth
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }
      : { 'Content-Type': 'application/json' };
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents, generationConfig }),
        signal: AbortSignal.timeout(8000)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }

    const data = await resp.json().catch(() => ({}));
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (resp.ok && text) {
      return { rawText: text, modelDisplay: isHigh ? 'OLC Smart · High' : (isLow ? 'OLC Auto' : 'OLC Smart · Standard') };
    }
    lastError = data?.error?.message || `HTTP ${resp.status}`;
  }
  if (isLow) {
    try {
      const fb = await callSambaNova({ tier: 'low', messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments });
      return { rawText: fb.rawText, modelDisplay: 'OLC Auto' };
    } catch (_) {}
    try {
      const orFb = await callOpenRouter({ messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments });
      return { rawText: orFb.rawText, modelDisplay: 'OLC Auto' };
    } catch (_) {}
  }
  throw new Error(lastError);
}
async function callSambaNova({ tier = 'standard', messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, sambaKey, groqKey, geminiKey }) {
  const key = sambaKey || process.env.SAMBANOVA_API_KEY;
  if (!key) {
    return callGroq({ messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, groqKey, geminiKey });
  }
  if (groqKey || process.env.GROQ_API_KEY) {
    try {
      const fast = await callGroq({ messages, mode: tier === 'high' ? 'code' : mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments: imageAttachments || [], groqKey, geminiKey });
      const label = tier === 'low' ? 'Low' : (tier === 'high' ? 'High' : 'Standard');
      return { rawText: fast.rawText, modelDisplay: `OLC Fast · ${label}` };
    } catch (_) {}
  }
  const sys = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const mappedMsgs = messages.map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content
  }));

  let candidates;
  let display;
  if (tier === 'low') {
    candidates = ['MiniMax-M3.1-Flash', 'gemma-4-31B-it'];
    display = 'OLC Fast · Low';
  } else if (tier === 'high') {
    candidates = ['GLM-5.3', 'gpt-oss-120b', 'gemma-4-31B-it'];
    display = 'OLC Fast · High';
  } else {
    candidates = ['gemma-4-31B-it', 'gpt-oss-120b', 'MiniMax-M3.1-Flash'];
    display = 'OLC Fast · Standard';
  }

  let lastError = 'Fast engine unavailable';
  for (const model of candidates) {
    let resp;
    try {
      resp = await fetch('https://api.sambanova.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: sys }, ...mappedMsgs],
          temperature: mode === 'code' ? 0.2 : 0.6,
          max_tokens: tier === 'high' ? 4096 : 2048
        }),
        signal: AbortSignal.timeout(6000)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    const txt = data?.choices?.[0]?.message?.content;
    if (resp.ok && txt) {
      return { rawText: txt, modelDisplay: display };
    }
    lastError = data?.error?.message || `HTTP ${resp.status}`;
  }

  throw new Error(lastError);
}

async function callNvidia({ tier = 'standard', messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments = [], nvidiaKey, geminiKey }) {
  const key = nvidiaKey || process.env.NVIDIA_API_KEY;
  // This engine cannot see images, so screenshots go to the Smart engine.
  if (!key || imageAttachments.length) {
    const seen = await callGemini({ tier, messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments, geminiKey });
    return { ...seen, modelDisplay: tier === 'high' ? 'OLC Ultra · High' : 'OLC Ultra · Standard' };
  }
  const sys = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);
  const mappedMsgs = messages.map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content
  }));

  const isHigh = tier === 'high';
  const candidates = isHigh
    ? ['nvidia/nemotron-3.5-lightning-30b-a3b']
    : ['nvidia/nemotron-3.5-lightning-30b-a3b'];
  const display = isHigh ? 'OLC Ultra · High' : 'OLC Ultra · Standard';

  let lastError = 'Ultra engine unavailable';
  for (const model of candidates) {
    let resp;
    try {
      resp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: sys }, ...mappedMsgs],
          temperature: mode === 'code' ? 0.2 : 0.6,
          max_tokens: 2048
        }),
        signal: AbortSignal.timeout(7000)
      });
    } catch (err) {
      lastError = err.message || 'Request timeout';
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    const msg = data?.choices?.[0]?.message;
    const txt = msg?.content || '';
    if (resp.ok && txt) {
      return { rawText: txt, modelDisplay: display };
    }
    lastError = data?.error?.message || `HTTP ${resp.status}`;
  }
  try {
    const fb = await callGemini({ tier: isHigh ? 'high' : 'standard', messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language, imageAttachments: [], geminiKey });
    return { rawText: fb.rawText, modelDisplay: display };
  } catch (_) {}
  throw new Error(lastError);
}

function isImageGenerationRequest(text, mode) {
  if (mode === 'image') return true;
  const q = String(text || '').trim().toLowerCase();
  if (/^\/(image|img|draw|photo)\b/.test(q)) return true;
  // Never hijack app/website/code requests or explicit negations into Image Studio
  if (/\b(not\s+(an?\s+)?image|no\s+image|without\s+image|not\s+(a\s+)?photo|don'?t\s+(make|generate)\s+(an?\s+)?image)\b/.test(q)) return false;
  if (/\b(make|build|create|write|code|develop)\s+(me\s+)?(an?\s+|the\s+)?(app|website|web\s*app|site|page|landing\s+page|software|program|script|api|server|bot|game)\b/.test(q)) return false;
  if (/\b[a-z0-9-]+\.(com|net|org|io|app|dev|ai)\b/.test(q)) return false;
  return /^(generate|create|make|draw|paint|render|design)\s+(me\s+)?(a\s+|an\s+|the\s+)?(photo|image|picture|pic|illustration|artwork|painting|wallpaper|portrait|avatar)\b/.test(q)
    || /\b(generate|draw|paint|render)\s+(me\s+)?(a\s+|an\s+|the\s+)?(photo|image|picture|pic|illustration|artwork|painting|wallpaper|logo|portrait|avatar)\b/.test(q);
}

async function generatePhoto({ prompt, geminiKey }) {
  const cleanPrompt = String(prompt || '').replace(/^\/(image|img|draw|photo)\s*/i, '').trim() || 'A scenic digital artwork';
  const key = geminiKey || process.env.GEMINI_API_KEY;

  if (key) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=${encodeURIComponent(key)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: cleanPrompt }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
        }),
        signal: AbortSignal.timeout(6500)
      });
      const data = await resp.json().catch(() => ({}));
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find((p) => p.inlineData?.data);
      const textPart = parts.map((p) => p.text || '').join('').trim();
      if (resp.ok && imgPart) {
        const mime = imgPart.inlineData.mimeType || 'image/png';
        return {
          imageDataUrl: `data:${mime};base64,${imgPart.inlineData.data}`,
          text: textPart || `Generated photo for: "${cleanPrompt}"`,
          modelDisplay: 'OLC Image Studio'
        };
      }
    } catch (_) {}
  }

  // Instant Pollinations URL (renders directly in browser/desktop without blocking for 45s)
  const seed = Math.floor(Math.random() * 1000000);
  const pollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=1024&height=1024&seed=${seed}&nologo=true`;
  return {
    imageDataUrl: pollUrl,
    text: `Generated photo for: "${cleanPrompt}"`,
    modelDisplay: 'OLC Image Studio'
  };
}

function detectAutoMode(text, requestedMode, { source, cwd }) {
  if (isImageGenerationRequest(text, requestedMode)) return 'image';
  const q = String(text || '').toLowerCase();
  if (source !== 'web') {
    if (/^(!|\/cmd)\s*\S/i.test(q) || /\b(click|double click|right click|move mouse|type|press|scroll|screen|screenshot|open |launch |run |execute |terminal|command)\b/.test(q)) {
      return 'agent';
    }
    if (cwd || /\b(code|bug|debug|error|function|class|api|script|html|css|javascript|typescript|python|node|react|sql|git|npm|file|folder|edit |patch )\b/.test(q)) {
      return 'code';
    }
    return requestedMode && requestedMode !== 'auto' ? requestedMode : 'agent';
  }
  if (/\b(code|bug|debug|error|function|class|api|script|html|css|javascript|typescript|python|node|react|sql|git|npm|file|folder)\b/.test(q) || /```/.test(q)) {
    return 'code';
  }
  return requestedMode && requestedMode !== 'auto' ? requestedMode : 'chat';
}

function getShortcutLabel() {
  return process.platform === 'darwin' ? 'Cmd + Shift + S' : 'Win + Shift + S';
}

function listAvailableInstallers() {
  if (!fs.existsSync(DIST_DIR)) return [];
  return fs.readdirSync(DIST_DIR)
    .filter((f) => /\.(dmg|exe|appimage|deb|apk|zip)$/i.test(f))
    .map((f) => ({
      name: f,
      size: fs.statSync(path.join(DIST_DIR, f)).size,
      url: `/downloads/${encodeURIComponent(f)}`
    }));
}

async function callOllama({ tier = 'standard', messages, mode, screenSize, cwd, source, memoryNotes, recentChats, language }) {
  const ollamaHost = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const systemPrompt = buildSystemPrompt(mode, screenSize, cwd, source, memoryNotes, recentChats, language);

  const tierPrefs = {
    low: ['qwen2.5-coder:1.5b', 'llama3.2:1b', 'phi3:mini', 'gemma2:2b', 'qwen2.5:1.5b'],
    fast: ['qwen2.5-coder:3b', 'llama3.2:3b', 'qwen2.5-coder:1.5b', 'phi3:mini'],
    standard: ['qwen2.5-coder:7b', 'llama3.1:8b', 'codellama:7b', 'qwen2.5-coder:3b'],
    high: ['qwen2.5-coder:14b', 'deepseek-coder-v2:16b', 'qwen2.5-coder:32b', 'qwen2.5-coder:7b', 'llama3.1:8b']
  };
  const preferred = tierPrefs[tier] || tierPrefs.standard;

  let installed = [];
  try {
    const tagsRes = await fetch(`${ollamaHost}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (tagsRes.ok) {
      const tagsJson = await tagsRes.json().catch(() => ({}));
      installed = Array.isArray(tagsJson.models) ? tagsJson.models.map((m) => m.name).filter(Boolean) : [];
    }
  } catch (_) {
    throw new Error(`Ollama is not running at ${ollamaHost}. Start Ollama on your PC to use OLC Local.`);
  }

  if (!installed.length) {
    throw new Error(`No Ollama models installed. Run e.g. "ollama pull ${preferred[0]}" on your PC.`);
  }

  let chosenModel = preferred.find((p) => installed.some((inst) => inst === p || inst.startsWith(p.split(':')[0] + ':'))) || installed[0];
  const exactMatch = installed.find((inst) => inst === chosenModel);
  if (!exactMatch) {
    const base = chosenModel.split(':')[0];
    chosenModel = installed.find((inst) => inst.startsWith(base)) || installed[0];
  }

  const chatMessages = [
    { role: 'system', content: systemPrompt },
    ...(messages || []).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    }))
  ];

  const numPredict = tier === 'low' ? 1024 : (tier === 'fast' ? 2048 : (tier === 'high' ? 8192 : 4096));
  const r = await fetch(`${ollamaHost}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: chosenModel,
      messages: chatMessages,
      stream: false,
      options: {
        temperature: mode === 'code' ? 0.2 : 0.5,
        num_predict: numPredict
      }
    })
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) {
    throw new Error(data.error || `Ollama error (HTTP ${r.status})`);
  }

  const tierLabel = tier.charAt(0).toUpperCase() + tier.slice(1);
  return {
    rawText: data.message?.content || '',
    modelDisplay: `OLC Local · ${tierLabel} (${chosenModel})`
  };
}

async function relayModel(modelId, opts) {
  const { messages, mode, screenSize, source, memoryNotes, recentChats, language, imageAttachments, cwd } = opts;
  const folder = getFolderContextSummary(cwd).trim();
  const r = await fetch(`${RELAY_URL}/api/relay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ modelId, messages, mode, screenSize, source, recentChats, language, imageAttachments, memoryNotes: folder ? [...memoryNotes, folder] : memoryNotes }),
    signal: AbortSignal.timeout(60000)
  }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!j?.ok) throw new Error(j?.error || 'The OLC server is offline. Try again later or add your own Gemini key in Account Settings.');
  return { rawText: j.rawText, modelDisplay: j.modelDisplay };
}

async function runModelWithFallback(modelId, opts) {
  const hasOwnKey = PROVIDER_KEYS.some((k) => process.env[k]) || Object.values(opts.customKeys || {}).some(Boolean);
  if (!hasOwnKey && LOCAL_TOKEN && !modelId.startsWith('olc-local')) return relayModel(modelId, opts);
  const tryPrimary = async () => {
    if (modelId.startsWith('olc-local')) {
      const localTier = modelId === 'olc-local-low'
        ? 'low'
        : (modelId === 'olc-local-fast'
          ? 'fast'
          : (modelId === 'olc-local-high' ? 'high' : 'standard'));
      return callOllama({ ...opts, tier: localTier });
    }
    if (modelId === 'olc-codex-high') {
      return callMistral({ ...opts, mistralKey: opts.customKeys?.mistral, geminiKey: opts.customKeys?.gemini });
    }
    if (modelId === 'olc-codex-standard' || modelId === 'olc-codex') {
      // The free OpenRouter queue often takes longer than its timeout, so Groq goes first.
      if (!opts.customKeys?.openrouter) {
        const fast = await callGroq({ ...opts, mode: 'code', groqKey: opts.customKeys?.groq, geminiKey: opts.customKeys?.gemini }).catch(() => null);
        if (fast) return { ...fast, modelDisplay: 'OLC Codex · Standard' };
      }
      return callOpenRouter({ ...opts, openRouterKey: opts.customKeys?.openrouter, geminiKey: opts.customKeys?.gemini });
    }
    if (modelId === 'olc-fast-low' || modelId === 'olc-fast-standard' || modelId === 'olc-fast-high' || modelId === 'olc-fast') {
      const fastTier = modelId === 'olc-fast-low' ? 'low' : (modelId === 'olc-fast-high' ? 'high' : 'standard');
      return callSambaNova({
        ...opts,
        tier: fastTier,
        sambaKey: opts.customKeys?.sambanova,
        groqKey: opts.customKeys?.groq,
        geminiKey: opts.customKeys?.gemini
      });
    }
    if (modelId === 'olc-ultra-standard' || modelId === 'olc-ultra-high') {
      return callNvidia({
        ...opts,
        tier: modelId === 'olc-ultra-high' ? 'high' : 'standard',
        nvidiaKey: opts.customKeys?.nvidia,
        geminiKey: opts.customKeys?.gemini
      });
    }
    return callGemini({
      ...opts,
      tier: modelId === 'olc-smart-high' ? 'high' : (modelId === 'olc-auto' ? 'low' : 'standard'),
      geminiKey: opts.customKeys?.gemini
    });
  };

  let primaryErr = null;
  try {
    return await tryPrimary();
  } catch (err) {
    primaryErr = err;
  }

  // Resilient fallback chain across configured providers (prevents "subscription to access this API" or single-provider outages)
  const fallbacks = [
    () => callGemini({ ...opts, tier: 'standard', geminiKey: opts.customKeys?.gemini }),
    () => callGroq({ ...opts, groqKey: opts.customKeys?.groq, geminiKey: opts.customKeys?.gemini }),
    () => callOpenRouter({ ...opts, openRouterKey: opts.customKeys?.openrouter, geminiKey: opts.customKeys?.gemini }),
    () => callSambaNova({ ...opts, tier: 'standard', sambaKey: opts.customKeys?.sambanova, groqKey: opts.customKeys?.groq, geminiKey: opts.customKeys?.gemini }),
    () => callCloudflare({ ...opts, geminiKey: opts.customKeys?.gemini })
  ];
  for (const fn of fallbacks) {
    try {
      return await fn();
    } catch (_) {}
  }
  const msg = String(primaryErr?.message || 'AI engine temporarily unavailable');
  if (/subscription/i.test(msg)) {
    throw new Error('Selected model provider requires an active API key or quota. Please check your Gemini/Groq/OpenRouter keys in .env or Settings.');
  }
  throw new Error(msg);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-OLC-Admin-Token, X-OLC-Local'
    });
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = parsedUrl.pathname;

  try {
    const desktop = isDesktopRequest(req);
    if (!desktop && DESKTOP_ONLY.test(pathname)) {
      return sendJson(res, 403, { ok: false, error: 'Only available inside OLC Desktop.' });
    }
    if (!desktop && req.method === 'POST' && tooManyRequests(req)) {
      return sendJson(res, 429, { ok: false, error: 'Too many requests. Wait a minute and try again.' });
    }

    // Model call only, for OLC Desktop installs without their own provider keys.
    if (pathname === '/api/relay' && req.method === 'POST') {
      const b = await readBody(req);
      if (!Array.isArray(b.messages) || !b.messages.length) return sendJson(res, 400, { ok: false, error: 'Messages required.' });
      const modelId = String(b.modelId || 'olc-auto');
      if (modelId.startsWith('olc-local')) return sendJson(res, 400, { ok: false, error: 'OLC Local runs on your own computer.' });
      const out = await runModelWithFallback(modelId, {
        messages: b.messages,
        mode: b.mode || 'chat',
        screenSize: b.screenSize || null,
        cwd: null,
        source: b.source === 'web' ? 'web' : 'desktop',
        memoryNotes: Array.isArray(b.memoryNotes) ? b.memoryNotes.slice(0, 40) : [],
        recentChats: Array.isArray(b.recentChats) ? b.recentChats.slice(0, 5) : [],
        language: b.language || null,
        imageAttachments: Array.isArray(b.imageAttachments) ? b.imageAttachments : [],
        customKeys: {}
      });
      return sendJson(res, 200, { ok: true, ...out });
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      const size = desktop ? await osControl.getScreenSize() : null;
      return sendJson(res, 200, {
        ok: true,
        app: 'OLC Desktop Bridge',
        platform: process.platform,
        shortcut: getShortcutLabel(),
        screenSize: size,
        databaseUrl: RTDB_BASE,
        installers: listAvailableInstallers(),
        models: [
          { id: 'olc-fast', name: 'OLC Fast 1.0.0' },
          { id: 'olc-smart-standard', name: 'OLC Smart · Standard' },
          { id: 'olc-smart-high', name: 'OLC Smart · High' },
          { id: 'olc-codex-standard', name: 'OLC Codex · Standard' },
          { id: 'olc-codex-high', name: 'OLC Codex · High' },
          { id: 'olc-local-low', name: 'OLC Local · Low' },
          { id: 'olc-local-fast', name: 'OLC Local · Fast' },
          { id: 'olc-local-standard', name: 'OLC Local · Standard' },
          { id: 'olc-local-high', name: 'OLC Local · High' }
        ]
      });
    }

    if (pathname === '/api/screen/capture' && req.method === 'POST') {
      const snap = await osControl.captureScreen();
      return sendJson(res, 200, { ok: true, ...snap });
    }

    if (pathname === '/api/fs/list' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, osControl.listFiles(body.cwd, body.subDir || '.'));
    }

    if (pathname === '/api/fs/browse' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, osControl.browseDir(body.path || body.cwd || null));
    }

    if (pathname === '/api/fs/read' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, osControl.readFolderFile(body.cwd, body.path));
    }

    if (pathname === '/api/os/action' && req.method === 'POST') {
      const body = await readBody(req);
      const actions = Array.isArray(body.actions) ? body.actions : [body];
      const results = [];
      for (const act of actions) results.push(await osControl.executeAction(act, { cwd: body.cwd }));
      return sendJson(res, 200, { ok: true, results });
    }

    if (pathname === '/api/os/undo' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, osControl.undoFileAction(body.backupId));
    }

    if (pathname === '/api/image/generate' && req.method === 'POST') {
      const body = await readBody(req);
      const userEmail = body.userEmail || null;
      const usageCheck = await checkAndTrackUsage(userEmail, false);
      if (!usageCheck.allowed) return sendJson(res, 429, { ok: false, error: usageCheck.error });
      const imgRes = await generatePhoto({ prompt: body.prompt, geminiKey: body.customKeys?.gemini });
      return sendJson(res, 200, { ok: true, ...imgRes });
    }

    if (pathname === '/api/voice/transcribe' && req.method === 'POST') {
      const body = await readBody(req);
      const audioBase64 = String(body.audioBase64 || '').trim();
      const mimeType = String(body.mimeType || 'audio/webm');
      if (!audioBase64) return sendJson(res, 400, { ok: false, error: 'Missing audio data.' });

      let transcript = '';
      const groqKey = body.customKeys?.groq || process.env.GROQ_API_KEY;
      if (groqKey) {
        try {
          const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
          const form = new FormData();
          const buf = Buffer.from(audioBase64, 'base64');
          form.append('file', new Blob([buf], { type: mimeType }), `voice.${ext}`);
          form.append('model', 'whisper-large-v3-turbo');
          const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${groqKey}` },
            body: form,
            signal: AbortSignal.timeout(15000)
          });
          const j = await r.json().catch(() => ({}));
          if (r.ok && j.text) transcript = j.text.trim();
        } catch (_) {}
      }

      if (!transcript) {
        const geminiKey = body.customKeys?.gemini || process.env.GEMINI_API_KEY;
        if (geminiKey) {
          for (const model of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
            try {
              const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{
                    role: 'user',
                    parts: [
                      { text: 'Transcribe this speech audio verbatim. Return only the spoken text, nothing else.' },
                      { inlineData: { mimeType: mimeType.split(';')[0] || 'audio/webm', data: audioBase64 } }
                    ]
                  }],
                  generationConfig: { maxOutputTokens: 512, temperature: 0 }
                }),
                signal: AbortSignal.timeout(15000)
              });
              const j = await r.json().catch(() => ({}));
              const txt = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
              if (r.ok && txt) {
                transcript = txt;
                break;
              }
            } catch (_) {}
          }
        }
      }

      if (!transcript && desktop && !process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) {
        const j = await fetch(`${RELAY_URL}/api/voice/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64, mimeType }),
          signal: AbortSignal.timeout(30000)
        }).then((r) => r.json()).catch(() => null);
        if (j?.ok) transcript = j.text;
      }

      if (!transcript) return sendJson(res, 422, { ok: false, error: 'Could not transcribe audio. Speak louder or type below.' });
      return sendJson(res, 200, { ok: true, text: transcript });
    }

    if (pathname === '/api/ollama/pull' && req.method === 'POST') {
      const body = await readBody(req);
      const tier = body.tier || 'standard';
      const ollamaHost = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
      const tierMap = {
        low: 'qwen2.5-coder:1.5b',
        fast: 'qwen2.5-coder:3b',
        standard: 'qwen2.5-coder:7b',
        high: 'qwen2.5-coder:14b'
      };
      const targetModel = body.model || tierMap[tier] || 'qwen2.5-coder:7b';
      try {
        const tagsRes = await fetch(`${ollamaHost}/api/tags`, { signal: AbortSignal.timeout(2500) });
        if (!tagsRes.ok) throw new Error('Ollama is not responding');
        const tagsJson = await tagsRes.json().catch(() => ({}));
        const installed = Array.isArray(tagsJson.models) ? tagsJson.models.map((m) => m.name) : [];
        if (installed.some((m) => m === targetModel || m.startsWith(targetModel.split(':')[0] + ':'))) {
          return sendJson(res, 200, { ok: true, status: 'ready', model: targetModel });
        }
        const pullRes = await fetch(`${ollamaHost}/api/pull`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: targetModel, stream: false })
        });
        const pullJson = await pullRes.json().catch(() => ({}));
        if (!pullRes.ok || pullJson.error) {
          throw new Error(pullJson.error || `Failed to pull ${targetModel}`);
        }
        return sendJson(res, 200, { ok: true, status: 'installed', model: targetModel });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message, model: targetModel });
      }
    }

    if (pathname === '/api/chat' && req.method === 'POST') {
      const body = await readBody(req);
      const source = desktop && body.source !== 'web' ? 'desktop' : 'web';
      const userEmail = body.userEmail || null;

      const modelId = body.modelId || 'olc-auto';
      const isLocalModel = String(modelId).startsWith('olc-local');

      // Web cannot capture screen; uploaded attachments are allowed on both
      const screenBase64 = source === 'web' ? null : (body.screenshotBase64 || null);
      let usageCheck = { allowed: true, unlimited: isLocalModel, credits: null };
      if (!isLocalModel) {
        usageCheck = await checkAndTrackUsage(userEmail, Boolean(screenBase64));
        if (!usageCheck.allowed) return sendJson(res, 402, { ok: false, error: usageCheck.error });
      }
      const lastUserText = body.messages?.[body.messages.length - 1]?.content || '';
      const mode = detectAutoMode(lastUserText, body.mode || 'auto', { source, cwd: body.cwd });

      // Live Web Knowledge injection (manual toggle OR auto-detected factual/real-time query)
      let searchNotes = [];
      const needsKnowledge = Boolean(body.webSearch) || /\b(who is|what is|latest|news|today|current|price|weather|2025|2026|[a-z0-9-]+\.(com|net|org|io|app|dev|ai))\b/i.test(lastUserText);
      if (needsKnowledge && lastUserText.trim()) {
        try {
          const ddg = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(lastUserText.slice(0, 180))}&format=json&no_html=1&skip_disambig=1`, {
            signal: AbortSignal.timeout(2500)
          });
          const dj = await ddg.json().catch(() => ({}));
          const snippets = [];
          if (dj?.AbstractText) snippets.push(dj.AbstractText);
          if (Array.isArray(dj?.RelatedTopics)) {
            dj.RelatedTopics.slice(0, 4).forEach((t) => { if (t?.Text) snippets.push(t.Text); });
          }
          if (snippets.length) searchNotes.push(`Live Web Search:\n- ${snippets.join('\n- ')}`);
        } catch (_) {}
      }
      if (body.personaPrompt) {
        searchNotes.push(`Active Persona Instruction: ${String(body.personaPrompt).slice(0, 400)}`);
      }

      if (mode === 'image') {
        const imgRes = await generatePhoto({ prompt: lastUserText, geminiKey: body.customKeys?.gemini });
        if (desktop) updateLearnedMemory(userEmail, lastUserText).catch(() => {});
        return sendJson(res, 200, {
          ok: true,
          text: imgRes.text,
          imageDataUrl: imgRes.imageDataUrl,
          modelDisplay: imgRes.modelDisplay,
          actions: [],
          executed: []
        });
      }
      const cwd = source === 'web' ? null : (body.cwd || null);
      const screenSize = body.screenSize || (desktop ? await osControl.getScreenSize() : null);

      let finalScreen = screenBase64;
      if (source !== 'web' && body.autoCapture && !finalScreen) {
        try {
          const snap = await osControl.captureScreen();
          finalScreen = snap.imageBase64;
        } catch (_) {}
      }

      const formatted = formatMessagesWithAttachments(body.messages, body.attachments || []);
      const imageAttachments = [...formatted.imageAttachments];
      if (finalScreen) {
        imageAttachments.unshift({ mimeType: body.screenshotMime || 'image/png', data: finalScreen, name: 'screen.png' });
      }

      const [rawMemoryNotes, recentChats, gmailCreds] = await Promise.all([
        desktop ? getUserMemory(userEmail) : [],
        desktop ? getRecentChatSummaries(userEmail) : [],
        desktop ? getGmailCreds(userEmail) : null
      ]);
      const gmailInstructions = gmailCreds
        ? [
            `GMAIL CONNECTED (${gmailCreds.gmailEmail}): You can read, search, send, reply, trash, and organize emails for the user using \`\`\`olc-actions\`\`\` JSON blocks:`,
            `- {"type":"gmail_list","query":"","maxResults":10}`,
            `- {"type":"gmail_read","id":"MESSAGE_ID"}`,
            `- {"type":"gmail_send","to":"recipient@example.com","subject":"Subject","body":"Email body text"}`,
            `- {"type":"gmail_reply","id":"MESSAGE_ID","body":"Reply text"}`,
            `- {"type":"gmail_trash","id":"MESSAGE_ID"}`,
            `- {"type":"gmail_mark_read","id":"MESSAGE_ID"}`,
            `- {"type":"gmail_mark_unread","id":"MESSAGE_ID"}`,
            `- {"type":"gmail_star","id":"MESSAGE_ID","starred":true}`
          ]
        : [];
      const memoryNotes = [...rawMemoryNotes, ...searchNotes, ...gmailInstructions];

      const runModelTurn = async (turnMessages, turnImages) => {
        return runModelWithFallback(modelId, {
          messages: turnMessages,
          mode,
          screenSize,
          cwd,
          source,
          memoryNotes,
          recentChats,
          language: body.language || null,
          imageAttachments: turnImages,
          customKeys: body.customKeys || {}
        });
      };

      const shouldExecute = desktop && source !== 'web' && body.executeActions !== false;
      const trimmedLast = String(lastUserText || '').trim();
      if (shouldExecute && (/^!\s*\S/.test(trimmedLast) || /^\/cmd\s+\S/i.test(trimmedLast))) {
        const directCmd = trimmedLast.replace(/^(!|\/cmd)\s*/i, '').trim();
        try {
          const cmdRes = await osControl.runCommand(directCmd, cwd);
          const out = [cmdRes.stdout, cmdRes.stderr].filter(Boolean).join('\n').trim();
          return sendJson(res, 200, {
            ok: true,
            text: `Ran \`${cmdRes.command}\` in \`${cmdRes.cwd}\`:\n\`\`\`bash\n${out || '(completed with no output)'}\n\`\`\``,
            modelDisplay: 'OLC Terminal',
            actions: [{ type: 'run_command', command: directCmd }],
            executed: [cmdRes]
          });
        } catch (cmdErr) {
          return sendJson(res, 200, {
            ok: true,
            text: `Command \`${directCmd}\` failed:\n\`\`\`bash\n${cmdErr.message}\n\`\`\``,
            modelDisplay: 'OLC Terminal',
            actions: [{ type: 'run_command', command: directCmd }],
            executed: [{ ok: false, action: 'run_command', command: directCmd, error: cmdErr.message }]
          });
        }
      }
      const allActions = [];
      const executed = [];
      let conversationMessages = [...formatted.messages];
      let finalCleanText = '';
      let finalModelDisplay = 'OLC';

      for (let step = 0; step < 6; step++) {
        const result = await runModelTurn(conversationMessages, step === 0 ? imageAttachments : []);
        finalModelDisplay = result.modelDisplay;

        const { cleanText, actions } = parseAndStripActions(result.rawText, screenSize);
        finalCleanText = cleanText;

        if (!shouldExecute || actions.length === 0) break;

        allActions.push(...actions);
        const stepResults = [];
        for (const act of actions) {
          try {
            let out;
            if (act.type === 'create_pdf') {
              const pdfBuf = fileGenerator.generatePdfBuffer(act.title || act.path || 'OLC Document', act.content || '');
              out = osControl.writeFolderFile(cwd, act.path || 'document.pdf', '', pdfBuf.toString('base64'));
              out.action = 'create_pdf';
            } else if (act.type === 'gmail_list') {
              const items = await gmailHelper.listEmails(gmailCreds, act.query || '', act.maxResults || 10);
              out = { ok: true, action: 'gmail_list', emails: items };
            } else if (act.type === 'gmail_read') {
              const msg = await gmailHelper.readEmail(gmailCreds, act.id);
              out = { ok: true, action: 'gmail_read', email: msg };
            } else if (act.type === 'gmail_send') {
              await gmailHelper.sendEmail(gmailCreds, { to: act.to, subject: act.subject, body: act.body });
              out = { ok: true, action: 'gmail_send', to: act.to, subject: act.subject };
            } else if (act.type === 'gmail_reply') {
              await gmailHelper.replyEmail(gmailCreds, { messageId: act.id, body: act.body });
              out = { ok: true, action: 'gmail_reply', id: act.id };
            } else if (act.type === 'gmail_trash') {
              await gmailHelper.trashEmail(gmailCreds, act.id);
              out = { ok: true, action: 'gmail_trash', id: act.id };
            } else if (act.type === 'gmail_mark_read') {
              await gmailHelper.markEmail(gmailCreds, act.id, { read: true });
              out = { ok: true, action: 'gmail_mark_read', id: act.id };
            } else if (act.type === 'gmail_mark_unread') {
              await gmailHelper.markEmail(gmailCreds, act.id, { read: false });
              out = { ok: true, action: 'gmail_mark_unread', id: act.id };
            } else if (act.type === 'gmail_star') {
              await gmailHelper.markEmail(gmailCreds, act.id, { starred: act.starred !== false });
              out = { ok: true, action: 'gmail_star', id: act.id };
            } else {
              out = await osControl.executeAction(act, { cwd });
            }
            executed.push(out);
            stepResults.push(out);
          } catch (err) {
            const fail = { ok: false, action: act.type, error: err.message };
            executed.push(fail);
            stepResults.push(fail);
          }
        }

        const hasObservableOutput = stepResults.some(
          (r) => !r.ok || r.action === 'read_file' || r.action === 'list_files' || r.action === 'search_files' || r.action === 'run_command' || r.action === 'edit_file' || r.action?.startsWith('gmail_')
        );
        if (!hasObservableOutput) break;

        const feedbackLines = stepResults.map((r) => {
          if (!r.ok) return `[${r.action} ERROR]: ${r.error}`;
          if (r.action === 'gmail_list') {
            return `[gmail_list]:\n${JSON.stringify(r.emails || [], null, 2).slice(0, 10000)}`;
          }
          if (r.action === 'gmail_read') {
            return `[gmail_read ${r.email?.id || ''}]:\nFrom: ${r.email?.from}\nSubject: ${r.email?.subject}\nDate: ${r.email?.date}\n\n${r.email?.body || ''}`;
          }
          if (r.action === 'gmail_send') {
            return `[gmail_send]: Email sent to ${r.to} (Subject: ${r.subject})`;
          }
          if (r.action === 'gmail_reply') {
            return `[gmail_reply]: Replied to message ${r.id}`;
          }
          if (r.action === 'gmail_trash') {
            return `[gmail_trash]: Moved message ${r.id} to Trash`;
          }
          if (r.action === 'gmail_mark_read' || r.action === 'gmail_mark_unread' || r.action === 'gmail_star') {
            return `[${r.action}]: Updated message ${r.id}`;
          }
          if (r.action === 'read_file') return `[read_file ${r.path}]:\n${String(r.content || '').slice(0, 12000)}`;
          if (r.action === 'search_files') {
            const m = (r.matches || []).map((x) => `${x.path}:${x.line}: ${x.snippet}`).join('\n');
            return `[search_files "${r.query}"]:\n${m || '(no matches)'}`;
          }
          if (r.action === 'list_files') {
            const list = (r.entries || []).slice(0, 80).map((e) => `${e.type === 'dir' ? '[dir]' : '[file]'} ${e.name}`).join('\n');
            return `[list_files ${r.dir}]:\n${list}`;
          }
          if (r.action === 'run_command') {
            return `[run_command "${r.command}"]:\nstdout:\n${r.stdout || '(empty)'}${r.stderr ? `\nstderr:\n${r.stderr}` : ''}`;
          }
          return `[${r.action} ${r.path || ''}]: ok`;
        });

        conversationMessages = [
          ...conversationMessages,
          { role: 'assistant', content: result.rawText },
          { role: 'user', content: `Desktop action results:\n\n${feedbackLines.join('\n\n')}\n\nNow provide a clear, helpful explanation or continue if another action is needed.` }
        ];
      }

      const failedActions = executed.filter((r) => !r.ok);
      if (failedActions.length > 0 && !/error|failed|permission/i.test(finalCleanText || '')) {
        const errBlock = failedActions.map((r) => `- ${r.action}: ${r.error}`).join('\n');
        finalCleanText = `${finalCleanText ? finalCleanText + '\n\n' : ''}Some desktop actions failed:\n${errBlock}`;
      }

      if (!finalCleanText && executed.length) {
        finalCleanText = executed.map((r) => {
          if (!r.ok) return `Failed ${r.action}: ${r.error}`;
          if (r.action === 'write_file') return `Updated \`${r.path}\`.`;
          if (r.action === 'run_command') {
            const out = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
            return `Ran \`${r.command}\`${out ? `:\n\`\`\`bash\n${out.slice(0, 2000)}\n\`\`\`` : ' (completed with no output).'}`;
          }
          return `Completed ${r.action}.`;
        }).join('\n');
      }

      if (desktop) updateLearnedMemory(userEmail, lastUserText, body.chatTitle || '').catch(() => {});

      return sendJson(res, 200, {
        ok: true,
        text: finalCleanText || 'Could not complete the request. Try rephrasing or selecting a workspace folder.',
        modelDisplay: finalModelDisplay,
        credits: usageCheck.unlimited ? null : usageCheck.credits,
        unlimited: Boolean(usageCheck.unlimited),
        actions: source === 'web' ? [] : allActions,
        executed,
        needsFollowUp: source !== 'web' && allActions.some((a) => a.continue === true)
      });
    }

    if (pathname === '/api/auth/google-link' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const googleEmail = String(body.googleEmail || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Account email required.' });
      const user = await getUserRecord(email);
      if (!user) return sendJson(res, 404, { ok: false, error: 'Account not found.' });

      if (user.linkedGoogleEmail) {
        await rtdbRequest(`/google_links/${encodeEmailKey(user.linkedGoogleEmail)}`, 'DELETE');
      }
      if (googleEmail) {
        if (!googleEmail.includes('@')) return sendJson(res, 400, { ok: false, error: 'Enter a valid Google email.' });
        user.linkedGoogleEmail = googleEmail;
        await rtdbRequest(`/google_links/${encodeEmailKey(googleEmail)}`, 'PUT', {
          primaryEmail: email,
          googleEmail,
          linkedAt: Date.now()
        });
      } else {
        delete user.linkedGoogleEmail;
      }
      user.updatedAt = Date.now();
      await saveUserRecord(user);
      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user) });
    }

    if (pathname === '/api/auth/google-login' && req.method === 'POST') {
      const body = await readBody(req);
      const googleEmail = String(body.googleEmail || '').trim().toLowerCase();
      if (!googleEmail || !googleEmail.includes('@')) {
        return sendJson(res, 400, { ok: false, error: 'Enter your linked Google email.' });
      }
      const link = await rtdbRequest(`/google_links/${encodeEmailKey(googleEmail)}`);
      if (!link || !link.primaryEmail) {
        return sendJson(res, 403, { ok: false, error: 'This Google account is not linked. Sign in with email & password and set your Google account in Account Settings first.' });
      }
      const user = await getUserRecord(link.primaryEmail);
      if (!user) return sendJson(res, 404, { ok: false, error: 'Linked account not found.' });
      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user), isAdmin: isAdminUser(user.email, user) });
    }

    if (pathname === '/api/auth/redeem-login-code' && req.method === 'POST') {
      const body = await readBody(req);
      const code = String(body.code || '').replace(/\D/g, '');
      if (code.length !== 12) return sendJson(res, 400, { ok: false, error: 'Enter a valid 12-digit login code.' });
      const rec = await rtdbRequest(`/desktop_login_codes/${code}`);
      if (!rec || !rec.email) return sendJson(res, 404, { ok: false, error: 'Login code not found or already used.' });
      if (rec.expiresAt && Date.now() > Number(rec.expiresAt)) {
        await rtdbRequest(`/desktop_login_codes/${code}`, 'DELETE').catch(() => {});
        return sendJson(res, 400, { ok: false, error: 'Login code expired. Generate a new one on olcai.web.app.' });
      }
      await rtdbRequest(`/desktop_login_codes/${code}`, 'DELETE').catch(() => {});
      const user = await getUserRecord(rec.email);
      if (!user) return sendJson(res, 404, { ok: false, error: 'Account not found.' });
      const isUnlimited = Boolean(user?.isAdmin || user?.role === 'admin' || String(rec.email || '').toLowerCase() === 'bakipakilaki@gmail.com');
      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user), isAdmin: isUnlimited });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const action = body.action || 'login';

      if (!email || !email.includes('@')) {
        return sendJson(res, 400, { ok: false, error: 'Enter a valid email address.' });
      }
      if (!password || password.length < 4) {
        return sendJson(res, 400, { ok: false, error: 'Password must be at least 4 characters.' });
      }

      const passHash = sha256Hex(password);
      let user = await getUserRecord(email);

      if (email === ADMIN_EMAIL) {
        const expected = adminPassHash(user, desktop);
        if (passHash !== expected) {
          return sendJson(res, 401, { ok: false, error: 'Invalid admin password.' });
        }
        return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user), isAdmin: true, unlimited: true });
      }

      if (action === 'register') {
        if (user) return sendJson(res, 409, { ok: false, error: 'Account already exists. Sign in instead.' });
        user = {
          email,
          name: String(body.name || '').trim() || email.split('@')[0],
          role: 'user',
          tier: 'free',
          unlimited: false,
          passwordHash: passHash,
          expiresAt: null,
          isLifetime: false,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        await saveUserRecord(user);
        return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user), isAdmin: false, unlimited: false });
      }

      if (!user) {
        return sendJson(res, 404, { ok: false, error: 'No account found with this email. Switch to Create Account.' });
      } else if (user.passwordHash && user.passwordHash !== passHash) {
        return sendJson(res, 401, { ok: false, error: 'Incorrect password.' });
      } else if (!user.passwordHash) {
        user.passwordHash = passHash;
        await saveUserRecord(user);
      }

      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user), isAdmin: false, unlimited: user.tier === 'infinity' });
    }

    if (pathname === '/api/auth/change-password' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (!email || newPassword.length < 4) {
        return sendJson(res, 400, { ok: false, error: 'New password must be at least 4 characters.' });
      }
      const user = await getUserRecord(email);
      if (!user) return sendJson(res, 404, { ok: false, error: 'Account not found.' });
      if (user.passwordHash && user.passwordHash !== sha256Hex(currentPassword)) {
        return sendJson(res, 401, { ok: false, error: 'Current password is incorrect.' });
      }
      user.passwordHash = sha256Hex(newPassword);
      user.updatedAt = Date.now();
      await saveUserRecord(user);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/usage' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Email required' });
      const summary = await getUserUsageSummary(email);
      const memory = await getUserMemory(email);
      return sendJson(res, 200, { ok: true, usage: summary, memory });
    }

    if (pathname === '/api/memory/clear' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Email required' });
      const key = encodeEmailKey(email);
      const store = ensureLocalStore();
      if (store.memory) delete store.memory[email];
      saveLocalStore(store);
      await rtdbRequest(`/memory/${key}`, 'PUT', { notes: [], updatedAt: Date.now() });
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/chats/list' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Email required' });
      const key = encodeEmailKey(email);
      const remote = (await rtdbRequest(`/chats/${key}`)) || {};
      const chats = Object.values(remote).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return sendJson(res, 200, { ok: true, chats });
    }

    if (pathname === '/api/chats/save' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const chat = body.chat;
      if (!email || !chat?.id) return sendJson(res, 400, { ok: false, error: 'Email and chat required' });
      const key = encodeEmailKey(email);
      const cleanChat = {
        id: chat.id,
        title: String(chat.title || 'New chat').slice(0, 80),
        messages: (chat.messages || []).slice(-60),
        updatedAt: Date.now()
      };
      await rtdbRequest(`/chats/${key}/${chat.id}`, 'PUT', cleanChat);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/chats/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const chatId = String(body.chatId || '').trim();
      if (!email || !chatId) return sendJson(res, 400, { ok: false, error: 'Email and chatId required' });
      const key = encodeEmailKey(email);
      await rtdbRequest(`/chats/${key}/${encodeURIComponent(chatId)}`, 'DELETE');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/codes/generate' && req.method === 'POST') {
      const body = await readBody(req);
      const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
      const adminPassword = String(body.adminPassword || '');
      const adminRec = await getUserRecord(ADMIN_EMAIL);
      const expectedHash = adminPassHash(adminRec, desktop);
      if (adminEmail !== ADMIN_EMAIL || sha256Hex(adminPassword) !== expectedHash) {
        return sendJson(res, 403, { ok: false, error: 'Admin authentication required.' });
      }

      const count = Math.max(1, Number(body.count || 1));
      const codeType = body.type === 'credits' || Number(body.creditsAmount) > 0 ? 'credits' : 'tier';
      const creditsAmount = codeType === 'credits' ? Math.max(1, Math.round(Number(body.creditsAmount || 500))) : 0;
      const tier = ['pro', 'max', 'infinity'].includes(body.tier) ? body.tier : 'pro';
      const durationDays = body.durationDays === 'lifetime' ? null : Math.max(1, Number(body.durationDays || 30));

      const remoteCodes = (await rtdbRequest('/codes')) || {};
      const store = ensureLocalStore();
      const existingSet = new Set([...Object.keys(store.codes), ...Object.keys(remoteCodes)]);
      const created = [];
      const patchObj = {};

      for (let i = 0; i < count; i++) {
        const code = generate11CharCode(existingSet);
        existingSet.add(code);
        const rec = {
          code,
          type: codeType,
          creditsAmount,
          tier: codeType === 'credits' ? 'credits' : tier,
          durationDays,
          source: 'bytestore.web.app',
          status: 'unused',
          createdAt: Date.now(),
          redeemedBy: null,
          redeemedAt: null
        };
        store.codes[code] = rec;
        patchObj[code] = rec;
        created.push(code);
      }
      saveLocalStore(store);
      await rtdbRequest('/codes', 'PATCH', patchObj);
      return sendJson(res, 200, { ok: true, codes: created, textBlock: created.join('\n') });
    }

    if (pathname === '/api/codes/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return sendJson(res, 400, { ok: false, error: 'Code required' });
      const store = ensureLocalStore();
      if (store.codes[code]) {
        delete store.codes[code];
        saveLocalStore(store);
      }
      await rtdbRequest(`/codes/${encodeURIComponent(code)}`, 'DELETE');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/codes/redeem' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').trim().toUpperCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Sign in first to redeem a code.' });
      if (!/^[A-Z0-9]{11}$/.test(code)) {
        return sendJson(res, 400, { ok: false, error: 'Code must be exactly 11 letters and numbers.' });
      }

      const store = ensureLocalStore();
      const record = (await rtdbRequest(`/codes/${code}`)) || store.codes[code];
      if (!record) return sendJson(res, 404, { ok: false, error: 'Code not found. Purchase codes on bytestore.web.app.' });
      if (record.status !== 'unused') return sendJson(res, 409, { ok: false, error: 'This code has already been redeemed.' });

      const existingUser = (await getUserRecord(email)) || {
        email,
        name: email.split('@')[0],
        role: email === ADMIN_EMAIL ? 'admin' : 'user',
        tier: 'free',
        credits: 100,
        createdAt: Date.now()
      };
      if (record.type === 'credits' || Number(record.creditsAmount) > 0) {
        const addAmt = Math.max(1, Math.round(Number(record.creditsAmount || 0)));
        if (!isAdminUser(email, existingUser)) {
          existingUser.credits = Math.max(0, Number(existingUser.credits ?? 100)) + addAmt;
        }
      } else {
        const isLifetime = record.durationDays === null;
        existingUser.tier = isAdminUser(email, existingUser) ? 'infinity' : record.tier;
        existingUser.unlimited = existingUser.tier === 'infinity';
        existingUser.isLifetime = existingUser.unlimited ? true : isLifetime;
        existingUser.expiresAt = existingUser.isLifetime ? null : Date.now() + record.durationDays * 86400000;
        const tierBonus = existingUser.tier === 'max' ? 5000 : (existingUser.tier === 'pro' ? 1000 : 0);
        if (!existingUser.unlimited && tierBonus > 0) {
          existingUser.credits = Math.max(0, Number(existingUser.credits ?? 100)) + tierBonus;
        }
      }
      existingUser.redeemedCode = code;
      existingUser.updatedAt = Date.now();
      await saveUserRecord(existingUser);

      record.status = 'redeemed';
      record.redeemedBy = email;
      record.redeemedAt = Date.now();
      store.codes[code] = record;
      saveLocalStore(store);
      await rtdbRequest(`/codes/${code}`, 'PUT', record);

      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(existingUser), code: record });
    }

    if (pathname === '/api/admin/overview' && req.method === 'POST') {
      const body = await readBody(req);
      const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
      const adminPassword = String(body.adminPassword || '');
      const adminRec = await getUserRecord(ADMIN_EMAIL);
      const expectedHash = adminPassHash(adminRec, desktop);
      if (adminEmail !== ADMIN_EMAIL || sha256Hex(adminPassword) !== expectedHash) {
        return sendJson(res, 403, { ok: false, error: 'Admin authentication required.' });
      }
      const remoteUsers = (await rtdbRequest('/users')) || {};
      const remoteCodes = (await rtdbRequest('/codes')) || {};
      const store = ensureLocalStore();
      const mergedCodes = { ...store.codes, ...remoteCodes };
      const mergedUsers = Object.values({ ...store.users, ...remoteUsers }).map(sanitizeUserForClient);
      return sendJson(res, 200, {
        ok: true,
        users: mergedUsers,
        codes: Object.values(mergedCodes).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      });
    }

    if (pathname === '/api/admin/subscription' && req.method === 'POST') {
      const body = await readBody(req);
      const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
      const adminPassword = String(body.adminPassword || '');
      const adminRec = await getUserRecord(ADMIN_EMAIL);
      const expectedHash = adminPassHash(adminRec, desktop);
      if (adminEmail !== ADMIN_EMAIL || sha256Hex(adminPassword) !== expectedHash) {
        return sendJson(res, 403, { ok: false, error: 'Admin authentication required.' });
      }
      const targetEmail = String(body.targetEmail || '').trim().toLowerCase();
      if (!targetEmail) return sendJson(res, 400, { ok: false, error: 'Target email required.' });

      const user = (await getUserRecord(targetEmail)) || {
        email: targetEmail,
        name: targetEmail.split('@')[0],
        role: targetEmail === ADMIN_EMAIL ? 'admin' : 'user',
        createdAt: Date.now()
      };
      const tier = ['free', 'pro', 'max', 'infinity'].includes(body.tier) ? body.tier : 'free';
      const durationDays = body.durationDays === 'lifetime' ? null : Number(body.durationDays || 30);
      user.tier = targetEmail === ADMIN_EMAIL ? 'infinity' : tier;
      user.unlimited = user.tier === 'infinity';
      user.isLifetime = user.unlimited || (user.tier !== 'free' && durationDays === null);
      user.expiresAt = user.tier === 'free' || user.isLifetime ? null : Date.now() + durationDays * 86400000;
      user.updatedAt = Date.now();
      await saveUserRecord(user);

      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user) });
    }

    if (pathname === '/api/admin/credits' && req.method === 'POST') {
      const body = await readBody(req);
      const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
      const adminPassword = String(body.adminPassword || '');
      const adminRec = await getUserRecord(ADMIN_EMAIL);
      const expectedHash = adminPassHash(adminRec, desktop);
      if (adminEmail !== ADMIN_EMAIL || sha256Hex(adminPassword) !== expectedHash) {
        return sendJson(res, 403, { ok: false, error: 'Admin authentication required.' });
      }
      const targetEmail = String(body.targetEmail || '').trim().toLowerCase();
      if (!targetEmail) return sendJson(res, 400, { ok: false, error: 'Target email required.' });
      const user = (await getUserRecord(targetEmail)) || {
        email: targetEmail,
        name: targetEmail.split('@')[0],
        role: targetEmail === ADMIN_EMAIL ? 'admin' : 'user',
        tier: 'free',
        credits: 100,
        createdAt: Date.now()
      };
      const amount = Math.max(0, Math.round(Number(body.credits || 0)));
      if (!isAdminUser(targetEmail, user)) {
        user.credits = body.mode === 'set' ? amount : Math.max(0, Number(user.credits ?? 0)) + amount;
      }
      user.updatedAt = Date.now();
      await saveUserRecord(user);
      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(user) });
    }

    if (pathname === '/api/keys/list' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Email required' });
      const user = await getUserRecord(email);
      const isAdmin = isAdminUser(email, user);
      const allKeys = await getAllApiKeys();
      const mine = Object.values(allKeys)
        .filter((k) => k && k.ownerEmail === email)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return sendJson(res, 200, {
        ok: true,
        keys: mine,
        limit: isAdmin ? null : 5,
        unlimited: isAdmin,
        credits: isAdmin ? null : Math.max(0, Number(user?.credits ?? 100))
      });
    }

    if (pathname === '/api/keys/create' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Sign in first to create an API key.' });
      const user = await getUserRecord(email);
      const isAdmin = isAdminUser(email, user);
      const allKeys = await getAllApiKeys();
      const mine = Object.values(allKeys).filter((k) => k && k.ownerEmail === email);
      if (!isAdmin && mine.length >= 5) {
        return sendJson(res, 403, { ok: false, error: 'Regular users can create up to 5 API keys. Delete an existing key first.' });
      }
      const keyId = 'key_' + Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex');
      const secret = 'olc_live_' + crypto.randomBytes(20).toString('hex');
      const rec = {
        id: keyId,
        key: secret,
        prefix: secret.slice(0, 16) + '...',
        name: String(body.name || 'Website API Key').trim().slice(0, 60),
        model: String(body.model || 'all').trim(),
        ownerEmail: email,
        isAdminKey: isAdmin,
        usageCount: 0,
        createdAt: Date.now(),
        lastUsedAt: null
      };
      const store = ensureLocalStore();
      store.apiKeys[keyId] = rec;
      saveLocalStore(store);
      await rtdbRequest(`/api_keys/${keyId}`, 'PUT', rec);
      return sendJson(res, 200, { ok: true, apiKey: rec, limit: isAdmin ? null : 5 });
    }

    if (pathname === '/api/keys/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const keyId = String(body.keyId || '').trim();
      if (!email || !keyId) return sendJson(res, 400, { ok: false, error: 'Email and keyId required.' });
      const allKeys = await getAllApiKeys();
      const rec = allKeys[keyId];
      if (!rec) return sendJson(res, 404, { ok: false, error: 'API key not found.' });
      if (rec.ownerEmail !== email && email !== ADMIN_EMAIL) {
        return sendJson(res, 403, { ok: false, error: 'Not authorized to delete this key.' });
      }
      const store = ensureLocalStore();
      delete store.apiKeys[keyId];
      saveLocalStore(store);
      await rtdbRequest(`/api_keys/${encodeURIComponent(keyId)}`, 'DELETE');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/keys/create' && req.method === 'POST') {
      const body = await readBody(req);
      const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
      const adminPassword = String(body.adminPassword || '');
      const adminRec = await getUserRecord(ADMIN_EMAIL);
      const expectedHash = adminPassHash(adminRec, desktop);
      if (adminEmail !== ADMIN_EMAIL || sha256Hex(adminPassword) !== expectedHash) {
        return sendJson(res, 403, { ok: false, error: 'Admin authentication required.' });
      }
      const targetEmail = String(body.targetEmail || ADMIN_EMAIL).trim().toLowerCase();
      const keyId = 'key_' + Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex');
      const secret = 'olc_live_' + crypto.randomBytes(20).toString('hex');
      const rec = {
        id: keyId,
        key: secret,
        prefix: secret.slice(0, 16) + '...',
        name: String(body.name || 'OLC Model API Key').trim().slice(0, 60),
        model: String(body.model || 'all').trim(),
        ownerEmail: targetEmail,
        isAdminKey: targetEmail === ADMIN_EMAIL,
        usageCount: 0,
        createdAt: Date.now(),
        lastUsedAt: null
      };
      const store = ensureLocalStore();
      store.apiKeys[keyId] = rec;
      saveLocalStore(store);
      await rtdbRequest(`/api_keys/${keyId}`, 'PUT', rec);
      return sendJson(res, 200, { ok: true, apiKey: rec });
    }

    if ((pathname === '/v1/chat/completions' || pathname === '/api/v1/chat') && req.method === 'POST') {
      const body = await readBody(req);
      const authHeader = req.headers['authorization'] || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const apiKeyStr = bearer || req.headers['x-api-key'] || body.apiKey || '';
      if (!apiKeyStr) {
        return sendJson(res, 401, { ok: false, error: 'Missing API key. Pass Authorization: Bearer olc_live_...' });
      }
      const allKeys = await getAllApiKeys();
      const keyRec = Object.values(allKeys).find((k) => k && k.key === apiKeyStr);
      if (!keyRec) {
        return sendJson(res, 401, { ok: false, error: 'Invalid or revoked OLC API key.' });
      }

      const creditCheck = await deductCredits(keyRec.ownerEmail, 1);
      if (!creditCheck.allowed) {
        return sendJson(res, 402, { ok: false, error: creditCheck.error });
      }

      const rawModel = String(body.model || keyRec.model || 'olc-smart-standard');
      const modelId = rawModel === 'all' ? 'olc-smart-standard' : rawModel;
      const messages = Array.isArray(body.messages) && body.messages.length
        ? body.messages
        : [{ role: 'user', content: String(body.prompt || 'Hello') }];

      const result = await runModelWithFallback(modelId, {
        messages,
        mode: body.mode || 'chat',
        screenSize: null,
        cwd: null,
        source: 'web',
        memoryNotes: [],
        recentChats: [],
        language: body.language || null,
        imageAttachments: [],
        customKeys: body.customKeys || {}
      });

      keyRec.usageCount = (keyRec.usageCount || 0) + 1;
      keyRec.lastUsedAt = Date.now();
      const store = ensureLocalStore();
      store.apiKeys[keyRec.id] = keyRec;
      saveLocalStore(store);
      rtdbRequest(`/api_keys/${keyRec.id}`, 'PUT', keyRec).catch(() => {});

      return sendJson(res, 200, {
        ok: true,
        id: 'chatcmpl_' + Date.now().toString(36),
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: modelId,
        text: result.rawText,
        modelDisplay: result.modelDisplay,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: result.rawText },
            finish_reason: 'stop'
          }
        ],
        olc: {
          creditsRemaining: creditCheck.unlimited ? null : creditCheck.credits,
          unlimited: Boolean(creditCheck.unlimited)
        }
      });
    }

    if (pathname === '/api/gmail/connect' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const gmailEmail = String(body.gmailEmail || email).trim().toLowerCase();
      const accessToken = String(body.accessToken || '').trim();
      const appPassword = String(body.appPassword || '').trim();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Account email required.' });
      if (!gmailEmail || (!accessToken && !appPassword)) {
        return sendJson(res, 400, { ok: false, error: 'Provide Gmail OAuth token or Gmail App Password.' });
      }
      const creds = {
        gmailEmail,
        accessToken: accessToken || null,
        appPassword: appPassword || null,
        connectedAt: Date.now()
      };
      // Verify credentials before saving
      await gmailHelper.listEmails(creds, '', 1);
      const store = ensureLocalStore();
      store.gmail[email] = creds;
      saveLocalStore(store);
      return sendJson(res, 200, { ok: true, gmailEmail, method: accessToken ? 'oauth' : 'app_password' });
    }

    if (pathname === '/api/gmail/status' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Email required.' });
      const creds = await getGmailCreds(email);
      return sendJson(res, 200, {
        ok: true,
        connected: Boolean(creds),
        gmailEmail: creds?.gmailEmail || null,
        method: creds?.accessToken ? 'oauth' : (creds?.appPassword ? 'app_password' : null)
      });
    }

    if (pathname === '/api/gmail/disconnect' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { ok: false, error: 'Email required.' });
      const store = ensureLocalStore();
      delete store.gmail[email];
      saveLocalStore(store);
      await rtdbRequest(`/gmail/${encodeEmailKey(email)}`, 'DELETE');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/gmail/list' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const creds = await getGmailCreds(email);
      if (!creds) return sendJson(res, 400, { ok: false, error: 'Gmail is not connected.' });
      const emails = await gmailHelper.listEmails(creds, body.query || '', body.maxResults || 12);
      return sendJson(res, 200, { ok: true, emails });
    }

    if (pathname === '/api/gmail/read' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const creds = await getGmailCreds(email);
      if (!creds) return sendJson(res, 400, { ok: false, error: 'Gmail is not connected.' });
      const msg = await gmailHelper.readEmail(creds, body.id);
      return sendJson(res, 200, { ok: true, message: msg });
    }

    if (pathname === '/api/gmail/send' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const creds = await getGmailCreds(email);
      if (!creds) return sendJson(res, 400, { ok: false, error: 'Gmail is not connected.' });
      const sent = await gmailHelper.sendEmail(creds, { to: body.to, subject: body.subject, body: body.body });
      return sendJson(res, 200, { ok: true, sent });
    }

    if (pathname === '/api/gmail/reply' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const creds = await getGmailCreds(email);
      if (!creds) return sendJson(res, 400, { ok: false, error: 'Gmail is not connected.' });
      const sent = await gmailHelper.replyEmail(creds, { messageId: body.id, body: body.body });
      return sendJson(res, 200, { ok: true, sent });
    }

    if (pathname === '/api/gmail/trash' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const creds = await getGmailCreds(email);
      if (!creds) return sendJson(res, 400, { ok: false, error: 'Gmail is not connected.' });
      const out = await gmailHelper.trashEmail(creds, body.id);
      return sendJson(res, 200, { ok: true, out });
    }

    if (pathname === '/api/gmail/mark' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const creds = await getGmailCreds(email);
      if (!creds) return sendJson(res, 400, { ok: false, error: 'Gmail is not connected.' });
      const out = await gmailHelper.markEmail(creds, body.id, { read: body.read, starred: body.starred });
      return sendJson(res, 200, { ok: true, out });
    }

    if (pathname.startsWith('/downloads/') && req.method === 'GET') {
      const fileName = decodeURIComponent(pathname.replace('/downloads/', ''));
      const safeName = path.basename(fileName);
      const fullPath = path.join(DIST_DIR, safeName);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${safeName}"`
        });
        return fs.createReadStream(fullPath).pipe(res);
      }
      return sendJson(res, 404, { ok: false, error: 'Installer not built yet.' });
    }

    if (req.method === 'GET') {
      let rel = pathname === '/' ? '/index.html' : pathname;
      rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(WEB_DIR, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(WEB_DIR, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || 'Server error' });
  }
});

const ready = new Promise((resolve, reject) => {
  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE' && LOCAL_TOKEN && !server.listening) return server.listen(0, HOST);
    console.error(err?.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the old OLC server first.` : err);
    reject(err);
    if (!LOCAL_TOKEN) process.exit(1);
  });
  server.on('listening', () => {
    const { port } = server.address();
    console.log(`OLC AI server running on http://${HOST}:${port}`);
    resolve(port);
  });
});
server.listen(PORT, HOST);

module.exports = { ready };
