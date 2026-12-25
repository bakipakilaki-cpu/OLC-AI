(() => {
  const ADMIN_EMAIL = 'bakipakilaki@gmail.com';
  const DEFAULT_ADMIN_PASS_SHA256 = '9500b7953f30f904b79edb7d1eb786294124e40b86300da076abc1ab5daa866d';
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const RTDB_BASE = 'https://olc-ai-desktop-default-rtdb.europe-west1.firebasedatabase.app/olc_ai';
  const FIREBASE_CONFIG = {
    projectId: 'olc-ai-desktop',
    appId: '1:368541444239:web:297d9ba5960b4c5718e8fa',
    databaseURL: 'https://olc-ai-desktop-default-rtdb.europe-west1.firebasedatabase.app',
    storageBucket: 'olc-ai-desktop.firebasestorage.app',
    apiKey: 'AIzaSyD6wtXr12RsJlRE805lksqTqJnaYcqUK6U',
    authDomain: 'olc-ai-desktop.firebaseapp.com',
    messagingSenderId: '368541444239'
  };
  const TIER_LIMITS = { free: 25, pro: 400, max: 2500, infinity: Infinity };
  const TWENTY_FIVE_MIN_MS = 25 * 60 * 1000;

  const state = {
    bridgeUrl: localStorage.getItem('olc_bridge_url') || 'https://popovici-hp-notebook.tail4bd92c.ts.net',
    bridgeOnline: false,
    mode: 'auto',
    chats: [],
    activeChatId: null,
    attachments: [],
    memoryNotes: [],
    user: JSON.parse(localStorage.getItem('olc_user') || sessionStorage.getItem('olc_user') || 'null'),
    isAdmin: (localStorage.getItem('olc_is_admin') || sessionStorage.getItem('olc_is_admin')) === '1',
    adminPassSession: sessionStorage.getItem('olc_admin_pass') || '',
    deferredInstallPrompt: null,
    installers: [],
    voiceController: null,
    reminderTimer: null,
    authMode: 'login',
    remoteMode: false,
    remoteDevices: {},
    selectedRemoteDeviceId: null,
    remoteBrowseDir: null,
    remoteParentDir: null,
    remoteEntries: [],
    remoteAttachments: [],
    remoteChats: {},
    remotePollTimer: null,
    isGenerating: false,
    webAborted: false,
    activeRunToken: 0,
    pendingQueue: [],
    rtGenerating: false,
    rtAborted: false,
    rtRunToken: 0,
    rtPendingQueue: [],
    webSearch: false,
    persona: 'default'
  };

  const PERSONA_PROMPTS = {
    default: '',
    concise: 'Be ultra-concise and direct. Give only the key answer or code.',
    reviewer: 'Act as a strict senior software engineer reviewing code for bugs, edge cases, and security.',
    teacher: 'Explain step-by-step clearly like a patient teacher with simple examples.',
    translator: 'Focus on natural, accurate multilingual translation and preserve formatting.'
  };

  function syncWebModelAccess() {
    ['wsModelSelect', 'rtModelSelect'].forEach((id) => {
      const sel = document.getElementById(id);
      if (!sel) return;
      Array.from(sel.options).forEach((opt) => {
        if (!opt.dataset.baseLabel) opt.dataset.baseLabel = opt.textContent;
        opt.disabled = false;
        opt.textContent = opt.dataset.baseLabel;
      });
    });
  }

  function encodeEmailKey(email) {
    return String(email || '').trim().toLowerCase().replace(/\./g, ',').replace(/[#$\[\]/]/g, '_');
  }

  function isUnlimitedUser(user) {
    const e = String(user?.email || '').trim().toLowerCase();
    return e === ADMIN_EMAIL || user?.role === 'admin' || user?.tier === 'infinity' || Boolean(user?.unlimited);
  }

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function rtdb(subPath, method = 'GET', body = null) {
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (body !== null) opts.body = JSON.stringify(body);
    const r = await fetch(`${RTDB_BASE}${subPath}.json`, opts);
    if (!r.ok) throw new Error(`Database error (${r.status})`);
    return r.json();
  }

  function detectOS() {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('android')) return { id: 'android', name: 'Android', shortcut: 'PWA' };
    if (ua.includes('mac')) return { id: 'mac', name: 'macOS', shortcut: 'Cmd + Shift + S' };
    if (ua.includes('win')) return { id: 'win', name: 'Windows', shortcut: 'Win + Shift + S' };
    return { id: 'linux', name: 'Linux', shortcut: 'Win + Shift + S' };
  }

  const osInfo = detectOS();

  function applyOSHints() {
    const nameEl = document.getElementById('detectedOsName');
    const heroKbd = document.getElementById('heroShortcutKbd');
    if (nameEl) nameEl.textContent = osInfo.name;
    if (heroKbd) heroKbd.textContent = osInfo.shortcut;
    document.querySelectorAll('.download-card').forEach((card) => {
      if (card.dataset.os === osInfo.id) card.classList.add('recommended');
    });
  }

  const HASH_TO_TAB = {
    '#chat': 'workspace',
    '#remote': 'remote',
    '#downloads': 'downloads',
    '#account': 'account',
    '#admin': 'admin'
  };
  const TAB_TO_HASH = {
    workspace: '#chat',
    remote: '#remote',
    downloads: '#downloads',
    account: '#account',
    admin: '#admin'
  };

  function switchTab(tabId, skipHash = false) {
    if (tabId === 'admin' && !state.isAdmin) tabId = 'workspace';
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tabId}`));
    if (!skipHash && TAB_TO_HASH[tabId] && window.location.hash !== TAB_TO_HASH[tabId] && !window.location.hash.startsWith('#share/')) {
      history.replaceState(null, '', TAB_TO_HASH[tabId]);
    }
    if (tabId === 'account') refreshAccountView();
    if (tabId === 'admin' && state.isAdmin) refreshAdminLedger();
    if (tabId === 'remote') {
      renderRemoteTab();
      refreshRemoteStatus();
    }
  }

  async function openSharedChatIfPresent() {
    const h = window.location.hash || '';
    if (!h.startsWith('#share/')) {
      document.getElementById('sharedChatView')?.classList.add('hidden');
      return false;
    }
    const shareId = decodeURIComponent(h.slice('#share/'.length)).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!shareId) return false;
    document.getElementById('authGate')?.classList.add('hidden');
    document.getElementById('mainAppShell')?.classList.add('hidden');
    const view = document.getElementById('sharedChatView');
    const titleEl = document.getElementById('sharedChatTitle');
    const feed = document.getElementById('sharedChatFeed');
    view?.classList.remove('hidden');
    if (feed) feed.innerHTML = '<div class="muted-text" style="padding:12px;">Loading shared chat...</div>';
    try {
      const data = await rtdb(`/shared_chats/${shareId}`);
      if (!data || !Array.isArray(data.messages)) throw new Error('Shared chat not found.');
      state.activeSharedChat = data;
      if (titleEl) titleEl.textContent = data.title || 'Shared OLC Chat';
      if (feed) {
        feed.innerHTML = '';
        data.messages.forEach((m) => {
          const row = document.createElement('div');
          row.className = 'gpt-msg ' + (m.role === 'user' ? 'user' : 'assistant');
          const box = document.createElement('div');
          box.className = m.role === 'user' ? 'gpt-user-bubble' : 'gpt-assistant-body';
          if (m.role === 'assistant') {
            const meta = document.createElement('div');
            meta.className = 'gpt-assistant-meta';
            meta.textContent = m.modelDisplay || 'OLC';
            box.appendChild(meta);
            renderRichContent(box, m.content || '');
          } else {
            box.textContent = m.content || '';
          }
          row.appendChild(box);
          feed.appendChild(row);
        });
      }
    } catch (err) {
      if (feed) feed.innerHTML = `<div class="muted-text" style="padding:12px;">${err.message || 'Shared chat not found.'}</div>`;
    }
    return true;
  }

  function applyRouteFromHash() {
    const h = window.location.hash || '';
    if (h.startsWith('#share/')) {
      openSharedChatIfPresent();
      return;
    }
    document.getElementById('sharedChatView')?.classList.add('hidden');
    const mapped = HASH_TO_TAB[h];
    if (mapped && state.user) {
      switchTab(mapped, true);
    }
  }

  function gen11Char(existingSet) {
    const arr = new Uint8Array(11);
    crypto.getRandomValues(arr);
    let out = '';
    for (let i = 0; i < 11; i++) out += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
    return existingSet.has(out) ? gen11Char(existingSet) : out;
  }

  async function checkDatabaseAndBridge() {
    const pill = document.getElementById('dbStatusPill');
    const txt = document.getElementById('dbStatusText');
    try {
      await rtdb('/health');
      pill?.classList.add('online');
      if (txt) txt.textContent = 'Database Live';
    } catch (_) {
      if (txt) txt.textContent = 'Database Offline';
    }

    try {
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 1400);
      const r = await fetch(`${state.bridgeUrl}/api/health`, { signal: ctrl.signal });
      const j = await r.json();
      if (r.ok && j.ok) {
        state.bridgeOnline = true;
        if (Array.isArray(j.installers)) state.installers = j.installers;
      }
    } catch (_) {
      state.bridgeOnline = false;
    }
  }

  async function loadUserChatsAndMemory() {
    if (!state.user?.email) return;
    const key = encodeEmailKey(state.user.email);
    try {
      const remoteChats = (await rtdb(`/chats/${key}`)) || {};
      state.chats = Object.values(remoteChats).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      if (state.chats.length) state.activeChatId = state.chats[0].id;
    } catch (_) {}
    try {
      const mem = await rtdb(`/memory/${key}`);
      state.memoryNotes = Array.isArray(mem?.notes) ? mem.notes : [];
    } catch (_) {
      state.memoryNotes = [];
    }
    try {
      const pendingFork = sessionStorage.getItem('olc_pending_fork');
      if (pendingFork) {
        sessionStorage.removeItem('olc_pending_fork');
        const data = JSON.parse(pendingFork);
        const forked = {
          id: 'wc_' + Date.now(),
          title: `${data.title || 'Shared Chat'} (Fork)`,
          messages: [...(data.messages || [])],
          updatedAt: Date.now()
        };
        state.chats.unshift(forked);
        state.activeChatId = forked.id;
        await saveChatToDatabase(forked);
      }
    } catch (_) {}
    renderWebChatList();
    renderWebMessages();
  }

  async function saveChatToDatabase(chat) {
    if (!state.user?.email || !chat?.id) return;
    const key = encodeEmailKey(state.user.email);
    const clean = {
      id: chat.id,
      title: String(chat.title || 'New chat').slice(0, 80),
      messages: (chat.messages || []).slice(-60),
      updatedAt: Date.now()
    };
    try {
      await rtdb(`/chats/${key}/${chat.id}`, 'PUT', clean);
    } catch (_) {}
  }

  async function learnFromMessage(userPrompt) {
    if (!state.user?.email || !userPrompt || userPrompt.length < 18) return;
    if (!/\b(my |i use |i prefer |i am |remember |always |never |project |stack |favorite |call me )\b/i.test(userPrompt)) return;
    const snippet = userPrompt.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (state.memoryNotes.includes(snippet)) return;
    state.memoryNotes = [...state.memoryNotes.slice(-14), snippet];
    const key = encodeEmailKey(state.user.email);
    try {
      await rtdb(`/memory/${key}`, 'PUT', { notes: state.memoryNotes, updatedAt: Date.now() });
    } catch (_) {}
  }

  function getActiveChat() {
    let chat = state.chats.find((c) => c.id === state.activeChatId);
    if (!chat) {
      chat = { id: 'wc_' + Date.now(), title: 'New chat', messages: [], updatedAt: Date.now() };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
      renderWebChatList();
    }
    return chat;
  }

  async function deleteWebChat(chatId) {
    if (!chatId) return;
    state.chats = state.chats.filter((c) => c.id !== chatId);
    if (state.activeChatId === chatId) {
      if (!state.chats.length) {
        state.chats.push({ id: 'wc_' + Date.now(), title: 'New chat', messages: [], updatedAt: Date.now() });
      }
      state.activeChatId = state.chats[0].id;
    }
    try {
      const pendingFork = sessionStorage.getItem('olc_pending_fork');
      if (pendingFork) {
        sessionStorage.removeItem('olc_pending_fork');
        const data = JSON.parse(pendingFork);
        const forked = {
          id: 'wc_' + Date.now(),
          title: `${data.title || 'Shared Chat'} (Fork)`,
          messages: [...(data.messages || [])],
          updatedAt: Date.now()
        };
        state.chats.unshift(forked);
        state.activeChatId = forked.id;
        await saveChatToDatabase(forked);
      }
    } catch (_) {}
    renderWebChatList();
    renderWebMessages();
    if (state.user?.email) {
      try {
        const key = encodeEmailKey(state.user.email);
        await rtdb(`/chats/${key}/${encodeURIComponent(chatId)}`, 'DELETE');
      } catch (_) {}
    }
  }

  function renderWebChatList() {
    const list = document.getElementById('webChatList');
    if (!list) return;
    const q = (document.getElementById('webChatSearch')?.value || '').trim().toLowerCase();
    list.innerHTML = '';
    const sorted = [...state.chats].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
    sorted.filter((c) => !q || String(c.title || '').toLowerCase().includes(q) || (c.messages || []).some((m) => String(m.content || '').toLowerCase().includes(q))).forEach((c) => {
      const row = document.createElement('div');
      row.className = 'gpt-recent-row' + (c.id === state.activeChatId ? ' active' : '');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gpt-recent-btn' + (c.id === state.activeChatId ? ' active' : '');
      btn.textContent = (c.pinned ? '📌 ' : '') + (c.title || 'New chat');
      btn.onclick = () => {
        state.activeChatId = c.id;
        renderWebMessages();
        renderWebChatList();
      };

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'gpt-recent-pin' + (c.pinned ? ' pinned' : '');
      pinBtn.title = c.pinned ? 'Unpin chat' : 'Pin chat';
      pinBtn.textContent = '📌';
      pinBtn.onclick = (e) => {
        e.stopPropagation();
        c.pinned = !c.pinned;
        saveChatToDatabase(c);
        renderWebChatList();
      };

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'gpt-recent-delete';
      delBtn.title = 'Delete chat';
      delBtn.textContent = '×';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        deleteWebChat(c.id);
      };

      row.appendChild(btn);
      row.appendChild(pinBtn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
  }

  let currentPreviewHtml = '';

  function openHtmlPreview(htmlCode) {
    currentPreviewHtml = htmlCode;
    const modal = document.getElementById('htmlPreviewModal');
    const frame = document.getElementById('htmlPreviewFrame');
    const status = document.getElementById('publishStatusLine');
    if (status) status.textContent = '';
    if (frame) frame.srcdoc = htmlCode;
    modal?.classList.remove('hidden');
  }

  function buildClientPdfBlob(title, bodyText) {
    const esc = (s) => String(s || '').replace(/[^\x20-\x7E]/g, ' ').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const lines = [];
    for (const raw of String(bodyText || '').split(/\r?\n/)) {
      if (!raw.trim()) { lines.push(''); continue; }
      let cur = '';
      for (const w of raw.split(/\s+/)) {
        if ((cur + ' ' + w).trim().length > 86) { if (cur) lines.push(cur); cur = w; }
        else cur = cur ? `${cur} ${w}` : w;
      }
      if (cur) lines.push(cur);
    }
    const pages = [];
    for (let i = 0; i < Math.max(1, lines.length); i += 44) pages.push(lines.slice(i, i + 44));
    const objs = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
    const pageIds = [];
    pages.forEach((pLines, idx) => {
      const cmds = ['BT'];
      if (idx === 0 && title) cmds.push(`/F2 16 Tf 50 760 Td (${esc(title)}) Tj /F1 11 Tf 0 -28 Td`);
      else cmds.push('/F1 11 Tf 50 760 Td');
      pLines.forEach((l) => cmds.push(`(${esc(l)}) Tj 0 -15 Td`));
      cmds.push('ET');
      const st = cmds.join('\n');
      const cid = objs.push(`<< /Length ${st.length} >>\nstream\n${st}\nendstream`);
      const pid = objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`);
      pageIds.push(pid);
    });
    objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    let pdf = '%PDF-1.4\n';
    const offs = [0];
    objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) pdf += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Blob([pdf], { type: 'application/pdf' });
  }

  function downloadGeneratedFile(filename, content) {
    const cleanName = String(filename || 'olc-file.txt').split('/').pop() || 'olc-file.txt';
    const blob = cleanName.toLowerCase().endsWith('.pdf')
      ? buildClientPdfBlob(cleanName.replace(/\.pdf$/i, ''), content)
      : new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function inferFilenameFromLang(lang, code) {
    const m = String(lang || '').match(/path=["']?([^"'\s]+)["']?/i);
    if (m) return m[1];
    const l = String(lang || '').toLowerCase().trim();
    const extMap = { python: 'main.py', py: 'main.py', javascript: 'app.js', js: 'app.js', typescript: 'main.ts', ts: 'main.ts', html: 'index.html', css: 'styles.css', java: 'Main.java', cpp: 'main.cpp', c: 'main.c', json: 'data.json', csv: 'data.csv', svg: 'graphic.svg', markdown: 'document.md', md: 'document.md', bash: 'script.sh', sh: 'script.sh', sql: 'query.sql' };
    if (extMap[l]) return extMap[l];
    if (/^\s*<!doctype|^\s*<html/i.test(code)) return 'index.html';
    return 'file.txt';
  }

  function renderRichContent(container, text) {
    const parts = String(text || '').split(/(```[\s\S]*?```)/g);
    parts.forEach((part) => {
      if (part.startsWith('```') && part.endsWith('```')) {
        const inner = part.slice(3, -3);
        const nl = inner.indexOf('\n');
        const lang = nl > -1 ? inner.slice(0, nl).trim() || 'code' : 'code';
        const code = nl > -1 ? inner.slice(nl + 1) : inner;
        const fileName = inferFilenameFromLang(lang, code);

        const wrap = document.createElement('div');
        wrap.className = 'gpt-code-wrap';
        const head = document.createElement('div');
        head.className = 'gpt-code-head';
        const langSpan = document.createElement('span');
        langSpan.textContent = lang.startsWith('olc-file') ? `📄 ${fileName}` : lang;

        const btnGroup = document.createElement('div');
        btnGroup.style.display = 'flex';
        btnGroup.style.gap = '10px';
        if (lang.toLowerCase() === 'html' || fileName.endsWith('.html') || /^\s*<!doctype|^\s*<html/i.test(code)) {
          const prevBtn = document.createElement('button');
          prevBtn.textContent = 'Preview & Publish';
          prevBtn.onclick = () => openHtmlPreview(code);
          btnGroup.appendChild(prevBtn);
        }
        const dlBtn = document.createElement('button');
        dlBtn.textContent = `Download ${fileName}`;
        dlBtn.onclick = () => downloadGeneratedFile(fileName, code);
        btnGroup.appendChild(dlBtn);

        const copyBtn = document.createElement('button');
        copyBtn.textContent = 'Copy';
        copyBtn.onclick = () => navigator.clipboard?.writeText(code);
        btnGroup.appendChild(copyBtn);

        head.appendChild(langSpan);
        head.appendChild(btnGroup);

        const pre = document.createElement('pre');
        pre.textContent = code;
        wrap.appendChild(head);
        wrap.appendChild(pre);
        container.appendChild(wrap);
      } else if (part.trim()) {
        const div = document.createElement('div');
        div.className = 'gpt-text';
        div.textContent = part.trim();
        container.appendChild(div);
      }
    });
  }

  function renderWebMessages() {
    const feed = document.getElementById('chatFeed');
    const welcome = document.getElementById('webWelcome');
    if (!feed || !welcome) return;

    const chat = state.chats.find((c) => c.id === state.activeChatId);
    Array.from(feed.querySelectorAll('.gpt-turn')).forEach((el) => el.remove());
    const heading = document.getElementById('webChatHeading');
    if (heading) heading.textContent = chat?.title || 'New chat';

    if (!chat || !chat.messages.length) {
      welcome.classList.remove('hidden');
      return;
    }
    welcome.classList.add('hidden');

    chat.messages.forEach((m, msgIdx) => {
      const turn = document.createElement('div');
      turn.className = `gpt-turn ${m.role}`;
      if (m.role === 'user') {
        const bubble = document.createElement('div');
        bubble.className = 'gpt-user-bubble';
        bubble.textContent = m.content;
        turn.appendChild(bubble);
      } else {
        const row = document.createElement('div');
        row.className = 'gpt-assistant-row';
        const avatar = document.createElement('div');
        avatar.className = 'gpt-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        const col = document.createElement('div');
        col.className = 'gpt-assistant-col';
        const meta = document.createElement('div');
        meta.className = 'gpt-meta';
        meta.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
        const metaLbl = document.createElement('span');
        metaLbl.textContent = m.modelDisplay || 'OLC';
        meta.appendChild(metaLbl);
        if (m.durationMs) {
          const took = document.createElement('small');
          took.textContent = `${(m.durationMs / 1000).toFixed(1)} s`;
          meta.appendChild(took);
        }
        if (m.execSummary) {
          const badge = document.createElement('span');
          badge.className = 'exec-badge';
          badge.style.fontSize = '11px';
          badge.style.color = '#4ade80';
          badge.textContent = m.execSummary;
          meta.appendChild(badge);
        }
        const actionsRight = document.createElement('div');
        actionsRight.style.cssText = 'margin-left:auto;display:flex;gap:6px;align-items:center;';
        if (msgIdx === chat.messages.length - 1 && m.content && m.content !== 'Thinking...') {
          const retryBtn = document.createElement('button');
          retryBtn.className = 'copy-msg-btn';
          retryBtn.textContent = 'Retry';
          retryBtn.style.cssText = 'background:transparent;border:1px solid rgba(255,255,255,0.14);color:#9ca3af;border-radius:6px;padding:2px 8px;font-size:11px;cursor:pointer;';
          retryBtn.onclick = () => {
            const prevUser = [...chat.messages].slice(0, msgIdx).reverse().find((x) => x.role === 'user');
            if (!prevUser) return;
            chat.messages.splice(msgIdx, 1);
            handleWebSend(prevUser.content);
          };
          actionsRight.appendChild(retryBtn);
        }
        const copyReplyBtn = document.createElement('button');
        copyReplyBtn.className = 'copy-msg-btn';
        copyReplyBtn.textContent = 'Copy';
        copyReplyBtn.style.cssText = 'background:transparent;border:1px solid rgba(255,255,255,0.14);color:#9ca3af;border-radius:6px;padding:2px 8px;font-size:11px;cursor:pointer;';
        copyReplyBtn.onclick = () => {
          navigator.clipboard?.writeText(m.content || '');
          copyReplyBtn.textContent = 'Copied!';
          setTimeout(() => { copyReplyBtn.textContent = 'Copy'; }, 1400);
        };
        actionsRight.appendChild(copyReplyBtn);
        if (m.content && m.content !== 'Thinking...') {
          const reportBtn = document.createElement('button');
          reportBtn.type = 'button';
          reportBtn.className = 'copy-msg-btn';
          reportBtn.textContent = 'Report';
          reportBtn.onclick = () => openReportDialog(m);
          actionsRight.appendChild(reportBtn);
        }
        meta.appendChild(actionsRight);
        col.appendChild(meta);
        renderRichContent(col, m.content);
        if (msgIdx === chat.messages.length - 1 && m.content && m.content !== 'Thinking...' && m.content !== 'Stopped by user.') {
          const fWrap = document.createElement('div');
          fWrap.className = 'followup-chips';
          ['Explain simpler', 'Give an example', 'Next steps'].forEach((qText) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'followup-chip';
            chip.textContent = qText;
            chip.onclick = () => handleWebSend(qText);
            fWrap.appendChild(chip);
          });
          col.appendChild(fWrap);
        }
        if (m.imageDataUrl) {
          const card = document.createElement('div');
          card.className = 'generated-photo-card';
          const img = document.createElement('img');
          img.className = 'generated-photo-img';
          img.src = m.imageDataUrl;
          img.alt = 'Generated photo';
          const foot = document.createElement('div');
          foot.className = 'generated-photo-foot';
          const lbl = document.createElement('span');
          lbl.textContent = 'AI Generated Photo';
          const dl = document.createElement('a');
          dl.className = 'photo-download-btn';
          dl.href = m.imageDataUrl;
          dl.download = `olc-photo-${Date.now()}.png`;
          dl.target = '_blank';
          dl.textContent = 'Download';
          foot.appendChild(lbl);
          foot.appendChild(dl);
          card.appendChild(img);
          card.appendChild(foot);
          col.appendChild(card);
        }
        row.appendChild(avatar);
        row.appendChild(col);
        turn.appendChild(row);
      }
      feed.appendChild(turn);
    });
    feed.scrollTop = feed.scrollHeight;
  }

  let reportedMessage = null;

  function openReportDialog(message) {
    reportedMessage = message;
    document.getElementById('reportFeedback').textContent = '';
    document.getElementById('reportSendBtn').disabled = false;
    document.getElementById('reportDialog').showModal();
  }

  async function sendReport() {
    const fb = document.getElementById('reportFeedback');
    const btn = document.getElementById('reportSendBtn');
    const id = 'rep_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    btn.disabled = true;
    try {
      await rtdb(`/reports/${id}`, 'PUT', {
        id,
        reason: document.getElementById('reportReason').value,
        details: document.getElementById('reportDetails').value.trim().slice(0, 500),
        content: String(reportedMessage?.content || '').slice(0, 4000),
        imageUrl: /^https:/.test(reportedMessage?.imageDataUrl || '') ? reportedMessage.imageDataUrl : null,
        modelDisplay: reportedMessage?.modelDisplay || 'OLC',
        createdAt: Date.now()
      });
      document.getElementById('reportDetails').value = '';
      fb.textContent = 'Report sent. Thank you.';
      fb.className = 'feedback-line ok';
      setTimeout(() => document.getElementById('reportDialog').close(), 1200);
    } catch (_) {
      fb.textContent = 'The report was not sent. Check your connection and try again.';
      fb.className = 'feedback-line err';
      btn.disabled = false;
    }
  }

  async function deleteAccount() {
    const fb = document.getElementById('deleteAccountFeedback');
    const btn = document.getElementById('deleteAccountConfirmBtn');
    const fail = (text) => { fb.textContent = text; fb.className = 'feedback-line err'; };
    const email = state.user?.email;
    if (!email) return;
    if (email === ADMIN_EMAIL) return fail('The admin account cannot be deleted here.');
    if (document.getElementById('deleteAccountInput').value.trim().toLowerCase() !== email) {
      return fail('Type your account email exactly to confirm.');
    }
    btn.disabled = true;
    try {
      const key = encodeEmailKey(email);
      const rec = await rtdb(`/users/${key}`);
      if (rec?.passwordHash && rec.passwordHash !== (await sha256(document.getElementById('deleteAccountPass').value))) {
        return fail('Incorrect password.');
      }
      stopRemotePolling();
      const [keys, sites] = await Promise.all([rtdb('/api_keys'), rtdb('/sites')]);
      const owned = (all, node) => Object.entries(all || {})
        .filter(([, v]) => v?.ownerEmail === email).map(([id]) => `/${node}/${encodeURIComponent(id)}`);
      const paths = [`/chats/${key}`, `/memory/${key}`, `/usage/${key}`, `/remote/${key}`,
        ...owned(keys, 'api_keys'), ...owned(sites, 'sites')];
      const google = rec?.linkedGoogleEmail || state.user.linkedGoogleEmail;
      if (google) paths.push(`/google_links/${encodeEmailKey(google)}`);
      await Promise.all(paths.map((p) => rtdb(p, 'DELETE')));
      // Last, so a failed attempt can be repeated while still signed in.
      await rtdb(`/users/${key}`, 'DELETE');
      document.getElementById('deleteAccountDialog').close();
      document.getElementById('logoutBtn').click();
      const gate = document.getElementById('gateFeedback');
      gate.textContent = 'Your account and its data were deleted.';
      gate.className = 'feedback-line ok';
    } catch (_) {
      startRemotePolling();
      fail('The account was not fully deleted. Check your connection and try again.');
    } finally {
      btn.disabled = false;
    }
  }

  function renderUploadChips() {
    const wrap = document.getElementById('webUploadChips');
    if (!wrap) return;
    if (!state.attachments.length) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }
    wrap.classList.remove('hidden');
    wrap.innerHTML = '';
    state.attachments.forEach((att, idx) => {
      const chip = document.createElement('div');
      chip.className = 'upload-chip';
      const span = document.createElement('span');
      span.textContent = att.name;
      const rm = document.createElement('button');
      rm.textContent = '×';
      rm.onclick = () => {
        state.attachments.splice(idx, 1);
        renderUploadChips();
      };
      chip.appendChild(span);
      chip.appendChild(rm);
      wrap.appendChild(chip);
    });
  }

  async function checkWebUsageLimit() {
    if (!state.user || isUnlimitedUser(state.user)) return true;
    const tier = state.user.tier || 'free';
    const maxMsgs = TIER_LIMITS[tier] ?? 25;
    const today = new Date().toISOString().slice(0, 10);
    const key = encodeEmailKey(state.user.email);
    const usage = (await rtdb(`/usage/${key}/${today}`).catch(() => null)) || { messages: 0 };
    if ((usage.messages || 0) >= maxMsgs) {
      throw new Error(`Daily limit (${maxMsgs}) reached for ${tier.toUpperCase()}. Upgrade via bytestore.web.app.`);
    }
    await rtdb(`/usage/${key}/${today}`, 'PUT', { messages: (usage.messages || 0) + 1, updatedAt: Date.now() }).catch(() => {});
    const newCount = (usage.messages || 0) + 1;
    const usageTextEl = document.getElementById('usageMsgText');
    const usageBarEl = document.getElementById('usageMsgBar');
    if (usageTextEl) usageTextEl.textContent = `${newCount} / ${maxMsgs}`;
    if (usageBarEl) usageBarEl.style.width = `${Math.min(100, Math.round((newCount / maxMsgs) * 100))}%`;
    return true;
  }

  let firebaseAiPromise = null;

  async function getFirebaseAI() {
    if (!firebaseAiPromise) {
      firebaseAiPromise = (async () => {
        const [{ initializeApp, getApps }, { getAI, GoogleAIBackend, getGenerativeModel }] = await Promise.all([
          import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
          import('https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js')
        ]);
        const app = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
        const ai = getAI(app, { backend: new GoogleAIBackend() });
        return { ai, getGenerativeModel };
      })().catch((err) => {
        firebaseAiPromise = null;
        throw err;
      });
    }
    return firebaseAiPromise;
  }

  async function callFirebaseWebAI({ modelId, contents, mode, sys }) {
    const { ai, getGenerativeModel } = await getFirebaseAI();

    let attempts;
    if (modelId === 'olc-auto') {
      attempts = [
        { model: 'gemini-3.5-flash-lite', display: 'OLC Auto', switchedToFast: false },
        { model: 'gemini-3.5-flash', display: 'OLC Auto', switchedToFast: false }
      ];
    } else if (modelId === 'olc-fast' || modelId === 'olc-fast-low' || modelId === 'olc-fast-standard' || modelId === 'olc-fast-high') {
      const fastDisp = modelId === 'olc-fast-low' ? 'OLC Fast · Low' : (modelId === 'olc-fast-high' ? 'OLC Fast · High' : 'OLC Fast · Standard');
      attempts = [
        { model: 'gemini-3.5-flash-lite', display: fastDisp, switchedToFast: false },
        { model: 'gemini-3.5-flash', display: fastDisp, switchedToFast: false }
      ];
    } else if (modelId === 'olc-ultra-high') {
      attempts = [
        { model: 'gemini-3.5-flash', display: 'OLC Ultra · High', switchedToFast: false },
        { model: 'gemini-3.5-flash-lite', display: 'OLC Ultra · High', switchedToFast: false }
      ];
    } else if (modelId === 'olc-ultra-standard') {
      attempts = [
        { model: 'gemini-3.5-flash-lite', display: 'OLC Ultra · Standard', switchedToFast: false },
        { model: 'gemini-3.5-flash', display: 'OLC Ultra · Standard', switchedToFast: false }
      ];
    } else if (modelId === 'olc-codex-high') {
      attempts = [
        { model: 'gemini-3.5-flash', display: 'OLC Codex · High', switchedToFast: false },
        { model: 'gemini-3.5-flash-lite', display: 'OLC Codex · High', switchedToFast: false }
      ];
    } else if (modelId === 'olc-codex-standard' || modelId === 'olc-codex') {
      attempts = [
        { model: 'gemini-3.5-flash-lite', display: 'OLC Codex · Standard', switchedToFast: false },
        { model: 'gemini-3.5-flash', display: 'OLC Codex · Standard', switchedToFast: false }
      ];
    } else if (modelId === 'olc-smart-high') {
      attempts = [
        { model: 'gemini-3.5-flash', display: 'OLC Smart · High', switchedToFast: false },
        { model: 'gemini-3.5-flash-lite', display: 'OLC Fast 1.0.0', switchedToFast: true }
      ];
    } else {
      attempts = [
        { model: 'gemini-3.5-flash-lite', display: 'OLC Smart · Standard', switchedToFast: false },
        { model: 'gemini-3.5-flash', display: 'OLC Smart · Standard', switchedToFast: false }
      ];
    }

    let lastBrowserErr = '';
    for (const item of attempts) {
      try {
        const isAuto = modelId === 'olc-auto';
        const model = getGenerativeModel(ai, {
          model: item.model,
          systemInstruction: sys,
          generationConfig: {
            maxOutputTokens: isAuto ? 1024 : 8192,
            temperature: isAuto ? 0.85 : (mode === 'code' ? 0.2 : 0.45)
          }
        });
        const result = await Promise.race([
          model.generateContent({ contents }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('OLC AI took too long to answer. Try again.')), 20000))
        ]);
        const rawText = result?.response?.text?.()?.trim() || '';
        if (rawText) {
          if (item.switchedToFast) {
            const sel = document.getElementById('wsModelSelect');
            if (sel) sel.value = 'olc-fast';
          }
          return {
            text: rawText.replace(/```olc-actions[\s\S]*?```/gi, '').trim() || 'Done.',
            modelDisplay: item.display
          };
        }
      } catch (err) {
        lastBrowserErr = err?.message || lastBrowserErr;
      }
    }
    throw new Error(lastBrowserErr || 'Unable to reach OLC AI.');
  }

  function isImageRequest(text, mode) {
    if (mode === 'image') return true;
    const q = String(text || '').trim().toLowerCase();
    if (/^\/(image|img|draw|photo)\b/.test(q)) return true;
    if (/\b(not\s+(an?\s+)?image|no\s+image|without\s+image|not\s+(a\s+)?photo|don'?t\s+(make|generate)\s+(an?\s+)?image)\b/.test(q)) return false;
    if (/\b(make|build|create|write|code|develop)\s+(me\s+)?(an?\s+|the\s+)?(app|website|web\s*app|site|page|landing\s+page|software|program|script|api|server|bot|game)\b/.test(q)) return false;
    if (/\b[a-z0-9-]+\.(com|net|org|io|app|dev|ai)\b/.test(q)) return false;
    return /^(generate|create|make|draw|paint|render|design)\s+(me\s+)?(a\s+|an\s+|the\s+)?(photo|image|picture|pic|illustration|artwork|painting|wallpaper|portrait|avatar)\b/.test(q)
      || /\b(generate|draw|paint|render)\s+(me\s+)?(a\s+|an\s+|the\s+)?(photo|image|picture|pic|illustration|artwork|painting|wallpaper|logo|portrait|avatar)\b/.test(q);
  }

  async function generateBrowserPhoto(prompt, geminiKey) {
    const cleanPrompt = String(prompt || '').replace(/^\/(image|img|draw|photo)\s*/i, '').trim() || 'A scenic digital artwork';
    if (geminiKey) {
      for (const model of ['gemini-2.5-flash-image', 'gemini-3.1-flash-image']) {
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: cleanPrompt }] }],
              generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
            })
          });
          const j = await r.json().catch(() => ({}));
          const parts = j?.candidates?.[0]?.content?.parts || [];
          const imgPart = parts.find((p) => p.inlineData?.data);
          const textPart = parts.map((p) => p.text || '').join('').trim();
          if (r.ok && imgPart) {
            return {
              text: textPart || `Generated photo for: "${cleanPrompt}"`,
              imageDataUrl: `data:${imgPart.inlineData.mimeType || 'image/png'};base64,${imgPart.inlineData.data}`,
              modelDisplay: 'OLC Image Studio'
            };
          }
        } catch (_) {}
      }
    }
    const seed = Math.floor(Math.random() * 1000000);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=1024&height=1024&seed=${seed}&nologo=true`;
    return {
      text: `Generated photo for: "${cleanPrompt}"`,
      imageDataUrl: url,
      modelDisplay: 'OLC Image Studio'
    };
  }

  function detectAutoMode(text, requestedMode) {
    if (requestedMode && requestedMode !== 'auto') return requestedMode;
    if (isImageRequest(text, 'auto')) return 'image';
    const q = String(text || '').toLowerCase();
    if (/\b(code|bug|debug|error|function|class|api|script|html|css|javascript|typescript|python|node|react|sql|git|npm|file|folder|terminal|command)\b/.test(q) || /```/.test(q) || state.remoteMode) {
      return 'code';
    }
    return 'chat';
  }

  async function directBrowserAI({ modelId, messages, mode, attachments, language, webSearch, personaPrompt }) {
    // Both run on the user's own hardware, so they come before any cloud path.
    if (modelId === 'olc-webllm') {
      const res = await window.olcRunWebLLM(messages);
      return { text: res.text, modelDisplay: res.modelDisplay };
    }
    if (String(modelId).startsWith('olc-local')) {
      throw new Error('OLC Local is free & unlimited, but only works in OLC Desktop or when Remote is connected.');
    }

    const groqKey = localStorage.getItem('olc_byok_groq') || '';
    const geminiKey = localStorage.getItem('olc_byok_gemini') || '';
    const lastText = messages?.[messages.length - 1]?.content || '';
    const effectiveMode = detectAutoMode(lastText, mode);
    if (effectiveMode === 'image') {
      return generateBrowserPhoto(lastText, geminiKey);
    }
    let searchBlock = '';
    if (webSearch && lastText.trim()) {
      try {
        const ddg = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(lastText.slice(0, 180))}&format=json&no_html=1&skip_disambig=1`);
        const dj = await ddg.json().catch(() => ({}));
        const snippets = [];
        if (dj?.AbstractText) snippets.push(dj.AbstractText);
        if (Array.isArray(dj?.RelatedTopics)) {
          dj.RelatedTopics.slice(0, 4).forEach((t) => { if (t?.Text) snippets.push(t.Text); });
        }
        if (snippets.length) searchBlock = `\nLive Web Search:\n- ${snippets.join('\n- ')}`;
      } catch (_) {}
    }
    const personaBlock = personaPrompt ? `\nActive Persona: ${personaPrompt}` : '';
    const memBlock = state.memoryNotes.length ? `\nLearned user context:\n- ${state.memoryNotes.join('\n- ')}` : '';
    const sys = [
      'You are OLC, a logical, accurate AI assistant.',
      'Never mention underlying model providers or model IDs. Refer to yourself only as OLC.',
      language ? `Respond naturally in ${language}.` : 'Respond in the same language the user writes or speaks in (supports 77+ languages including Serbian, Russian, English, etc.).',
      'Screen vision and mouse control are disabled on Web and only available in OLC Desktop.',
      effectiveMode === 'code' ? 'Focus on clean coding and debugging.' : 'Think logically and answer clearly.',
      memBlock,
      searchBlock,
      personaBlock
    ].join('\n');

    const preparedMsgs = messages.map((m) => ({ ...m }));
    const images = [];
    const texts = [];
    for (const att of attachments || []) {
      if (att.mimeType?.startsWith('image/') && att.base64) images.push(att);
      else if (att.textContent) texts.push(`[Uploaded File: ${att.name}]\n${att.textContent.slice(0, 12000)}`);
    }
    if (texts.length && preparedMsgs.length) {
      preparedMsgs[preparedMsgs.length - 1].content += '\n\n' + texts.join('\n\n');
    }

    if (!groqKey && !geminiKey) {
      const proxyUrl = await rtdb('/config/cloudProxyUrl').catch(() => null);
      if (proxyUrl && typeof proxyUrl === 'string' && proxyUrl.startsWith('http')) {
        try {
          const pr = await fetch(proxyUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ modelId, messages: preparedMsgs, mode: effectiveMode, language })
          });
          const pj = await pr.json();
          if (pr.ok && pj.ok) return { text: pj.text, modelDisplay: pj.modelDisplay || 'OLC' };
        } catch (_) {
          // Proxy unreachable, missing on host, or blocked by CORS — fall back to Firebase Web AI / BYOK.
        }
      }
    }

    if (modelId === 'olc-codex-high') {
      const mKey = localStorage.getItem('olc_byok_mistral') || '';
      if (mKey) {
        for (const mModel of ['codestral-latest', 'mistral-medium-latest', 'mistral-small-latest']) {
          const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mKey}` },
            body: JSON.stringify({ model: mModel, messages: [{ role: 'system', content: sys }, ...preparedMsgs], max_tokens: 4096 })
          });
          const j = await r.json();
          const txt = j?.choices?.[0]?.message?.content;
          if (r.ok && txt) return { text: txt, modelDisplay: 'OLC Codex · High' };
        }
      }
    }

    if (modelId === 'olc-codex-standard' || modelId === 'olc-codex') {
      const orKey = localStorage.getItem('olc_byok_openrouter') || '';
      if (orKey) {
        for (const orModel of ['openrouter/free']) {
          const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${orKey}`, 'HTTP-Referer': 'https://olcai.web.app', 'X-Title': 'OLC Web' },
            body: JSON.stringify({ model: orModel, messages: [{ role: 'system', content: sys }, ...preparedMsgs], max_tokens: 4096 })
          });
          const j = await r.json();
          const txt = j?.choices?.[0]?.message?.content;
          if (r.ok && txt) return { text: txt, modelDisplay: 'OLC Codex · Standard' };
        }
      }
    }

    if ((modelId === 'olc-fast' || modelId === 'olc-fast-low' || modelId === 'olc-fast-standard' || modelId === 'olc-fast-high') && groqKey) {
      const fastDisp = modelId === 'olc-fast-low' ? 'OLC Fast · Low' : (modelId === 'olc-fast-high' ? 'OLC Fast · High' : 'OLC Fast · Standard');
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: mode === 'code' ? 'openai/gpt-oss-120b' : 'openai/gpt-oss-20b',
          messages: [{ role: 'system', content: sys }, ...preparedMsgs],
          max_tokens: 2048
        })
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message || 'Fast engine error');
      return { text: j.choices[0].message.content, modelDisplay: fastDisp };
    }

    const contents = preparedMsgs.map((m, idx) => {
      const parts = [{ text: m.content }];
      if (idx === preparedMsgs.length - 1 && images.length && m.role === 'user') {
        images.forEach((img) => parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } }));
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });

    if (geminiKey) {
      const isHigh = modelId === 'olc-smart-high' || modelId === 'olc-ultra-high' || modelId === 'olc-codex-high';
      const displayMap = {
        'olc-auto': 'OLC Auto',
        'olc-smart-high': 'OLC Smart · High',
        'olc-smart-standard': 'OLC Smart · Standard',
        'olc-ultra-high': 'OLC Ultra · High',
        'olc-ultra-standard': 'OLC Ultra · Standard',
        'olc-fast-low': 'OLC Fast · Low',
        'olc-fast-standard': 'OLC Fast · Standard',
        'olc-fast-high': 'OLC Fast · High',
        'olc-codex-high': 'OLC Codex · High',
        'olc-codex-standard': 'OLC Codex · Standard'
      };
      const models = modelId === 'olc-auto'
        ? ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
        : (isHigh
          ? ['gemini-3.8-flash', 'gemini-3.5-flash-lite']
          : ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);

      let lastErr = 'Smart engine error';
      for (const model of models) {
        const genConfig = { maxOutputTokens: modelId === 'olc-auto' ? 1024 : 8192 };
        if (isHigh && model.startsWith('gemini-3')) genConfig.thinkingConfig = { thinkingLevel: 'LOW' };
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: genConfig })
        });
        const j = await r.json();
        const rawText = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
        if (r.ok && rawText) {
          return { text: rawText, modelDisplay: displayMap[modelId] || (isHigh ? 'OLC Smart · High' : 'OLC Smart · Standard') };
        }
        lastErr = j?.error?.message || `HTTP ${r.status}`;
      }
      throw new Error(lastErr);
    }

    return callFirebaseWebAI({ modelId, contents, mode, sys });
  }

  async function sendRemoteJob(payload, timeoutMs = 50000) {
    if (!state.user?.email) throw new Error('Sign in required for Remote.');
    if (!state.selectedRemoteDeviceId) throw new Error('Select an online device first.');
    const key = encodeEmailKey(state.user.email);
    const jobId = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const job = { id: jobId, ...payload, createdAt: Date.now(), status: 'pending' };
    const queuePath = state.selectedRemoteDeviceId === 'default'
      ? `/remote/${key}/queue/${jobId}`
      : `/remote/${key}/queues/${state.selectedRemoteDeviceId}/${jobId}`;
    await rtdb(queuePath, 'PUT', job);

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 900));
      const res = await rtdb(`/remote/${key}/results/${jobId}`).catch(() => null);
      if (res && (res.status === 'done' || res.status === 'error')) {
        rtdb(`/remote/${key}/results/${jobId}`, 'DELETE').catch(() => {});
        if (res.status === 'error') throw new Error(res.error || 'Remote execution failed.');
        return res;
      }
    }
    throw new Error('Remote device timed out. Make sure OLC Desktop is open with Remote Access ON.');
  }

  async function sendRemoteLaptopJob({ prompt, modelId, mode, attachments, messages }) {
    const activeChat = state.chats.find((c) => c.id === state.activeChatId);
    return sendRemoteJob({
      type: 'chat',
      chatId: activeChat?.id || null,
      prompt,
      modelId,
      mode: mode === 'image' ? 'image' : 'agent',
      cwd: state.remoteBrowseDir || undefined,
      attachments,
      messages
    });
  }

  async function browseRemoteDir(targetPath) {
    const entriesEl = document.getElementById('wsRemoteEntries');
    if (entriesEl) entriesEl.innerHTML = '<div class="muted-text" style="font-size:11px;padding:4px;">Loading folder...</div>';
    try {
      const res = await sendRemoteJob({ type: 'browse_dir', path: targetPath || null }, 15000);
      state.remoteBrowseDir = res.dir || null;
      state.remoteParentDir = res.parent || null;
      state.remoteEntries = res.entries || [];
      renderRemoteFolderBox();
    } catch (err) {
      if (entriesEl) entriesEl.innerHTML = `<div class="muted-text" style="font-size:11px;padding:4px;">${err.message}</div>`;
    }
  }

  async function setRemoteCwd(targetPath) {
    if (!targetPath) return;
    try {
      await sendRemoteJob({ type: 'set_cwd', path: targetPath }, 15000);
      await refreshRemoteStatus();
    } catch (_) {}
  }

  function renderRemoteFolderBox() {
    // Remote devices and folders are shown exclusively in the Remote tab.
  }

  function renderRemoteUploadChips() {
    const box = document.getElementById('rtUploadChips');
    if (!box) return;
    if (!state.remoteAttachments.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = '';
    state.remoteAttachments.forEach((att, idx) => {
      const chip = document.createElement('span');
      chip.className = 'upload-chip';
      chip.textContent = `${att.name} `;
      const rm = document.createElement('button');
      rm.textContent = '×';
      rm.onclick = () => {
        state.remoteAttachments.splice(idx, 1);
        renderRemoteUploadChips();
      };
      chip.appendChild(rm);
      box.appendChild(chip);
    });
  }

  function getActiveRemoteChat() {
    const devId = state.selectedRemoteDeviceId || 'default';
    if (!state.remoteChats[devId]) state.remoteChats[devId] = [];
    return state.remoteChats[devId];
  }

  function renderRemoteChat() {
    const feed = document.getElementById('rtChatFeed');
    if (!feed) return;
    const msgs = getActiveRemoteChat();
    feed.innerHTML = '';
    if (!msgs.length) {
      feed.innerHTML = '<div class="muted-text" style="font-size:12.5px;">No messages yet. Ask your device to inspect files, edit code, run commands, or type <code>/upload</code> to upload files into the active folder.</div>';
      return;
    }
    msgs.forEach((m) => {
      const div = document.createElement('div');
      div.className = `rt-chat-msg ${m.role === 'user' ? 'user' : 'assistant'}`;
      const meta = document.createElement('div');
      meta.className = 'rt-chat-meta';
      meta.textContent = m.role === 'user' ? 'You' : (m.modelDisplay || 'OLC Remote');
      const body = document.createElement('div');
      body.textContent = m.content || '';
      div.appendChild(meta);
      div.appendChild(body);
      if (m.execSummary) {
        const sum = document.createElement('div');
        sum.className = 'muted-text';
        sum.style.fontSize = '11.5px';
        sum.style.marginTop = '6px';
        sum.textContent = m.execSummary;
        div.appendChild(sum);
      }
      feed.appendChild(div);
    });
    feed.scrollTop = feed.scrollHeight;
  }

  async function uploadFilesToRemoteFolder(files) {
    if (!files?.length || !state.selectedRemoteDeviceId) return;
    const msgs = getActiveRemoteChat();
    const targetDir = state.remoteBrowseDir || null;
    for (const file of files) {
      try {
        let payload = { type: 'upload_file', path: targetDir, fileName: file.name };
        if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|pdf|zip)$/i.test(file.name)) {
          const dataUrl = await new Promise((res) => {
            const reader = new FileReader();
            reader.onload = () => res(reader.result);
            reader.readAsDataURL(file);
          });
          payload.base64 = String(dataUrl).split(',')[1] || '';
        } else {
          payload.content = await file.text();
        }
        const res = await sendRemoteJob(payload, 25000);
        if (!res.ok) throw new Error(res.error || 'Upload failed');
        msgs.push({ role: 'assistant', content: `Uploaded ${res.path || file.name} to ${res.dir || targetDir || 'device folder'}.`, modelDisplay: 'OLC Remote' });
      } catch (err) {
        msgs.push({ role: 'assistant', content: `Upload failed for ${file.name}: ${err.message}`, modelDisplay: 'OLC Remote' });
      }
    }
    renderRemoteChat();
    await browseRemoteDir(targetDir);
  }

  const SEND_ARROW_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5M5 12l7-7 7 7"></path></svg>';
  const STOP_SQUARE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>';

  function setBtnGenerating(btnId, active) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.classList.toggle('is-stop', Boolean(active));
    btn.title = active ? 'Stop / Interrupt' : 'Send';
    btn.innerHTML = active ? STOP_SQUARE_SVG : SEND_ARROW_SVG;
  }

  function renderQueueBar(barId, queue) {
    const bar = document.getElementById(barId);
    if (!bar) return;
    if (!queue.length) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = '';
    queue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'queued-item';
      const txt = document.createElement('span');
      txt.className = 'queued-item-text';
      txt.textContent = `Queued${queue.length > 1 ? ` (${idx + 1})` : ''}: ${item.text || item.prompt || '[Attachment]'}`;
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'queued-cancel-btn';
      cancel.title = 'Cancel queued message';
      cancel.textContent = '×';
      cancel.onclick = () => {
        queue.splice(idx, 1);
        renderQueueBar(barId, queue);
      };
      row.appendChild(txt);
      row.appendChild(cancel);
      bar.appendChild(row);
    });
  }

  function interruptRemoteGeneration() {
    if (!state.rtGenerating) return;
    state.rtAborted = true;
    state.rtRunToken++;
    const msgs = getActiveRemoteChat();
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'assistant' && /Running on remote device/i.test(last.content || '')) {
      last.content = 'Stopped by user.';
    }
    state.rtGenerating = false;
    setBtnGenerating('rtChatSendBtn', false);
    renderRemoteChat();
  }

  async function handleRemoteSend(customRaw) {
    const inp = document.getElementById('rtChatInput');
    if (!inp || !state.selectedRemoteDeviceId) return;
    const raw = (customRaw ?? inp.value).trim();
    if (!customRaw && /^\/upload(?:\s|$)/i.test(raw)) {
      const rest = raw.replace(/^\/upload\s*/i, '').trim();
      inp.value = rest;
      inp.style.height = 'auto';
      document.getElementById('rtUploadInput')?.click();
      return;
    }
    if (!raw && !state.remoteAttachments.length) return;
    if (!customRaw) {
      inp.value = '';
      inp.style.height = 'auto';
    }

    if (state.rtGenerating) {
      state.rtPendingQueue.push({ text: raw });
      renderQueueBar('rtQueueBar', state.rtPendingQueue);
      return;
    }

    const myToken = ++state.rtRunToken;
    state.rtAborted = false;
    state.rtGenerating = true;
    setBtnGenerating('rtChatSendBtn', true);

    const msgs = getActiveRemoteChat();
    const displayPrompt = state.remoteAttachments.length
      ? `${raw}\n[Attached: ${state.remoteAttachments.map((a) => a.name).join(', ')}]`
      : raw;
    msgs.push({ role: 'user', content: displayPrompt });
    const sentAttachments = [...state.remoteAttachments];
    state.remoteAttachments = [];
    renderRemoteUploadChips();

    msgs.push({ role: 'assistant', content: 'Running on remote device...', modelDisplay: 'OLC Remote' });
    renderRemoteChat();

    const modelId = document.getElementById('rtModelSelect')?.value || 'olc-smart-standard';
    try {
      const history = msgs.slice(0, -1).map((m) => ({ role: m.role, content: m.content }));
      const res = await sendRemoteLaptopJob({
        prompt: raw,
        modelId,
        mode: 'agent',
        attachments: sentAttachments,
        messages: history
      });
      if (myToken !== state.rtRunToken || state.rtAborted) return;
      msgs.pop();
      msgs.push({
        role: 'assistant',
        content: res.text || 'Done.',
        execSummary: res.execSummary || null,
        modelDisplay: res.modelDisplay || 'OLC Remote'
      });
    } catch (err) {
      if (myToken === state.rtRunToken && !state.rtAborted) {
        msgs.pop();
        msgs.push({ role: 'assistant', content: err.message || 'Remote request failed.', modelDisplay: 'OLC Remote' });
      }
    }
    state.rtGenerating = false;
    setBtnGenerating('rtChatSendBtn', false);
    renderRemoteChat();
    if (!state.rtAborted && state.rtPendingQueue.length > 0) {
      const next = state.rtPendingQueue.shift();
      renderQueueBar('rtQueueBar', state.rtPendingQueue);
      if (next) return handleRemoteSend(next.text);
    }
  }

  function renderRemoteTab() {
    const cardsEl = document.getElementById('remoteTabDevices');
    const expEl = document.getElementById('remoteTabExplorer');
    const nameEl = document.getElementById('rtSelectedName');
    const pathEl = document.getElementById('rtPath');
    const rtEntriesEl = document.getElementById('rtEntries');
    if (!cardsEl) return;

    const devices = Object.values(state.remoteDevices || {}).filter(Boolean);
    cardsEl.innerHTML = '';

    if (!devices.length) {
      cardsEl.innerHTML = `
        <div class="remote-card" style="cursor:default;grid-column:1/-1;">
          <strong>No remote devices registered yet</strong>
          <p class="muted-text" style="font-size:13px;">Open <strong>OLC Desktop</strong> on your laptop, sign in with <code>${state.user?.email || 'your account'}</code>, and click <strong>Remote Access: OFF</strong> in the bottom-left sidebar to turn it ON.</p>
        </div>
      `;
      if (expEl) expEl.classList.add('hidden');
      return;
    }

    devices.forEach((dev) => {
      const isOnline = Boolean(dev.online && (Date.now() - (dev.lastSeen || 0) < 25000));
      const isSelected = state.remoteMode && state.selectedRemoteDeviceId === dev.deviceId;
      const card = document.createElement('div');
      card.className = 'remote-card' + (isSelected ? ' active' : '');
      card.innerHTML = `
        <div class="remote-card-top">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="remote-dot ${isOnline ? 'online' : 'offline'}"></span>
            <strong>${dev.name || dev.deviceId}</strong>
          </div>
          <span class="badge">${isSelected ? 'Connected' : (isOnline ? 'Online' : 'Offline')}</span>
        </div>
        <div class="muted-text" style="font-size:12px;">Platform: ${dev.platform || 'desktop'}</div>
        <div class="muted-text" style="font-size:12px;word-break:break-all;">Folder: ${dev.cwd || 'Home directory'}</div>
      `;
      card.onclick = () => {
        state.selectedRemoteDeviceId = dev.deviceId;
        state.remoteMode = true;
        state.remoteBrowseDir = dev.cwd || null;
        updateRemoteUI();
        if (isOnline) browseRemoteDir(dev.cwd || null);
      };
      cardsEl.appendChild(card);
    });

    if (!expEl) return;
    if (!state.remoteMode || !state.selectedRemoteDeviceId) {
      expEl.classList.add('hidden');
      return;
    }
    const activeDev = state.remoteDevices[state.selectedRemoteDeviceId];
    expEl.classList.remove('hidden');
    if (nameEl) nameEl.textContent = activeDev?.name || state.selectedRemoteDeviceId;
    if (pathEl) pathEl.textContent = state.remoteBrowseDir || activeDev?.cwd || '~';
    if (rtEntriesEl) {
      rtEntriesEl.innerHTML = '';
      if (!state.remoteEntries.length) {
        rtEntriesEl.innerHTML = '<div class="muted-text" style="font-size:12px;padding:6px;">No entries loaded — click ↻ to refresh.</div>';
      } else {
        state.remoteEntries.forEach((item) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'remote-entry-btn';
          b.textContent = `${item.type === 'dir' ? '📁' : '📄'} ${item.name}`;
          b.onclick = () => {
            if (item.type === 'dir') {
              browseRemoteDir(item.path);
            } else {
              const inp = document.getElementById('rtChatInput');
              if (inp) {
                inp.value = `Inspect and explain ${item.name} in ${state.remoteBrowseDir || 'the active folder'}`;
                inp.focus();
              }
            }
          };
          rtEntriesEl.appendChild(b);
        });
      }
    }
    renderRemoteChat();
  }

  function updateRemoteUI() {
    renderRemoteTab();
  }

  async function refreshRemoteStatus() {
    if (!state.user?.email) {
      renderRemoteTab();
      return;
    }
    const key = encodeEmailKey(state.user.email);
    const [devices, legacy] = await Promise.all([
      rtdb(`/remote/${key}/devices`).catch(() => null),
      rtdb(`/remote/${key}/device`).catch(() => null)
    ]);
    const merged = (devices && typeof devices === 'object') ? { ...devices } : {};
    if (legacy && typeof legacy === 'object' && legacy.lastSeen && Object.keys(merged).length === 0) {
      const plat = legacy.hostname || 'desktop';
      const label = plat === 'darwin' ? 'Mac' : plat === 'win32' ? 'Windows PC' : plat;
      merged.default = {
        deviceId: 'default',
        name: `${label} (Laptop)`,
        platform: plat,
        cwd: legacy.cwd || null,
        online: Boolean(legacy.online),
        lastSeen: legacy.lastSeen
      };
    }
    state.remoteDevices = merged;
    updateRemoteUI();
  }

  function startRemotePolling() {
    if (state.remotePollTimer) clearInterval(state.remotePollTimer);
    refreshRemoteStatus();
    state.remotePollTimer = setInterval(refreshRemoteStatus, 5000);
  }

  function stopRemotePolling() {
    if (state.remotePollTimer) {
      clearInterval(state.remotePollTimer);
      state.remotePollTimer = null;
    }
  }

  function interruptWebGeneration() {
    if (!state.isGenerating) return;
    state.webAborted = true;
    state.activeRunToken++;
    const chat = getActiveChat();
    const last = chat.messages[chat.messages.length - 1];
    if (last && last.role === 'assistant' && last.content === 'Thinking...') {
      last.content = 'Stopped by user.';
    }
    state.isGenerating = false;
    setBtnGenerating('wsSendBtn', false);
    renderWebMessages();
  }

  async function handleWebSend(customPrompt, voiceMeta = null) {
    const input = document.getElementById('wsPromptInput');
    const prompt = (customPrompt ?? input.value).trim();
    if (!customPrompt && /^\/upload(?:\s|$)/i.test(prompt)) {
      const rest = prompt.replace(/^\/upload\s*/i, '').trim();
      input.value = rest;
      input.style.height = 'auto';
      document.getElementById('webFileInput')?.click();
      return;
    }
    if (!prompt && !state.attachments.length) return;
    if (!customPrompt) {
      input.value = '';
      input.style.height = 'auto';
    }

    if (state.isGenerating) {
      state.pendingQueue.push({ prompt, voiceMeta });
      renderQueueBar('webQueueBar', state.pendingQueue);
      return;
    }

    const myToken = ++state.activeRunToken;
    state.webAborted = false;
    state.isGenerating = true;
    setBtnGenerating('wsSendBtn', true);

    const displayPrompt = state.attachments.length
      ? `${prompt}\n[Attached: ${state.attachments.map((a) => a.name).join(', ')}]`
      : prompt;

    const chat = getActiveChat();
    if (chat.messages.length === 0) chat.title = (prompt || 'Uploaded file').slice(0, 34);
    chat.messages.push({ role: 'user', content: displayPrompt });
    try {
      const pendingFork = sessionStorage.getItem('olc_pending_fork');
      if (pendingFork) {
        sessionStorage.removeItem('olc_pending_fork');
        const data = JSON.parse(pendingFork);
        const forked = {
          id: 'wc_' + Date.now(),
          title: `${data.title || 'Shared Chat'} (Fork)`,
          messages: [...(data.messages || [])],
          updatedAt: Date.now()
        };
        state.chats.unshift(forked);
        state.activeChatId = forked.id;
        await saveChatToDatabase(forked);
      }
    } catch (_) {}
    renderWebChatList();
    renderWebMessages();

    const rawModelId = document.getElementById('wsModelSelect').value;
    const tier = isUnlimitedUser(state.user) ? 'max' : (state.user?.tier || 'free');
    const modelId = tier === 'free'
      ? (/^olc-(webllm|local)/.test(rawModelId) ? rawModelId : 'olc-auto')
      : (tier === 'pro' && (rawModelId === 'olc-ultra-high' || rawModelId === 'olc-codex-high')
        ? (rawModelId === 'olc-ultra-high' ? 'olc-ultra-standard' : 'olc-codex-standard')
        : rawModelId);
    const sentAttachments = [...state.attachments];
    state.attachments = [];
    renderUploadChips();

    chat.messages.push({ role: 'assistant', content: 'Thinking...', modelDisplay: 'OLC' });
    renderWebMessages();

    let replyText = '';
    const reqStartedAt = performance.now();
    try {
      await checkWebUsageLimit();
      let res;
      if (state.bridgeOnline && !/^olc-(webllm|local)/.test(modelId)) {
        try {
          const r = await fetch(`${state.bridgeUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              source: 'web',
              userEmail: state.user?.email || null,
              modelId,
              mode: state.mode,
              executeActions: false,
              screenshotBase64: null,
              attachments: sentAttachments,
              webSearch: state.webSearch,
              language: voiceMeta?.langLabel || null,
              messages: chat.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content }))
            })
          });
          res = await r.json();
          if (!res.ok) throw new Error(res.error || 'Request failed');
        } catch (bridgeErr) {
          if (String(bridgeErr?.message || '').includes('Daily limit')) throw bridgeErr;
          state.bridgeOnline = false;
          res = await directBrowserAI({
            modelId,
            mode: state.mode,
            attachments: sentAttachments,
            webSearch: state.webSearch,
            language: voiceMeta?.langLabel || null,
            messages: chat.messages.slice(0, -1)
          });
        }
      } else {
        res = await directBrowserAI({
          modelId,
          mode: state.mode,
          attachments: sentAttachments,
          webSearch: state.webSearch,
          language: voiceMeta?.langLabel || null,
          messages: chat.messages.slice(0, -1)
        });
      }

      if (myToken !== state.activeRunToken || state.webAborted) {
        return 'Stopped by user.';
      }

      replyText = res.text || 'Done.';
      chat.messages.pop();
      const assistantMsg = {
        role: 'assistant',
        content: '',
        durationMs: Math.round(performance.now() - reqStartedAt),
        imageDataUrl: res.imageDataUrl || null,
        execSummary: res.execSummary || null,
        modelDisplay: res.modelDisplay || 'OLC'
      };
      chat.messages.push(assistantMsg);
      if (replyText.length > 24 && replyText.length < 4000) {
        const chunk = Math.max(8, Math.ceil(replyText.length / 26));
        for (let i = chunk; i < replyText.length; i += chunk) {
          if (myToken !== state.activeRunToken || state.webAborted) break;
          assistantMsg.content = replyText.slice(0, i);
          renderWebMessages();
          await new Promise((r) => setTimeout(r, 14));
        }
      }
      assistantMsg.content = replyText;
      renderWebMessages();
      learnFromMessage(prompt);
    } catch (err) {
      if (myToken === state.activeRunToken && !state.webAborted) {
        const rawErr = String(err?.message || 'Request failed');
        replyText = rawErr;
        chat.messages.pop();
        chat.messages.push({ role: 'assistant', content: replyText, modelDisplay: 'OLC' });
      }
    }

    state.isGenerating = false;
    setBtnGenerating('wsSendBtn', false);
    await saveChatToDatabase(chat);
    try {
      const pendingFork = sessionStorage.getItem('olc_pending_fork');
      if (pendingFork) {
        sessionStorage.removeItem('olc_pending_fork');
        const data = JSON.parse(pendingFork);
        const forked = {
          id: 'wc_' + Date.now(),
          title: `${data.title || 'Shared Chat'} (Fork)`,
          messages: [...(data.messages || [])],
          updatedAt: Date.now()
        };
        state.chats.unshift(forked);
        state.activeChatId = forked.id;
        await saveChatToDatabase(forked);
      }
    } catch (_) {}
    renderWebChatList();
    renderWebMessages();

    if (!state.webAborted && state.pendingQueue.length > 0) {
      const next = state.pendingQueue.shift();
      renderQueueBar('webQueueBar', state.pendingQueue);
      if (next) return handleWebSend(next.prompt, next.voiceMeta);
    }
    return replyText;
  }

  async function refreshAccountView() {
    if (!state.user) return;
    const unlimited = isUnlimitedUser(state.user);
    const tier = unlimited ? 'infinity' : (state.user.tier || 'free');
    document.getElementById('acctPlanPill').textContent = unlimited ? 'ADMIN · NO LIMIT' : tier.toUpperCase();
    document.getElementById('acctProfileEmail').textContent = state.user.email;

    const key = encodeEmailKey(state.user.email);
    try {
      const freshUser = await rtdb(`/users/${key}`);
      if (freshUser && typeof freshUser.credits === 'number' && !unlimited) {
        state.user.credits = freshUser.credits;
        localStorage.setItem('olc_user', JSON.stringify(state.user));
      }
    } catch (_) {}

    const credits = unlimited ? null : Math.max(0, Number(state.user.credits ?? 100));
    if (unlimited) {
      document.getElementById('usageMsgText').textContent = '∞ Unlimited Credits';
      document.getElementById('usageMsgBar').style.width = '100%';
    } else {
      document.getElementById('usageMsgText').textContent = `${credits} Credits`;
      document.getElementById('usageMsgBar').style.width = `${Math.min(100, Math.max(4, Math.round((credits / 100) * 100)))}%`;
    }
    state.refreshApiKeys?.();

    const memList = document.getElementById('memoryList');
    memList.innerHTML = state.memoryNotes.length
      ? state.memoryNotes.map((n) => `<li>${n}</li>`).join('')
      : '<li class="muted-text">No learned notes yet — chat with OLC to train context.</li>';

    const gDisp = document.getElementById('linkedGoogleEmailDisplay');
    const gPill = document.getElementById('linkedGooglePill');
    const gUnlink = document.getElementById('unlinkGoogleBtn');
    if (gDisp) gDisp.textContent = state.user.linkedGoogleEmail || 'No Google account linked';
    if (gPill) gPill.textContent = state.user.linkedGoogleEmail ? 'LINKED' : 'NOT LINKED';
    if (gUnlink) gUnlink.classList.toggle('hidden', !state.user.linkedGoogleEmail);
  }

  function updateGateAndShell() {
    const gate = document.getElementById('authGate');
    const shell = document.getElementById('mainAppShell');
    const adminTab = document.getElementById('adminNavTab');
    const headerBtn = document.getElementById('headerAccountBtn');
    const wsSubBox = document.getElementById('wsSubBox');

    if (!state.user) {
      gate.classList.remove('hidden');
      shell.classList.add('hidden');
      stop25MinReminder();
      stopRemotePolling();
      return;
    }

    gate.classList.add('hidden');
    shell.classList.remove('hidden');

    const unlimited = isUnlimitedUser(state.user);
    const tierLabel = unlimited ? 'ADMIN · NO LIMIT' : (state.user.tier || 'free').toUpperCase();
    if (state.isAdmin) adminTab.classList.remove('hidden');
    else adminTab.classList.add('hidden');

    headerBtn.textContent = state.isAdmin ? 'Admin · Unlimited' : (state.user.name || state.user.email);
    wsSubBox.textContent = `${state.user.email} · ${tierLabel}`;
    syncWebModelAccess();
    start25MinReminder();
    startRemotePolling();
    applyRouteFromHash();
  }

  function start25MinReminder() {
    if (state.reminderTimer) return;
    state.reminderTimer = setInterval(() => {
      document.getElementById('download25mModal')?.classList.remove('hidden');
    }, TWENTY_FIVE_MIN_MS);
  }

  function stop25MinReminder() {
    if (state.reminderTimer) {
      clearInterval(state.reminderTimer);
      state.reminderTimer = null;
    }
  }

  async function refreshAdminLedger() {
    const tbody = document.getElementById('codesTableBody');
    const usersBody = document.getElementById('usersTableBody');
    const sitesBody = document.getElementById('sitesTableBody');
    if (!tbody || !state.isAdmin) return;

    const today = new Date().toISOString().slice(0, 10);
    const [remoteCodes, remoteUsers, remoteUsage, remoteSites] = await Promise.all([
      rtdb('/codes').catch(() => ({})),
      rtdb('/users').catch(() => ({})),
      rtdb('/usage').catch(() => ({})),
      rtdb('/sites').catch(() => ({}))
    ]);

    if (usersBody) {
      const users = Object.values(remoteUsers || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      usersBody.innerHTML = users.length ? users.map((u) => {
        const uKey = encodeEmailKey(u.email);
        const usedToday = remoteUsage?.[uKey]?.[today]?.messages || 0;
        const tierLabel = isUnlimitedUser(u) ? 'INFINITY' : String(u.tier || 'free').toUpperCase();
        return `
          <tr>
            <td>${u.email}</td>
            <td>${u.role || 'user'}</td>
            <td><strong>${tierLabel}</strong></td>
            <td>${isUnlimitedUser(u) ? `${usedToday} / ∞` : usedToday}</td>
            <td style="display:flex;gap:4px;flex-wrap:wrap;">
              <button class="btn-ghost" data-quick-user="${u.email}" data-quick-tier="pro">Pro</button>
              <button class="btn-ghost" data-quick-user="${u.email}" data-quick-tier="max">Max</button>
              <button class="btn-ghost" data-quick-user="${u.email}" data-quick-tier="infinity">∞</button>
              ${u.email !== ADMIN_EMAIL ? `<button class="btn-ghost" data-revoke-user="${u.email}" style="color:#f87171;">Remove Sub</button>` : ''}
              <button class="btn-ghost" data-view-chats="${u.email}">View Chats</button>
            </td>
          </tr>
        `;
      }).join('') : '<tr><td colspan="5" class="muted-text">No users found.</td></tr>';

      usersBody.querySelectorAll('[data-quick-user]').forEach((btn) => {
        btn.onclick = async () => {
          const targetEmail = btn.dataset.quickUser;
          const tier = btn.dataset.quickTier;
          const key = encodeEmailKey(targetEmail);
          const existing = (await rtdb(`/users/${key}`).catch(() => ({}))) || {};
          await rtdb(`/users/${key}`, 'PUT', {
            ...existing,
            email: targetEmail,
            role: targetEmail === ADMIN_EMAIL ? 'admin' : (existing.role || 'user'),
            tier: targetEmail === ADMIN_EMAIL ? 'infinity' : tier,
            unlimited: targetEmail === ADMIN_EMAIL || tier === 'infinity',
            isLifetime: tier === 'infinity',
            expiresAt: tier === 'free' || tier === 'infinity' ? null : Date.now() + 30 * 86400000,
            updatedAt: Date.now()
          });
          refreshAdminLedger();
        };
      });

      usersBody.querySelectorAll('[data-revoke-user]').forEach((btn) => {
        btn.onclick = async () => {
          const targetEmail = btn.dataset.revokeUser;
          if (!targetEmail || targetEmail === ADMIN_EMAIL) return;
          const key = encodeEmailKey(targetEmail);
          const existing = (await rtdb(`/users/${key}`).catch(() => ({}))) || {};
          await rtdb(`/users/${key}`, 'PUT', {
            ...existing,
            email: targetEmail,
            role: existing.role || 'user',
            tier: 'free',
            unlimited: false,
            isLifetime: false,
            expiresAt: null,
            redeemedCode: null,
            updatedAt: Date.now()
          });
          refreshAdminLedger();
        };
      });

      usersBody.querySelectorAll('[data-view-chats]').forEach((btn) => {
        btn.onclick = async () => {
          const targetEmail = btn.dataset.viewChats;
          const card = document.getElementById('adminUserChatsCard');
          const title = document.getElementById('adminUserChatsTitle');
          const bodyEl = document.getElementById('adminUserChatsBody');
          if (!card || !title || !bodyEl) return;

          title.textContent = `Saved Chats — ${targetEmail}`;
          bodyEl.innerHTML = '<div class="muted-text">Loading chats...</div>';
          card.classList.remove('hidden');

          const remoteChats = (await rtdb(`/chats/${encodeEmailKey(targetEmail)}`).catch(() => ({}))) || {};
          const chats = Object.values(remoteChats).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
          bodyEl.innerHTML = '';

          if (!chats.length) {
            const empty = document.createElement('div');
            empty.className = 'muted-text';
            empty.textContent = 'No saved chats found for this user.';
            bodyEl.appendChild(empty);
            return;
          }

          chats.forEach((c) => {
            const chatBox = document.createElement('div');
            chatBox.style.cssText = 'border:1px solid rgba(255,255,255,0.1);border-radius:10px;padding:12px;background:rgba(255,255,255,0.02);';
            const header = document.createElement('div');
            header.style.cssText = 'font-weight:700;font-size:13px;margin-bottom:8px;display:flex;justify-content:space-between;gap:8px;';
            const tSpan = document.createElement('span');
            tSpan.textContent = c.title || 'Untitled chat';
            const dSpan = document.createElement('span');
            dSpan.className = 'muted-text';
            dSpan.style.fontSize = '11px';
            dSpan.textContent = c.updatedAt ? new Date(c.updatedAt).toLocaleString() : '';
            header.appendChild(tSpan);
            header.appendChild(dSpan);
            chatBox.appendChild(header);

            (c.messages || []).forEach((m) => {
              const row = document.createElement('div');
              row.style.cssText = 'font-size:12.5px;margin-top:6px;white-space:pre-wrap;user-select:text;';
              const who = document.createElement('strong');
              who.textContent = `${m.role === 'user' ? 'User' : (m.modelDisplay || 'OLC')}: `;
              const txt = document.createElement('span');
              txt.textContent = String(m.content || '');
              row.appendChild(who);
              row.appendChild(txt);
              chatBox.appendChild(row);
            });

            bodyEl.appendChild(chatBox);
          });
        };
      });

      const closeChatsBtn = document.getElementById('closeAdminUserChatsBtn');
      if (closeChatsBtn) {
        closeChatsBtn.onclick = () => document.getElementById('adminUserChatsCard')?.classList.add('hidden');
      }
    }

    if (sitesBody) {
      const sites = Object.values(remoteSites || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      sitesBody.innerHTML = sites.length ? sites.map((s) => `
        <tr>
          <td><a href="https://olcai.web.app/${s.slug}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);">olcai.web.app/${s.slug}</a></td>
          <td>${s.ownerEmail || '—'}</td>
          <td>${s.updatedAt ? new Date(s.updatedAt).toLocaleString() : '—'}</td>
          <td><button class="btn-ghost" data-del-site="${s.slug}">Delete</button></td>
        </tr>
      `).join('') : '<tr><td colspan="4" class="muted-text">No published sites yet.</td></tr>';

      sitesBody.querySelectorAll('[data-del-site]').forEach((btn) => {
        btn.onclick = async () => {
          await rtdb(`/sites/${btn.dataset.delSite}`, 'DELETE').catch(() => {});
          refreshAdminLedger();
        };
      });
    }

    const codes = Object.values(remoteCodes || {}).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (!codes.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted-text">No codes generated yet.</td></tr>';
      return;
    }
    tbody.innerHTML = codes.slice(0, 500).map((c) => `
      <tr>
        <td><code>${c.code}</code></td>
        <td>${String(c.tier || 'pro').toUpperCase()}</td>
        <td>${c.durationDays ? `${c.durationDays} days` : 'Lifetime'}</td>
        <td>${c.status === 'redeemed' ? 'Redeemed' : 'Unused'}</td>
        <td>${c.redeemedBy || '—'}</td>
        <td><button type="button" class="btn-danger mini-btn remove-code-btn" data-remove-code="${c.code}">Remove</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.remove-code-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.getAttribute('data-remove-code');
        if (!code) return;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          await rtdb(`/codes/${encodeURIComponent(code)}`, 'DELETE');
          await refreshAdminLedger();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Remove';
          alert(err.message || 'Failed to remove code');
        }
      });
    });
  }

  const GITHUB_RELEASE_BASE = 'https://github.com/bakipakilaki-cpu/OLC-AI/releases/latest/download';

  async function triggerDownload(platform) {
    if (platform === 'ios') {
      alert('To install OLC on iPhone / iPad (iOS PWA):\n\n1. Open olcai.web.app in Safari\n2. Tap the Share button (↑)\n3. Tap "Add to Home Screen"');
      return;
    }
    const extMap = {
      mac: /\.(dmg|zip)$/i,
      win: /\.exe$/i,
      linux: /\.(appimage|deb)$/i,
      android: /\.apk$/i
    };
    const matched = (state.installers || []).find((item) => extMap[platform]?.test(item.name));
    if (matched) {
      const a = document.createElement('a');
      a.href = `${state.bridgeUrl}${matched.url}`;
      a.download = matched.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    const ghFiles = {
      mac: 'OLC.Desktop-1.0.0-arm64.dmg',
      win: 'OLC.Desktop.Setup.1.0.0.exe',
      linux: 'OLC.Desktop-1.0.0-arm64.AppImage',
      android: 'OLC-Phone-1.0.0.apk'
    };
    const targetFile = ghFiles[platform];
    if (targetFile) {
      window.open(`${GITHUB_RELEASE_BASE}/${targetFile}`, '_blank', 'noopener,noreferrer');
    }
  }

  function setAuthMode(mode) {
    state.authMode = mode === 'register' ? 'register' : 'login';
    const isReg = state.authMode === 'register';
    document.getElementById('tabSignIn')?.classList.toggle('active', !isReg);
    document.getElementById('tabRegister')?.classList.toggle('active', isReg);
    document.getElementById('gateNameWrap')?.classList.toggle('hidden', !isReg);
    document.getElementById('gateConfirmWrap')?.classList.toggle('hidden', !isReg);
    document.getElementById('gatePassStrengthWrap')?.classList.toggle('hidden', !isReg);
    document.getElementById('gateMetaRow')?.classList.toggle('hidden', isReg);

    const title = document.getElementById('authGateTitle');
    const submitBtn = document.getElementById('gateSubmitBtn');
    const fb = document.getElementById('gateFeedback');
    if (title) title.textContent = isReg ? 'Create your OLC account' : 'Welcome back';
    if (submitBtn) submitBtn.textContent = isReg ? 'Create account' : 'Sign in';
    if (fb) {
      fb.textContent = '';
      fb.className = 'feedback-line';
    }
  }

  function updatePasswordStrength(pw) {
    const fill = document.getElementById('gatePassStrengthFill');
    const text = document.getElementById('gatePassStrengthText');
    if (!fill || !text) return;
    let score = 0;
    if (pw.length >= 4) score++;
    if (pw.length >= 8) score++;
    if (/[A-Z]/.test(pw) && /[0-9]/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;
    const pct = [0, 25, 50, 75, 100][score];
    const colors = ['transparent', '#ef4444', '#f59e0b', '#3b82f6', '#22c55e'];
    const labels = ['Enter a password', 'Weak', 'Fair', 'Good', 'Strong'];
    fill.style.width = `${pct}%`;
    fill.style.background = colors[score];
    text.textContent = labels[score];
  }

  function persistUserSession(remember = true) {
    const store = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;
    other.removeItem('olc_user');
    other.removeItem('olc_is_admin');
    store.setItem('olc_user', JSON.stringify(state.user));
    store.setItem('olc_is_admin', state.isAdmin ? '1' : '0');
    if (state.isAdmin) sessionStorage.setItem('olc_admin_pass', state.adminPassSession);
  }

  async function loginWithLinkedGoogleEmail(googleEmail, displayName = '') {
    const clean = String(googleEmail || '').trim().toLowerCase();
    if (!clean || !clean.includes('@')) throw new Error('Enter a valid Google email.');

    const link = await rtdb(`/google_links/${encodeEmailKey(clean)}`).catch(() => null);
    const targetEmail = link?.primaryEmail || clean;
    const targetKey = encodeEmailKey(targetEmail);
    let existing = await rtdb(`/users/${targetKey}`).catch(() => null);

    if (!existing) {
      // Auto-create account with Google OAuth — no password required
      const isAdmin = clean === ADMIN_EMAIL;
      existing = {
        email: clean,
        name: String(displayName || '').trim() || clean.split('@')[0],
        role: isAdmin ? 'admin' : 'user',
        tier: isAdmin ? 'infinity' : 'free',
        unlimited: isAdmin,
        isLifetime: isAdmin,
        expiresAt: null,
        authProvider: 'google',
        linkedGoogleEmail: clean,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      await rtdb(`/users/${targetKey}`, 'PUT', existing);
      await rtdb(`/google_links/${encodeEmailKey(clean)}`, 'PUT', {
        primaryEmail: clean,
        googleEmail: clean,
        linkedAt: Date.now()
      });
    } else if (!link?.primaryEmail) {
      await rtdb(`/google_links/${encodeEmailKey(clean)}`, 'PUT', {
        primaryEmail: existing.email,
        googleEmail: clean,
        linkedAt: Date.now()
      }).catch(() => {});
    }

    state.user = { ...existing };
    delete state.user.passwordHash;
    state.isAdmin = existing.email === ADMIN_EMAIL || existing.role === 'admin';
    persistUserSession(true);

    if (new URLSearchParams(window.location.search).get('desktop_auth') === '1') {
      // OLC Desktop signs in with the one-time code from the Account page.
      history.replaceState(null, '', '/');
      updateGateAndShell();
      switchTab('account');
      document.getElementById('genDesktopCodeBtn')?.click();
      document.getElementById('desktopLoginCodeBox')?.scrollIntoView({ block: 'center' });
    } else {
      updateGateAndShell();
      switchTab('workspace');
    }
    await Promise.all([loadUserChatsAndMemory(), refreshAccountView()]);
    await processPendingRedeem();
  }

  async function getFirebaseAuthKit() {
    const [{ initializeApp, getApps }, authMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js')
    ]);
    const app = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
    return { auth: authMod.getAuth(app), authMod };
  }

  async function saveLinkedGoogleToAccount(googleEmail) {
    const clean = String(googleEmail || '').trim().toLowerCase();
    if (!clean || !state.user?.email) return;
    if (state.user.linkedGoogleEmail) {
      await rtdb(`/google_links/${encodeEmailKey(state.user.linkedGoogleEmail)}`, 'DELETE').catch(() => {});
    }
    state.user.linkedGoogleEmail = clean;
    state.user.updatedAt = Date.now();
    await rtdb(`/users/${encodeEmailKey(state.user.email)}`, 'PATCH', { linkedGoogleEmail: clean, updatedAt: Date.now() });
    await rtdb(`/google_links/${encodeEmailKey(clean)}`, 'PUT', {
      primaryEmail: state.user.email,
      googleEmail: clean,
      linkedAt: Date.now()
    });
    persistUserSession(true);
    refreshAccountView();
  }

  async function runGoogleOAuthFlow(intent = 'login') {
    const { auth, authMod } = await getFirebaseAuthKit();
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    sessionStorage.setItem('olc_oauth_intent', intent);

    try {
      const cred = await authMod.signInWithPopup(auth, provider);
      sessionStorage.removeItem('olc_oauth_intent');
      return String(cred.user?.email || '').trim().toLowerCase();
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
        await authMod.signInWithRedirect(auth, provider);
        return null;
      }
      throw err;
    }
  }

  async function handleGoogleRedirectIfAny() {
    try {
      const { auth, authMod } = await getFirebaseAuthKit();
      const res = await authMod.getRedirectResult(auth);
      if (!res?.user?.email) return;
      const googleEmail = String(res.user.email).trim().toLowerCase();
      const intent = sessionStorage.getItem('olc_oauth_intent') || 'login';
      sessionStorage.removeItem('olc_oauth_intent');
      if (intent === 'link' && state.user) {
        await saveLinkedGoogleToAccount(googleEmail);
        const fb = document.getElementById('linkGoogleFeedback');
        if (fb) { fb.textContent = `Linked ${googleEmail} via Google OAuth!`; fb.className = 'feedback-line ok'; }
        switchTab('account');
      } else {
        await loginWithLinkedGoogleEmail(googleEmail);
      }
    } catch (err) {
      const fb = document.getElementById('gateFeedback');
      if (fb && err?.message) {
        fb.textContent = formatGoogleOAuthError(err);
        fb.className = 'feedback-line err';
      }
    }
  }

  function formatGoogleOAuthError(err) {
    const code = err?.code || '';
    if (code === 'auth/operation-not-allowed') {
      return 'Google OAuth is disabled in Firebase Console. Enable Google in Authentication -> Sign-in method (project olc-ai-desktop).';
    }
    if (code === 'auth/unauthorized-domain') {
      return 'Add this domain to Firebase Console -> Authentication -> Settings -> Authorized domains.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Google OAuth window was closed.';
    }
    return err?.message || 'Google OAuth failed.';
  }

  async function authenticateWithGoogle() {
    const fb = document.getElementById('gateFeedback');
    const btn = document.getElementById('googleSoonBtn');
    try {
      if (btn) {
        btn.disabled = true;
        btn.classList.add('is-verifying');
      }
      if (fb) { fb.textContent = 'Opening Google OAuth...'; fb.className = 'feedback-line'; }
      const googleEmail = await runGoogleOAuthFlow('login');
      if (googleEmail) await loginWithLinkedGoogleEmail(googleEmail);
    } catch (err) {
      if (fb) { fb.textContent = formatGoogleOAuthError(err); fb.className = 'feedback-line err'; }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-verifying');
      }
    }
  }

  async function authenticateUser(actionOverride) {
    const action = actionOverride || state.authMode || 'login';
    const email = document.getElementById('gateEmail').value.trim().toLowerCase();
    const password = document.getElementById('gatePassword').value;
    const nameVal = (document.getElementById('gateName')?.value || '').trim();
    const confirmVal = document.getElementById('gateConfirmPassword')?.value || '';
    const remember = document.getElementById('gateRemember')?.checked !== false;
    const fb = document.getElementById('gateFeedback');
    const submitBtn = document.getElementById('gateSubmitBtn');

    if (!email || !email.includes('@')) {
      fb.textContent = 'Enter a valid email address.';
      fb.className = 'feedback-line err';
      return;
    }
    if (!password || password.length < 4) {
      fb.textContent = 'Password must be at least 4 characters.';
      fb.className = 'feedback-line err';
      return;
    }
    if (action === 'register' && password !== confirmVal) {
      fb.textContent = 'Passwords do not match.';
      fb.className = 'feedback-line err';
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = action === 'register' ? 'Creating account...' : 'Signing in...';
    }
    fb.textContent = '';

    try {
      const passHash = await sha256(password);
      const key = encodeEmailKey(email);
      let existing = await rtdb(`/users/${key}`).catch(() => null);

      if (email === ADMIN_EMAIL) {
        const expected = existing?.passwordHash || DEFAULT_ADMIN_PASS_SHA256;
        if (passHash !== expected) {
          fb.textContent = 'Invalid admin password.';
          fb.className = 'feedback-line err';
          return;
        }
        const adminRec = {
          email: ADMIN_EMAIL,
          name: 'Root Admin',
          role: 'admin',
          tier: 'infinity',
          unlimited: true,
          passwordHash: expected,
          isLifetime: true,
          expiresAt: null,
          updatedAt: Date.now()
        };
        await rtdb(`/users/${key}`, 'PUT', adminRec).catch(() => {});
        state.user = { ...adminRec };
        delete state.user.passwordHash;
        state.isAdmin = true;
        state.adminPassSession = password;
      } else if (action === 'register') {
        if (existing) {
          fb.textContent = 'Account already exists. Switch to Sign In.';
          fb.className = 'feedback-line err';
          return;
        }
        const userRec = {
          email,
          name: nameVal || email.split('@')[0],
          role: 'user',
          tier: 'free',
          unlimited: false,
          passwordHash: passHash,
          isLifetime: false,
          expiresAt: null,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        await rtdb(`/users/${key}`, 'PUT', userRec);
        state.user = { ...userRec };
        delete state.user.passwordHash;
        state.isAdmin = false;
      } else {
        if (!existing) {
          fb.textContent = 'No account found with this email. Switch to Create Account.';
          fb.className = 'feedback-line err';
          return;
        }
        if (existing.passwordHash && existing.passwordHash !== passHash) {
          fb.textContent = 'Incorrect password.';
          fb.className = 'feedback-line err';
          return;
        }
        if (!existing.passwordHash) {
          existing.passwordHash = passHash;
          await rtdb(`/users/${key}`, 'PUT', existing).catch(() => {});
        }
        state.user = { ...existing };
        delete state.user.passwordHash;
        state.isAdmin = false;
      }

      persistUserSession(remember);
      updateGateAndShell();
      switchTab('workspace');
      await Promise.all([loadUserChatsAndMemory(), refreshAccountView()]);
      await processPendingRedeem();
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = state.authMode === 'register' ? 'Create account' : 'Sign in';
      }
    }
  }

  function bindEvents() {
    document.getElementById('tabSignIn')?.addEventListener('click', () => setAuthMode('login'));
    document.getElementById('tabRegister')?.addEventListener('click', () => setAuthMode('register'));
    document.getElementById('googleSoonBtn')?.addEventListener('click', authenticateWithGoogle);
    document.getElementById('authGateForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      authenticateUser();
    });
    document.getElementById('gateTogglePass')?.addEventListener('click', () => {
      const inp = document.getElementById('gatePassword');
      const btn = document.getElementById('gateTogglePass');
      if (!inp || !btn) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
    });
    document.getElementById('gatePassword')?.addEventListener('input', (e) => {
      updatePasswordStrength(e.target.value);
    });
    document.getElementById('gateForgotBtn')?.addEventListener('click', () => {
      const fb = document.getElementById('gateFeedback');
      fb.textContent = 'Sign in and change your password in the Account tab, or contact admin.';
      fb.className = 'feedback-line';
    });

    document.getElementById('wsRemoteDisconnectBtn')?.addEventListener('click', () => {
      state.remoteMode = false;
      state.selectedRemoteDeviceId = null;
      updateRemoteUI();
    });
    document.getElementById('wsRemoteUpBtn')?.addEventListener('click', () => {
      if (state.remoteParentDir) browseRemoteDir(state.remoteParentDir);
    });
    document.getElementById('wsRemoteSetCwdBtn')?.addEventListener('click', () => {
      if (state.remoteBrowseDir) setRemoteCwd(state.remoteBrowseDir);
    });
    document.getElementById('wsRemoteRefreshDirBtn')?.addEventListener('click', () => {
      browseRemoteDir(state.remoteBrowseDir || null);
    });

    document.getElementById('rtRefreshDevicesBtn')?.addEventListener('click', refreshRemoteStatus);
    document.getElementById('rtUpBtn')?.addEventListener('click', () => {
      if (state.remoteParentDir) browseRemoteDir(state.remoteParentDir);
    });
    document.getElementById('rtRefreshBtn')?.addEventListener('click', () => {
      browseRemoteDir(state.remoteBrowseDir || null);
    });
    document.getElementById('rtSetCwdBtn')?.addEventListener('click', () => {
      if (state.remoteBrowseDir) setRemoteCwd(state.remoteBrowseDir);
    });
    document.getElementById('rtOpenChatBtn')?.addEventListener('click', () => {
      const inp = document.getElementById('rtChatInput');
      inp?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      inp?.focus();
    });
    const rtUploadInput = document.getElementById('rtUploadInput');
    document.getElementById('rtUploadBtn')?.addEventListener('click', () => rtUploadInput?.click());
    rtUploadInput?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      rtUploadInput.value = '';
      if (files.length) await uploadFilesToRemoteFolder(files);
    });
    const rtChatFileInput = document.getElementById('rtChatFileInput');
    document.getElementById('rtChatUploadBtn')?.addEventListener('click', () => rtChatFileInput?.click());
    rtChatFileInput?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      for (const file of files) {
        if (file.type.startsWith('image/')) {
          const dataUrl = await new Promise((res) => {
            const reader = new FileReader();
            reader.onload = () => res(reader.result);
            reader.readAsDataURL(file);
          });
          state.remoteAttachments.push({ name: file.name, mimeType: file.type, base64: String(dataUrl).split(',')[1] });
        } else {
          const textContent = await file.text();
          state.remoteAttachments.push({ name: file.name, mimeType: file.type || 'text/plain', textContent });
        }
      }
      rtChatFileInput.value = '';
      renderRemoteUploadChips();
    });
    document.getElementById('rtChatSendBtn')?.addEventListener('click', () => {
      if (state.rtGenerating) interruptRemoteGeneration();
      else handleRemoteSend();
    });
    const rtChatInput = document.getElementById('rtChatInput');
    rtChatInput?.addEventListener('input', () => {
      rtChatInput.style.height = 'auto';
      rtChatInput.style.height = Math.min(120, rtChatInput.scrollHeight) + 'px';
    });
    rtChatInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleRemoteSend();
      }
    });
    document.getElementById('rtCaptureBtn')?.addEventListener('click', async () => {
      const wrap = document.getElementById('rtScreenWrap');
      const img = document.getElementById('rtScreenImg');
      try {
        const res = await sendRemoteJob({ type: 'capture_screen' }, 20000);
        if (res.imageBase64 && img && wrap) {
          img.src = `data:image/png;base64,${res.imageBase64}`;
          wrap.classList.remove('hidden');
        }
      } catch (err) {
        alert(err.message);
      }
    });
    document.getElementById('rtCmdRunBtn')?.addEventListener('click', async () => {
      const inp = document.getElementById('rtCmdInput');
      const out = document.getElementById('rtCmdOutput');
      const cmd = (inp?.value || '').trim();
      if (!cmd || !out) return;
      out.classList.remove('hidden');
      out.textContent = `$ ${cmd}\nRunning...`;
      try {
        const res = await sendRemoteJob({ type: 'run_command', command: cmd, path: state.remoteBrowseDir || null }, 30000);
        const text = [res.stdout, res.stderr, res.error].filter(Boolean).join('\n').trim();
        out.textContent = `$ ${cmd}\n${text || '(completed with no output)'}`;
      } catch (err) {
        out.textContent = `$ ${cmd}\nError: ${err.message}`;
      }
    });

    document.querySelectorAll('.nav-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
    document.querySelector('.brand-group')?.addEventListener('click', () => switchTab('workspace'));
    document.getElementById('headerAccountBtn')?.addEventListener('click', () => switchTab('account'));
    document.getElementById('sidebarProfileBtn')?.addEventListener('click', () => switchTab('account'));
    document.getElementById('jumpDownloadsBtn')?.addEventListener('click', () => switchTab('downloads'));
    document.getElementById('profileDownloadBtn')?.addEventListener('click', () => switchTab('downloads'));

    document.getElementById('popupDownloadNowBtn')?.addEventListener('click', () => {
      document.getElementById('download25mModal')?.classList.add('hidden');
      switchTab('downloads');
    });
    document.getElementById('popupDismiss25mBtn')?.addEventListener('click', () => {
      document.getElementById('download25mModal')?.classList.add('hidden');
    });

    document.querySelectorAll('.gpt-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.gpt-mode-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.mode = btn.dataset.mode;
      });
    });

    document.querySelectorAll('.gpt-starter').forEach((btn) => btn.addEventListener('click', () => handleWebSend(btn.dataset.prompt)));
    document.getElementById('newChatBtn')?.addEventListener('click', () => {
      const chat = { id: 'wc_' + Date.now(), title: 'New chat', messages: [], updatedAt: Date.now() };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
      renderWebChatList();
      renderWebMessages();
    });

    const uploadInput = document.getElementById('webFileInput');
    document.getElementById('webUploadBtn')?.addEventListener('click', () => uploadInput?.click());
    uploadInput?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      for (const file of files) {
        if (file.type.startsWith('image/')) {
          const dataUrl = await new Promise((res) => {
            const reader = new FileReader();
            reader.onload = () => res(reader.result);
            reader.readAsDataURL(file);
          });
          state.attachments.push({ name: file.name, mimeType: file.type, base64: String(dataUrl).split(',')[1] });
        } else {
          const textContent = await file.text();
          state.attachments.push({ name: file.name, mimeType: file.type || 'text/plain', textContent });
        }
      }
      uploadInput.value = '';
      renderUploadChips();
    });

    const promptInput = document.getElementById('wsPromptInput');
    promptInput?.addEventListener('input', () => {
      promptInput.style.height = 'auto';
      promptInput.style.height = Math.min(170, promptInput.scrollHeight) + 'px';
    });
    promptInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleWebSend();
      }
    });
    document.getElementById('wsSendBtn')?.addEventListener('click', () => {
      if (state.isGenerating) interruptWebGeneration();
      else handleWebSend();
    });

    if (window.initOlcVoiceMode) {
      state.voiceController = window.initOlcVoiceMode({
        onSendVoiceText: (spokenText, voiceMeta) => handleWebSend(spokenText, voiceMeta)
      });
    }
    document.getElementById('webVoiceBtn')?.addEventListener('click', () => state.voiceController?.open());

    document.getElementById('closeHtmlPreviewBtn')?.addEventListener('click', () => {
      document.getElementById('htmlPreviewModal')?.classList.add('hidden');
    });
    document.getElementById('publishHtmlBtn')?.addEventListener('click', async () => {
      const slug = (document.getElementById('publishSlugInput')?.value || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      const status = document.getElementById('publishStatusLine');
      if (!slug || slug.length < 2) {
        if (status) { status.textContent = 'Enter a slug (min 2 chars).'; status.className = 'feedback-line err'; }
        return;
      }
      await rtdb(`/sites/${slug}`, 'PUT', {
        slug,
        html: currentPreviewHtml,
        ownerEmail: state.user?.email || 'anonymous',
        updatedAt: Date.now()
      });
      if (status) {
        status.innerHTML = `Published! <a href="https://olcai.web.app/${slug}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);text-decoration:underline;">https://olcai.web.app/${slug}</a>`;
        status.className = 'feedback-line ok';
      }
      if (state.isAdmin) refreshAdminLedger();
    });
    document.getElementById('refreshUsersBtn')?.addEventListener('click', refreshAdminLedger);

    document.querySelectorAll('.download-action').forEach((btn) => btn.addEventListener('click', () => triggerDownload(btn.dataset.platform)));

    document.getElementById('logoutBtn')?.addEventListener('click', () => {
      state.user = null;
      state.isAdmin = false;
      state.adminPassSession = '';
      state.chats = [];
      state.memoryNotes = [];
      localStorage.removeItem('olc_user');
      localStorage.removeItem('olc_is_admin');
      sessionStorage.removeItem('olc_admin_pass');
      updateGateAndShell();
    });

    document.getElementById('reportSendBtn')?.addEventListener('click', sendReport);
    document.getElementById('deleteAccountBtn')?.addEventListener('click', () => {
      document.getElementById('deleteAccountInput').value = '';
      document.getElementById('deleteAccountPass').value = '';
      document.getElementById('deleteAccountFeedback').textContent = '';
      document.getElementById('deleteAccountDialog').showModal();
    });
    document.getElementById('deleteAccountConfirmBtn')?.addEventListener('click', deleteAccount);
    document.querySelectorAll('dialog [data-close-dialog]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

    document.getElementById('changePassBtn')?.addEventListener('click', async () => {
      const curr = document.getElementById('currPassInput').value;
      const next = document.getElementById('newPassInput').value;
      const fb = document.getElementById('changePassFeedback');
      if (!next || next.length < 4) {
        fb.textContent = 'New password must be at least 4 characters.';
        fb.className = 'feedback-line err';
        return;
      }
      const key = encodeEmailKey(state.user.email);
      const rec = await rtdb(`/users/${key}`).catch(() => null);
      if (rec?.passwordHash && rec.passwordHash !== (await sha256(curr))) {
        fb.textContent = 'Current password is incorrect.';
        fb.className = 'feedback-line err';
        return;
      }
      await rtdb(`/users/${key}`, 'PATCH', { passwordHash: await sha256(next), updatedAt: Date.now() });
      if (state.isAdmin) {
        state.adminPassSession = next;
        sessionStorage.setItem('olc_admin_pass', next);
      }
      document.getElementById('currPassInput').value = '';
      document.getElementById('newPassInput').value = '';
      fb.textContent = 'Password updated in database.';
      fb.className = 'feedback-line ok';
    });

    document.getElementById('linkGoogleBtn')?.addEventListener('click', async () => {
      const fb = document.getElementById('linkGoogleFeedback');
      try {
        if (fb) { fb.textContent = 'Opening Google OAuth...'; fb.className = 'feedback-line'; }
        const googleEmail = await runGoogleOAuthFlow('link');
        if (googleEmail) {
          await saveLinkedGoogleToAccount(googleEmail);
          if (fb) { fb.textContent = `Linked ${googleEmail} via Google OAuth!`; fb.className = 'feedback-line ok'; }
        }
      } catch (err) {
        if (fb) { fb.textContent = formatGoogleOAuthError(err); fb.className = 'feedback-line err'; }
      }
    });

    document.getElementById('unlinkGoogleBtn')?.addEventListener('click', async () => {
      const fb = document.getElementById('linkGoogleFeedback');
      if (state.user?.linkedGoogleEmail) {
        await rtdb(`/google_links/${encodeEmailKey(state.user.linkedGoogleEmail)}`, 'DELETE').catch(() => {});
        delete state.user.linkedGoogleEmail;
        await rtdb(`/users/${encodeEmailKey(state.user.email)}`, 'PATCH', { linkedGoogleEmail: null, updatedAt: Date.now() });
        persistUserSession(true);
      }
      if (fb) { fb.textContent = 'Google account unlinked.'; fb.className = 'feedback-line'; }
      refreshAccountView();
    });

    document.getElementById('clearMemoryBtn')?.addEventListener('click', async () => {
      if (!state.user?.email) return;
      state.memoryNotes = [];
      await rtdb(`/memory/${encodeEmailKey(state.user.email)}`, 'PUT', { notes: [], updatedAt: Date.now() }).catch(() => {});
      refreshAccountView();
    });

    state.refreshApiKeys = refreshApiKeys;
    async function refreshApiKeys() {
      if (!state.user?.email) return;
      const listEl = document.getElementById('apiKeysList');
      const pill = document.getElementById('apiKeyCountPill');
      if (!listEl) return;
      const isAdmin = isUnlimitedUser(state.user);
      try {
        const all = (await rtdb('/api_keys').catch(() => ({}))) || {};
        const mine = Object.values(all)
          .filter((k) => k && k.ownerEmail === state.user.email)
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        if (pill) pill.textContent = isAdmin ? `${mine.length} / ∞ KEYS` : `${mine.length} / 5 KEYS`;
        listEl.innerHTML = mine.length
          ? mine.map((k) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px;">
                <div style="min-width:0;">
                  <div style="font-weight:600;">${String(k.name || 'API Key').replace(/</g, '&lt;')} <small class="muted-text">(${k.model || 'all'})</small></div>
                  <div style="font-family:monospace;color:var(--muted);font-size:11px;">${k.prefix || k.key?.slice(0, 16) + '...'} · Calls: ${k.usageCount || 0}</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <button type="button" class="btn-ghost mini-btn copy-apikey-btn" data-key="${k.key}">Copy</button>
                  <button type="button" class="btn-ghost mini-btn del-apikey-btn" data-id="${k.id}" style="color:#fca5a5;">Delete</button>
                </div>
              </div>
            `).join('')
          : '<div class="muted-text" style="font-size:12px;">No API keys yet. Create one above for your website!</div>';
        listEl.querySelectorAll('.copy-apikey-btn').forEach((b) => {
          b.onclick = () => {
            navigator.clipboard?.writeText(b.dataset.key).catch(() => {});
            b.textContent = 'Copied!';
            setTimeout(() => { b.textContent = 'Copy'; }, 1500);
          };
        });
        listEl.querySelectorAll('.del-apikey-btn').forEach((b) => {
          b.onclick = async () => {
            await rtdb(`/api_keys/${encodeURIComponent(b.dataset.id)}`, 'DELETE').catch(() => {});
            refreshApiKeys();
          };
        });
      } catch (_) {}
    }

    document.getElementById('createApiKeyBtn')?.addEventListener('click', async () => {
      if (!state.user?.email) return;
      const name = (document.getElementById('newApiKeyName')?.value || '').trim() || 'Website API Key';
      const model = document.getElementById('newApiKeyModel')?.value || 'all';
      const fb = document.getElementById('apiKeysFeedback');
      const isAdmin = isUnlimitedUser(state.user);
      const all = (await rtdb('/api_keys').catch(() => ({}))) || {};
      const mine = Object.values(all).filter((k) => k && k.ownerEmail === state.user.email);
      if (!isAdmin && mine.length >= 5) {
        if (fb) { fb.textContent = 'Regular users can create up to 5 API keys. Delete one first.'; fb.className = 'feedback-line err'; }
        return;
      }
      const keyId = 'key_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      const randHex = Array.from(crypto.getRandomValues(new Uint8Array(20))).map((b) => b.toString(16).padStart(2, '0')).join('');
      const secret = 'olc_live_' + randHex;
      const rec = {
        id: keyId,
        key: secret,
        prefix: secret.slice(0, 16) + '...',
        name,
        model,
        ownerEmail: state.user.email,
        isAdminKey: isAdmin,
        usageCount: 0,
        createdAt: Date.now(),
        lastUsedAt: null
      };
      await rtdb(`/api_keys/${keyId}`, 'PUT', rec);
      document.getElementById('newApiKeyName').value = '';
      if (fb) { fb.textContent = `Created key! Copy it now: ${secret}`; fb.className = 'feedback-line ok'; }
      refreshApiKeys();
    });

    document.getElementById('generateCodesBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      const tier = document.getElementById('genTier').value;
      const durationVal = document.getElementById('genDuration').value;
      const creditsAmount = Math.max(1, Math.round(Number(document.getElementById('genCreditsAmount')?.value || 1000)));
      const count = Math.max(1, Number(document.getElementById('genCount').value || 1));
      const box = document.getElementById('generatedCodesBox');

      const existingMap = (await rtdb('/codes').catch(() => ({}))) || {};
      const existingSet = new Set(Object.keys(existingMap));
      const lines = [];
      const patch = {};

      const codeTypeVal = document.getElementById('genCodeType')?.value || 'subscription';
      const isCreditsCode = tier === 'credits' || codeTypeVal.startsWith('credits_');
      const finalCreditsAmount = codeTypeVal.startsWith('credits_')
        ? Number(codeTypeVal.split('_')[1] || creditsAmount)
        : (isCreditsCode ? creditsAmount : (tier === 'pro' ? 25 : 0));
      for (let i = 0; i < count; i++) {
        const c = gen11Char(existingSet);
        existingSet.add(c);
        patch[c] = {
          code: c,
          type: isCreditsCode ? 'credits' : 'tier',
          creditsAmount: finalCreditsAmount,
          tier: isCreditsCode ? 'credits' : tier,
          durationDays: durationVal === 'lifetime' ? null : Number(durationVal),
          source: 'bytestore.web.app',
          status: 'unused',
          createdAt: Date.now(),
          redeemedBy: null
        };
        lines.push(c);
      }
      await rtdb('/codes', 'PATCH', patch);
      box.value = lines.join('\n');
      refreshAdminLedger();
    });

    document.getElementById('adminAddCreditsBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      const targetEmail = document.getElementById('subTargetEmail').value.trim().toLowerCase();
      const amount = Math.max(0, Math.round(Number(document.getElementById('adminCreditsAmount')?.value || 0)));
      const fb = document.getElementById('subControlFeedback');
      if (!targetEmail) {
        fb.textContent = 'Enter a user email.';
        fb.className = 'feedback-line err';
        return;
      }
      const key = encodeEmailKey(targetEmail);
      const existing = (await rtdb(`/users/${key}`).catch(() => null)) || { email: targetEmail, role: 'user', tier: 'free', credits: 100 };
      const nextCredits = targetEmail === ADMIN_EMAIL ? null : Math.max(0, Number(existing.credits ?? 100)) + amount;
      await rtdb(`/users/${key}`, 'PATCH', { email: targetEmail, credits: nextCredits, updatedAt: Date.now() });
      fb.textContent = targetEmail === ADMIN_EMAIL ? 'Admin has unlimited credits.' : `Added +${amount} credits to ${targetEmail} (Balance: ${nextCredits})`;
      fb.className = 'feedback-line ok';
    });

    document.getElementById('adminCreateKeyBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      const targetEmail = (document.getElementById('adminKeyTargetEmail')?.value || '').trim().toLowerCase() || ADMIN_EMAIL;
      const name = (document.getElementById('adminKeyName')?.value || '').trim() || 'OLC Admin API Key';
      const model = document.getElementById('adminKeyModel')?.value || 'all';
      const outEl = document.getElementById('adminKeyOutput');
      const keyId = 'key_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      const randHex = Array.from(crypto.getRandomValues(new Uint8Array(20))).map((b) => b.toString(16).padStart(2, '0')).join('');
      const secret = 'olc_live_' + randHex;
      await rtdb(`/api_keys/${keyId}`, 'PUT', {
        id: keyId,
        key: secret,
        prefix: secret.slice(0, 16) + '...',
        name,
        model,
        ownerEmail: targetEmail,
        isAdminKey: targetEmail === ADMIN_EMAIL,
        usageCount: 0,
        createdAt: Date.now(),
        lastUsedAt: null
      });
      if (outEl) {
        outEl.textContent = `Generated key for ${targetEmail} (${model}): ${secret}`;
        outEl.className = 'feedback-line ok';
      }
      refreshApiKeys();
    });

    document.getElementById('copyCodesBtn')?.addEventListener('click', () => {
      const box = document.getElementById('generatedCodesBox');
      if (box.value) navigator.clipboard?.writeText(box.value);
    });
    document.getElementById('copyRedeemLinksBtn')?.addEventListener('click', () => {
      const box = document.getElementById('generatedCodesBox');
      if (!box.value) return;
      const links = box.value.split(/\r?\n/).map((c) => c.trim()).filter(Boolean)
        .map((c) => `https://olcai.web.app/#redeem=${c}`).join('\n');
      navigator.clipboard?.writeText(links);
    });

    document.getElementById('applySubBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      const targetEmail = document.getElementById('subTargetEmail').value.trim().toLowerCase();
      const tier = document.getElementById('subTargetTier').value;
      const durationVal = document.getElementById('subTargetDuration').value;
      const fb = document.getElementById('subControlFeedback');

      if (!targetEmail) {
        fb.textContent = 'Enter a user email.';
        fb.className = 'feedback-line err';
        return;
      }

      const finalTier = targetEmail === ADMIN_EMAIL ? 'infinity' : tier;
      const key = encodeEmailKey(targetEmail);
      const existing = (await rtdb(`/users/${key}`).catch(() => null)) || {};
      const userRec = {
        ...existing,
        email: targetEmail,
        role: targetEmail === ADMIN_EMAIL ? 'admin' : 'user',
        tier: finalTier,
        unlimited: finalTier === 'infinity',
        isLifetime: finalTier === 'infinity' || (finalTier !== 'free' && durationVal === 'lifetime'),
        expiresAt: finalTier === 'free' || finalTier === 'infinity' || durationVal === 'lifetime'
          ? null
          : Date.now() + Number(durationVal) * 86400000,
        updatedAt: Date.now()
      };
      await rtdb(`/users/${key}`, 'PUT', userRec);
      fb.textContent = `Updated ${targetEmail} -> ${finalTier.toUpperCase()}`;
      fb.className = 'feedback-line ok';
    });

    document.getElementById('redeemBtn')?.addEventListener('click', async () => {
      const code = document.getElementById('redeemCodeInput').value.trim().toUpperCase();
      const fb = document.getElementById('redeemFeedback');
      if (!/^[A-Z0-9]{11}$/.test(code)) {
        fb.textContent = 'Code must be exactly 11 letters and numbers.';
        fb.className = 'feedback-line err';
        return;
      }
      const rec = await rtdb(`/codes/${code}`).catch(() => null);
      if (!rec) {
        fb.textContent = 'Code not found. Purchase codes on bytestore.web.app.';
        fb.className = 'feedback-line err';
        return;
      }
      if (rec.status === 'redeemed') {
        fb.textContent = 'This code was already redeemed.';
        fb.className = 'feedback-line err';
        return;
      }

      const isAdmin = isUnlimitedUser(state.user);
      if (rec.type === 'credits' || Number(rec.creditsAmount) > 0) {
        const addAmt = Math.max(1, Math.round(Number(rec.creditsAmount || 0)));
        if (!isAdmin) {
          state.user.credits = Math.max(0, Number(state.user.credits ?? 100)) + addAmt;
        }
        fb.textContent = isAdmin ? 'Admin already has unlimited credits!' : `Added +${addAmt} credits! Balance: ${state.user.credits}`;
      } else {
        state.user.tier = isAdmin ? 'infinity' : rec.tier;
        state.user.unlimited = state.user.tier === 'infinity';
        state.user.isLifetime = state.user.unlimited || rec.durationDays === null;
        state.user.expiresAt = state.user.isLifetime ? null : Date.now() + rec.durationDays * 86400000;
        const bonus = state.user.tier === 'max' ? 5000 : (state.user.tier === 'pro' ? 1000 : 0);
        if (!isAdmin && bonus > 0) {
          state.user.credits = Math.max(0, Number(state.user.credits ?? 100)) + bonus;
        }
        fb.textContent = `Activated ${state.user.tier.toUpperCase()} subscription${bonus ? ` (+${bonus} credits)` : ''}!`;
      }
      state.user.redeemedCode = code;
      state.user.updatedAt = Date.now();

      await rtdb(`/users/${encodeEmailKey(state.user.email)}`, 'PATCH', state.user);
      await rtdb(`/codes/${code}`, 'PATCH', {
        status: 'redeemed',
        redeemedBy: state.user.email,
        redeemedAt: Date.now()
      });

      localStorage.setItem('olc_user', JSON.stringify(state.user));
      fb.className = 'feedback-line ok';
      updateGateAndShell();
      refreshAccountView();
    });

    document.getElementById('refreshAdminBtn')?.addEventListener('click', refreshAdminLedger);
    document.getElementById('removeAllCodesBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      if (!confirm('Remove ALL generated subscription codes?')) return;
      const btn = document.getElementById('removeAllCodesBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Removing...'; }
      try {
        await rtdb('/codes', 'DELETE');
        const box = document.getElementById('generatedCodesBox');
        if (box) box.value = '';
        await refreshAdminLedger();
      } catch (err) {
        alert(err.message || 'Failed to remove all codes');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Remove All Codes'; }
      }
    });
    document.getElementById('saveAdminProxyBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      const url = (document.getElementById('adminProxyUrlInput')?.value || '').trim();
      const fb = document.getElementById('adminProxyFeedback');
      await rtdb('/config/cloudProxyUrl', 'PUT', url || null);
      if (fb) {
        fb.textContent = url ? 'Saved Free Proxy URL to database.' : 'Cleared Proxy URL.';
        fb.className = 'feedback-line ok';
      }
    });
    document.getElementById('webSearchToggleBtn')?.addEventListener('click', (e) => {
      state.webSearch = !state.webSearch;
      e.currentTarget.classList.toggle('active', state.webSearch);
    });
    document.getElementById('webPersonaSelect')?.addEventListener('change', (e) => {
      state.persona = e.target.value || 'default';
    });
    syncWebModelAccess();

    document.getElementById('genDesktopCodeBtn')?.addEventListener('click', async () => {
      if (!state.user?.email) return;
      const box = document.getElementById('desktopLoginCodeBox');
      const fb = document.getElementById('desktopLoginCodeFeedback');
      const btn = document.getElementById('genDesktopCodeBtn');
      if (btn) btn.disabled = true;
      try {
        let code = '';
        for (let i = 0; i < 12; i++) code += Math.floor(Math.random() * 10);
        await rtdb(`/desktop_login_codes/${code}`, 'PUT', {
          email: state.user.email,
          createdAt: Date.now(),
          expiresAt: Date.now() + 10 * 60 * 1000
        });
        if (box) box.value = code.replace(/(\d{4})(\d{4})(\d{4})/, '$1-$2-$3');
        if (fb) {
          fb.textContent = 'Valid for 10 minutes (one-time use) in OLC Desktop.';
          fb.className = 'feedback-line ok';
        }
      } catch (err) {
        if (fb) {
          fb.textContent = err.message || 'Could not generate code';
          fb.className = 'feedback-line err';
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    document.getElementById('copyDesktopCodeBtn')?.addEventListener('click', () => {
      const box = document.getElementById('desktopLoginCodeBox');
      const val = (box?.value || '').replace(/-/g, '').trim();
      if (!val) return;
      navigator.clipboard?.writeText(val);
      const btn = document.getElementById('copyDesktopCodeBtn');
      if (btn) {
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      }
    });

    document.getElementById('saveAdminApkBtn')?.addEventListener('click', async () => {
      if (!state.isAdmin) return;
      const url = (document.getElementById('adminApkUrlInput')?.value || '').trim();
      const fb = document.getElementById('adminApkFeedback');
      await rtdb('/config/androidApkUrl', 'PUT', url || null);
      if (fb) {
        fb.textContent = url ? 'Saved Android APK URL to database.' : 'Cleared Android APK URL.';
        fb.className = 'feedback-line ok';
      }
    });

    const savedTheme = localStorage.getItem('olc_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', savedTheme);
    const themeSel = document.getElementById('webThemeSelect');
    if (themeSel) {
      themeSel.value = savedTheme;
      themeSel.addEventListener('change', (e) => {
        const t = e.target.value || 'dark';
        document.documentElement.setAttribute('data-theme', t);
        localStorage.setItem('olc_theme', t);
      });
    }

    document.getElementById('webChatSearch')?.addEventListener('input', renderWebChatList);

    document.getElementById('webExportMdBtn')?.addEventListener('click', () => {
      const chat = getActiveChat();
      if (!chat || !chat.messages?.length) return;
      const lines = [`# ${chat.title || 'OLC Chat'}\n`];
      chat.messages.forEach((m, msgIdx) => {
        lines.push(`## ${m.role === 'user' ? 'You' : (m.modelDisplay || 'OLC')}\n\n${m.content || ''}\n`);
      });
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'olc.md';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });

    document.getElementById('sharedContinueBtn')?.addEventListener('click', async () => {
      const data = state.activeSharedChat;
      if (!data) return;
      if (!state.user) {
        sessionStorage.setItem('olc_pending_fork', JSON.stringify(data));
        history.replaceState(null, '', '#chat');
        document.getElementById('sharedChatView')?.classList.add('hidden');
        updateGateAndShell();
        return;
      }
      const forked = {
        id: 'wc_' + Date.now(),
        title: `${data.title || 'Shared Chat'} (Fork)`,
        messages: [...(data.messages || [])],
        updatedAt: Date.now()
      };
      state.chats.unshift(forked);
      state.activeChatId = forked.id;
      await saveChatToDatabase(forked);
      history.replaceState(null, '', '#chat');
      document.getElementById('sharedChatView')?.classList.add('hidden');
      updateGateAndShell();
      renderWebChatList();
      renderWebMessages();
    });

    document.getElementById('sharedOpenOlcBtn')?.addEventListener('click', () => {
      history.replaceState(null, '', '#chat');
      document.getElementById('sharedChatView')?.classList.add('hidden');
      updateGateAndShell();
    });
    window.addEventListener('hashchange', applyRouteFromHash);

    document.getElementById('webShareChatBtn')?.addEventListener('click', async () => {
      const chat = getActiveChat();
      if (!chat || !chat.messages?.length) return;
      const btn = document.getElementById('webShareChatBtn');
      const shareId = 'sh_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      try {
        await rtdb(`/shared_chats/${shareId}`, 'PUT', {
          id: shareId,
          title: chat.title || 'Shared OLC Chat',
          messages: chat.messages.slice(-60).map((m) => ({
            role: m.role,
            content: m.content,
            modelDisplay: m.modelDisplay || 'OLC'
          })),
          createdAt: Date.now()
        });
        const shareUrl = `https://olcai.web.app/#share/${shareId}`;
        await navigator.clipboard?.writeText(shareUrl).catch(() => {});
        if (btn) {
          btn.textContent = 'Link Copied!';
          setTimeout(() => { btn.textContent = 'Share'; }, 2000);
        }
      } catch (err) {
        alert(err.message || 'Could not share chat');
      }
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      state.deferredInstallPrompt = e;
    });
  }

  function captureRedeemFromUrl() {
    const hashMatch = window.location.hash.match(/redeem=([A-Z0-9]{11})/i);
    const queryMatch = new URLSearchParams(window.location.search).get('redeem');
    const code = (hashMatch?.[1] || queryMatch || '').trim().toUpperCase();
    if (/^[A-Z0-9]{11}$/.test(code)) {
      sessionStorage.setItem('olc_pending_redeem', code);
      const fb = document.getElementById('gateFeedback');
      if (fb && !state.user) {
        fb.textContent = `Sign in to activate ByteStore code: ${code}`;
        fb.className = 'feedback-line ok';
      }
    }
  }

  async function processPendingRedeem() {
    const code = sessionStorage.getItem('olc_pending_redeem');
    if (!code || !state.user) return;
    sessionStorage.removeItem('olc_pending_redeem');
    const inp = document.getElementById('redeemCodeInput');
    if (inp) inp.value = code;
    document.getElementById('redeemBtn')?.click();
    if (window.location.hash.includes('redeem=')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  async function bootApp() {
    const slug = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    if (slug && slug !== 'index.html' && /^[a-z0-9-_]+$/.test(slug)) {
      try {
        const site = await rtdb(`/sites/${slug}`);
        if (site && site.html) {
          document.open();
          document.write(site.html);
          document.close();
          return;
        }
      } catch (_) {}
    }

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    applyOSHints();
    bindEvents();
    captureRedeemFromUrl();
    window.addEventListener('hashchange', () => {
      captureRedeemFromUrl();
      processPendingRedeem();
    });
    updateGateAndShell();
    checkDatabaseAndBridge();
    if (await openSharedChatIfPresent()) return;
    await handleGoogleRedirectIfAny();
    if (state.user) {
      await loadUserChatsAndMemory();
      await processPendingRedeem();
    }
    // Surprise Feature: Spotlight Command Palette (Cmd/Ctrl + K)
    const cmdOverlay = document.createElement('div');
    cmdOverlay.id = 'webCommandPalette';
    cmdOverlay.className = 'modal-backdrop hidden';
    cmdOverlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);display:grid;place-items:center;z-index:9999;';
    cmdOverlay.innerHTML = `
      <div style="width:min(520px,92vw);background:var(--card,#1b1d22);border:1px solid var(--border,#2e313a);border-radius:14px;padding:12px;">
        <input type="text" id="webCmdPalInput" placeholder="Jump to tab, model, or theme (Cmd/Ctrl + K)..." style="width:100%;background:var(--bg,#121317);border:1px solid var(--border,#2e313a);border-radius:10px;padding:10px 12px;color:var(--text,#f4f4f5);font-size:13.5px;" />
        <div id="webCmdPalList" style="margin-top:8px;display:flex;flex-direction:column;gap:4px;max-height:260px;overflow-y:auto;"></div>
      </div>
    `;
    document.body.appendChild(cmdOverlay);
    const WEB_PALETTE = [
      { label: 'New Chat', run: () => document.getElementById('newChatBtn')?.click() },
      { label: 'Open Downloads & Plans', run: () => switchTab('downloads') },
      { label: 'Open Account & API Keys', run: () => switchTab('account') },
      { label: 'Open Remote Laptop Control', run: () => switchTab('remote') },
      { label: 'Export Chat as olc.md', run: () => document.getElementById('webExportMdBtn')?.click() },
      { label: 'Switch Model: OLC Smart · High', run: () => { const s = document.getElementById('wsModelSelect'); if (s) s.value = 'olc-smart-high'; } },
      { label: 'Switch Model: OLC Ultra · High', run: () => { const s = document.getElementById('wsModelSelect'); if (s) s.value = 'olc-ultra-high'; } },
      { label: 'Switch Model: OLC Codex · High', run: () => { const s = document.getElementById('wsModelSelect'); if (s) s.value = 'olc-codex-high'; } },
      { label: 'Theme: AMOLED Black', run: () => { document.documentElement.setAttribute('data-theme', 'amoled'); localStorage.setItem('olc_theme', 'amoled'); } },
      { label: 'Theme: Light', run: () => { document.documentElement.setAttribute('data-theme', 'light'); localStorage.setItem('olc_theme', 'light'); } }
    ];
    const renderWebPal = (q = '') => {
      const list = document.getElementById('webCmdPalList');
      if (!list) return;
      const matched = WEB_PALETTE.filter((a) => a.label.toLowerCase().includes(q.trim().toLowerCase()));
      list.innerHTML = matched.map((a) => `<button type="button" class="btn-secondary web-pal-item" data-i="${WEB_PALETTE.indexOf(a)}" style="text-align:left;padding:8px 12px;font-size:13px;">${a.label}</button>`).join('');
      list.querySelectorAll('.web-pal-item').forEach((b) => {
        b.onclick = () => { cmdOverlay.classList.add('hidden'); WEB_PALETTE[Number(b.dataset.i)]?.run(); };
      });
    };
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        cmdOverlay.classList.toggle('hidden');
        if (!cmdOverlay.classList.contains('hidden')) {
          const inp = document.getElementById('webCmdPalInput');
          if (inp) { inp.value = ''; renderWebPal(''); inp.focus(); }
        }
      } else if (e.key === 'Escape' && !cmdOverlay.classList.contains('hidden')) {
        cmdOverlay.classList.add('hidden');
      }
    });
    cmdOverlay.addEventListener('click', (e) => { if (e.target === cmdOverlay) cmdOverlay.classList.add('hidden'); });
    document.getElementById('webCmdPalInput')?.addEventListener('input', (e) => renderWebPal(e.target.value));
  }

  bootApp();
})();

// ===== OLC WEB (FREE WEBLLM) & OLC LOCAL GUARD =====
window.olcRunWebLLM = async function olcRunWebLLM(messages, onProgress) {
  if (!navigator.gpu) {
    throw new Error('WebGPU is not supported in this browser. Use Chrome/Edge/Safari 18+ for OLC Web (Free · WebLLM).');
  }
  if (!window.__olcWebLlmEngine) {
    const webllm = await import('https://esm.run/@mlc-ai/web-llm');
    const modelId = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
    window.__olcWebLlmEngine = await webllm.CreateMLCEngine(modelId, {
      initProgressCallback: (report) => {
        if (typeof onProgress === 'function' && report?.text) {
          onProgress(report.text);
        }
      }
    });
  }
  const reply = await window.__olcWebLlmEngine.chat.completions.create({
    messages: (messages || []).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    })),
    max_tokens: 1024,
    temperature: 0.5
  });
  return {
    text: reply?.choices?.[0]?.message?.content || '',
    modelDisplay: 'OLC Web (Free · WebLLM)'
  };
};
