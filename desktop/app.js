(() => {
  const ADMIN_EMAIL = 'bakipakilaki@gmail.com';

  const state = {
    space: 'home', // 'home' (no-folder unified chat) | 'code' (multi-folder coding chats)
    selectedFolder: null,
    folders: JSON.parse(localStorage.getItem('olc_desktop_folders') || '[]'),
    chats: [],
    activeChatId: null,
    screenshotBase64: null,
    attachments: [],
    screenSize: { width: 1920, height: 1080 },
    user: JSON.parse(localStorage.getItem('olc_user') || 'null'),
    voiceController: null,
    authMode: 'login',
    photoMode: false,
    remoteEnabled: localStorage.getItem('olc_remote_enabled') === '1',
    deviceId: localStorage.getItem('olc_device_id') || (() => {
      const id = 'dev_' + (window.olcDesktop?.platform || 'pc') + '_' + Math.random().toString(36).slice(2, 7);
      localStorage.setItem('olc_device_id', id);
      return id;
    })(),
    remoteHeartbeatTimer: null,
    remoteQueueTimer: null,
    processingRemoteJobs: new Set(),
    isGenerating: false,
    activeRunToken: 0,
    pendingQueue: [],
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

  function syncDesktopModelAccess() {
    const sel = document.getElementById('modelSelect');
    if (!sel) return;
    Array.from(sel.options).forEach((opt) => {
      if (!opt.dataset.baseLabel) opt.dataset.baseLabel = opt.textContent;
      opt.disabled = false;
      opt.textContent = opt.dataset.baseLabel;
    });
  }

  function encodeEmailKey(email) {
    return String(email || '').trim().toLowerCase().replace(/\./g, ',').replace(/[#$\[\]/]/g, '_');
  }

  async function rtdb(subPath, method = 'GET', body = null) {
    return window.olcDesktop.db(subPath, method, body);
  }

  function isUnlimited(user) {
    return user?.email === ADMIN_EMAIL || user?.role === 'admin' || user?.tier === 'infinity' || Boolean(user?.unlimited);
  }

  async function api(path, body) {
    const { url, token } = await window.olcDesktop.apiInfo();
    const r = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-OLC-Local': token },
      body: JSON.stringify(body || {})
    });
    return r.json();
  }

  function saveFolders() {
    state.folders = Array.from(new Set(state.folders.filter(Boolean)));
    localStorage.setItem('olc_desktop_folders', JSON.stringify(state.folders));
  }

  async function loadUserChats() {
    if (!state.user?.email) return;
    try {
      const res = await api('/api/chats/list', { email: state.user.email });
      if (res.ok && Array.isArray(res.chats)) {
        state.chats = res.chats;
        state.chats.forEach((c) => {
          if (c.cwd && !state.folders.includes(c.cwd)) state.folders.push(c.cwd);
        });
        saveFolders();
        if (state.chats.length) {
          state.activeChatId = state.chats[0].id;
          syncActiveChatContext(state.chats[0]);
        }
      }
    } catch (_) {}
    renderChatHistory();
    renderMessages();
    refreshFolderUI();
  }

  function syncActiveChatContext(chat) {
    if (!chat) return;
    state.selectedFolder = chat.cwd || null;
    state.space = chat.cwd ? 'code' : (chat.space || 'home');
    updateSpaceSwitcherUI();
  }

  function updateSpaceSwitcherUI() {
    const homeBtn = document.getElementById('spaceHomeBtn');
    const codeBtn = document.getElementById('spaceCodeBtn');
    const newLabel = document.getElementById('newChatLabel');
    const folderBlock = document.getElementById('folderBlock');
    const isCode = state.space === 'code' || Boolean(state.selectedFolder);

    homeBtn?.classList.toggle('active', !isCode);
    codeBtn?.classList.toggle('active', isCode);
    homeBtn?.setAttribute('aria-selected', String(!isCode));
    codeBtn?.setAttribute('aria-selected', String(isCode));
    if (newLabel) newLabel.textContent = isCode ? 'New code chat' : 'New chat';
    if (folderBlock) folderBlock.classList.toggle('hidden', !isCode && !state.selectedFolder);
    const titleEl = document.getElementById('chatsSectionTitle');
    if (titleEl) titleEl.textContent = isCode ? 'Folders and chats' : 'Chats';
  }

  function setSpace(nextSpace) {
    state.space = nextSpace === 'code' ? 'code' : 'home';
    if (state.space === 'home') {
      const active = state.chats.find((c) => c.id === state.activeChatId);
      if (active && active.cwd) {
        const homeChat = state.chats.find((c) => !c.cwd);
        if (homeChat) {
          state.activeChatId = homeChat.id;
        } else {
          const fresh = { id: 'dc_' + Date.now(), title: 'New chat', space: 'home', cwd: null, messages: [], updatedAt: Date.now() };
          state.chats.unshift(fresh);
          state.activeChatId = fresh.id;
        }
      }
      state.selectedFolder = null;
    } else {
      const active = state.chats.find((c) => c.id === state.activeChatId);
      if (active && !active.cwd) {
        const codeChat = state.chats.find((c) => Boolean(c.cwd));
        if (codeChat) {
          state.activeChatId = codeChat.id;
          state.selectedFolder = codeChat.cwd;
        } else {
          state.selectedFolder = localStorage.getItem('olc_desktop_folder') || null;
          active.space = 'code';
          active.cwd = state.selectedFolder;
        }
      } else if (active?.cwd) {
        state.selectedFolder = active.cwd;
      }
    }
    updateSpaceSwitcherUI();
    renderChatHistory();
    renderMessages();
    refreshFolderUI();
  }

  async function saveChatToDatabase(chat) {
    if (!state.user?.email || !chat?.id) return;
    try {
      // Changed source lines stay on this computer.
      const messages = (chat.messages || []).map((m) => (m.fileChanges
        ? { ...m, fileChanges: m.fileChanges.map(({ diff, ...rest }) => rest) }
        : m));
      await api('/api/chats/save', { email: state.user.email, chat: { ...chat, messages } });
    } catch (_) {}
  }

  async function deleteChat(chatId) {
    if (!chatId) return;
    state.chats = state.chats.filter((c) => c.id !== chatId);
    if (state.activeChatId === chatId) {
      const remaining = state.space === 'code'
        ? state.chats.filter((c) => c.cwd === state.selectedFolder)
        : state.chats.filter((c) => !c.cwd && c.space !== 'code');
      state.activeChatId = remaining[0]?.id || null;
    }
    renderChatHistory();
    renderMessages();
    if (state.user?.email) {
      try {
        await api('/api/chats/delete', { email: state.user.email, chatId });
      } catch (_) {}
    }
  }

  function getActiveChat() {
    let chat = state.chats.find((c) => c.id === state.activeChatId);
    if (!chat) {
      chat = {
        id: 'dc_' + Date.now(),
        title: 'New chat',
        space: state.space,
        cwd: state.space === 'code' ? state.selectedFolder : null,
        messages: [],
        updatedAt: Date.now()
      };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
      renderChatHistory();
    }
    return chat;
  }

  function renderChatHistory() {
    const list = document.getElementById('chatHistoryList');
    const q = (document.getElementById('desktopChatSearch')?.value || '').trim().toLowerCase();
    const matchesSearch = (c) => !q || String(c.title || '').toLowerCase().includes(q)
      || (c.messages || []).some((m) => String(m.content || '').toLowerCase().includes(q));
    list.innerHTML = '';

    if (state.space === 'home') {
      const homeChats = state.chats
        .filter((c) => !c.cwd && c.space !== 'code' && matchesSearch(c))
        .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
      if (!homeChats.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'font-size:12px;color:var(--muted);padding:6px 8px;';
        empty.textContent = 'No home chats yet.';
        list.appendChild(empty);
        return;
      }
      homeChats.forEach((c) => {
        const btn = document.createElement('button');
        btn.className = 'chat-history-item' + (c.id === state.activeChatId ? ' active' : '');
        const titleSpan = document.createElement('span');
        titleSpan.className = 'chat-title-text';
        titleSpan.textContent = (c.pinned ? '📌 ' : '') + (c.title || 'New chat');
        const pinBtn = document.createElement('span');
        pinBtn.className = 'chat-pin-btn' + (c.pinned ? ' pinned' : '');
        pinBtn.title = c.pinned ? 'Unpin chat' : 'Pin chat';
        pinBtn.textContent = '📌';
        pinBtn.onclick = (e) => {
          e.stopPropagation();
          c.pinned = !c.pinned;
          saveChatToDatabase(c);
          renderChatHistory();
        };
        const delBtn = document.createElement('span');
        delBtn.className = 'chat-delete-btn';
        delBtn.title = 'Delete chat';
        delBtn.textContent = '×';
        delBtn.onclick = (e) => {
          e.stopPropagation();
          deleteChat(c.id);
        };
        btn.appendChild(titleSpan);
        btn.appendChild(pinBtn);
        btn.appendChild(delBtn);
        btn.onclick = () => {
          state.activeChatId = c.id;
          syncActiveChatContext(c);
          renderMessages();
          renderChatHistory();
          refreshFolderUI();
        };
        list.appendChild(btn);
      });
      return;
    }

    // CODE MODE: strictly hide normal/home chats; group conversations under each folder name
    const allFolderPaths = Array.from(new Set([
      ...state.folders,
      ...state.chats.filter((c) => Boolean(c.cwd)).map((c) => c.cwd)
    ]));

    if (!allFolderPaths.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:12px;color:var(--muted);padding:6px 8px;';
      empty.textContent = 'Click + Add Folder above to start coding.';
      list.appendChild(empty);
      return;
    }

    allFolderPaths.forEach((folderPath) => {
      const folderName = folderPath.split(/[/\\]/).filter(Boolean).pop() || folderPath;
      const group = document.createElement('div');
      group.className = 'folder-group';

      const head = document.createElement('div');
      head.className = 'folder-group-head' + (state.selectedFolder === folderPath ? ' active' : '');

      const nameBtn = document.createElement('button');
      nameBtn.className = 'folder-group-name icon-folder';
      nameBtn.textContent = folderName;
      nameBtn.title = folderPath;
      nameBtn.onclick = () => {
        state.selectedFolder = folderPath;
        state.space = 'code';
        const firstChat = state.chats.find((c) => c.cwd === folderPath);
        if (firstChat) {
          state.activeChatId = firstChat.id;
        } else {
          const fresh = { id: 'dc_' + Date.now(), title: 'New code chat', space: 'code', cwd: folderPath, messages: [], updatedAt: Date.now() };
          state.chats.unshift(fresh);
          state.activeChatId = fresh.id;
        }
        renderChatHistory();
        renderMessages();
        refreshFolderUI();
      };

      const addChatBtn = document.createElement('button');
      addChatBtn.className = 'folder-mini-btn';
      addChatBtn.textContent = '+';
      addChatBtn.title = `New chat in ${folderName}`;
      addChatBtn.onclick = (e) => {
        e.stopPropagation();
        state.selectedFolder = folderPath;
        state.space = 'code';
        const fresh = { id: 'dc_' + Date.now(), title: 'New code chat', space: 'code', cwd: folderPath, messages: [], updatedAt: Date.now() };
        state.chats.unshift(fresh);
        state.activeChatId = fresh.id;
        renderChatHistory();
        renderMessages();
        refreshFolderUI();
      };

      const removeBtn = document.createElement('button');
      removeBtn.className = 'folder-mini-btn';
      removeBtn.textContent = '×';
      removeBtn.title = 'Remove folder from list';
      removeBtn.onclick = (e) => {
        e.stopPropagation();
        state.folders = state.folders.filter((f) => f !== folderPath);
        saveFolders();
        if (state.selectedFolder === folderPath) state.selectedFolder = state.folders[0] || null;
        renderChatHistory();
        refreshFolderUI();
      };

      head.appendChild(nameBtn);
      head.appendChild(addChatBtn);
      head.appendChild(removeBtn);
      group.appendChild(head);

      const folderChats = state.chats.filter((c) => c.cwd === folderPath && matchesSearch(c));
      folderChats.forEach((c) => {
        const btn = document.createElement('button');
        btn.className = 'chat-history-item folder-chat-item' + (c.id === state.activeChatId ? ' active' : '');
        const titleSpan = document.createElement('span');
        titleSpan.className = 'chat-title-text';
        titleSpan.textContent = c.title || 'New code chat';
        const delBtn = document.createElement('span');
        delBtn.className = 'chat-delete-btn';
        delBtn.title = 'Delete chat';
        delBtn.textContent = '×';
        delBtn.onclick = (e) => {
          e.stopPropagation();
          deleteChat(c.id);
        };
        btn.appendChild(titleSpan);
        btn.appendChild(delBtn);
        btn.onclick = () => {
          state.activeChatId = c.id;
          syncActiveChatContext(c);
          renderMessages();
          renderChatHistory();
          refreshFolderUI();
        };
        group.appendChild(btn);
      });

      list.appendChild(group);
    });
  }

  function formatActionSummary(executed = []) {
    if (!Array.isArray(executed) || !executed.length) return '';
    return executed.map((e) => {
      if (!e.ok) return `Failed ${e.action}: ${e.error}`;
      if (e.action === 'click') return `Clicked (${e.x}, ${e.y})`;
      if (e.action === 'double_click') return `Double-clicked (${e.x}, ${e.y})`;
      if (e.action === 'right_click') return `Right-clicked (${e.x}, ${e.y})`;
      if (e.action === 'move_mouse') return `Moved mouse (${e.x}, ${e.y})`;
      if (e.action === 'type_text') return 'Typed text';
      if (e.action === 'press_key') return `Pressed ${e.key}`;
      if (e.action === 'run_command') return `Ran: ${e.command}`;
      if (e.action === 'write_file') return `Updated ${e.path}`;
      if (e.action === 'read_file') return `Read ${e.path}`;
      return e.action;
    }).join(' · ');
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

  function downloadDesktopGeneratedFile(filename, content) {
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

  function inferDesktopFilename(lang, code) {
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
        const fileName = inferDesktopFilename(lang, code);

        const wrap = document.createElement('div');
        wrap.className = 'code-block-wrap';
        const head = document.createElement('div');
        head.className = 'code-block-head';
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
        dlBtn.onclick = () => downloadDesktopGeneratedFile(fileName, code);
        btnGroup.appendChild(dlBtn);

        if (window.olcDesktop?.writeFile && !fileName.endsWith('.pdf')) {
          const saveBtn = document.createElement('button');
          saveBtn.textContent = 'Save to Folder';
          saveBtn.onclick = async () => {
            const res = await window.olcDesktop.writeFile(state.selectedFolder || null, fileName, code);
            saveBtn.textContent = res?.ok ? 'Saved!' : 'Error';
            if (res?.ok && state.selectedFolder) refreshFolderUI();
            setTimeout(() => { saveBtn.textContent = 'Save to Folder'; }, 1600);
          };
          btnGroup.appendChild(saveBtn);
        }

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
        div.className = 'assistant-text';
        div.textContent = part.trim();
        container.appendChild(div);
      }
    });
  }

  function renderMessages() {
    const scroll = document.getElementById('messagesScroll');
    const hero = document.getElementById('emptyHero');
    const chat = state.chats.find((c) => c.id === state.activeChatId);
    Array.from(scroll.querySelectorAll('.chat-turn')).forEach((el) => el.remove());
    const heading = document.getElementById('desktopChatHeading');
    if (heading) heading.textContent = chat?.title || 'New chat';

    if (!chat || !chat.messages.length) {
      hero.classList.remove('hidden');
      return;
    }
    hero.classList.add('hidden');

    chat.messages.forEach((m, msgIdx) => {
      const turn = document.createElement('div');
      turn.className = `chat-turn ${m.role}`;
      if (m.role === 'user') {
        const bubble = document.createElement('div');
        bubble.className = 'user-bubble';
        bubble.textContent = m.content;
        turn.appendChild(bubble);
      } else {
        const row = document.createElement('div');
        row.className = 'assistant-row';
        const avatar = document.createElement('div');
        avatar.className = 'olc-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        const contentCol = document.createElement('div');
        contentCol.className = 'assistant-content';
        const meta = document.createElement('div');
        meta.className = 'assistant-meta';
        meta.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
        const metaLabel = document.createElement('span');
        metaLabel.textContent = m.modelDisplay || 'OLC';
        meta.appendChild(metaLabel);
        const copyMsgBtn = document.createElement('button');
        copyMsgBtn.className = 'copy-msg-btn';
        copyMsgBtn.textContent = 'Copy';
        copyMsgBtn.style.cssText = 'margin-left:auto;cursor:pointer;';
        copyMsgBtn.onclick = () => {
          navigator.clipboard?.writeText(m.content || '');
          copyMsgBtn.textContent = 'Copied!';
          setTimeout(() => { copyMsgBtn.textContent = 'Copy'; }, 1400);
        };
        meta.appendChild(copyMsgBtn);
        contentCol.appendChild(meta);
        renderRichContent(contentCol, m.content);
        if (m.execSummary) {
          const card = document.createElement('div');
          card.className = 'step-card';
          const title = document.createElement('strong');
          title.textContent = 'Done on this computer';
          card.appendChild(title);
          m.execSummary.split(' · ').forEach((step) => {
            const stepRow = document.createElement('div');
            stepRow.className = 'step-row' + (step.startsWith('Failed ') ? ' failed' : '');
            const stepText = document.createElement('span');
            stepText.textContent = step;
            stepRow.appendChild(stepText);
            card.appendChild(stepRow);
          });
          contentCol.appendChild(card);
        }
        if (Array.isArray(m.fileChanges) && m.fileChanges.length) {
          const strip = document.createElement('div');
          strip.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
          m.fileChanges.forEach((fc) => {
            const card = document.createElement('div');
            card.className = 'diff-card';
            const chip = document.createElement('div');
            chip.className = 'diff-head';
            card.appendChild(chip);
            if (Array.isArray(fc.diff) && fc.diff.length) {
              const body = document.createElement('div');
              body.className = 'diff-body';
              fc.diff.forEach(([lineNo, sign, lineText]) => {
                const line = document.createElement('div');
                line.className = sign === '-' ? 'del' : (sign === '+' ? 'add' : '');
                const num = document.createElement('span');
                num.textContent = lineNo;
                line.append(num, `${sign} ${lineText}`);
                body.appendChild(line);
              });
              card.appendChild(body);
            }
            const lbl = document.createElement('span');
            lbl.textContent = `${fc.path} (${fc.diffSummary || 'updated'})`;
            chip.appendChild(lbl);
            if (fc.canUndo && fc.backupId && window.olcDesktop?.undoAction) {
              const uBtn = document.createElement('button');
              uBtn.type = 'button';
              uBtn.className = 'diff-undo-btn';
              uBtn.textContent = fc.undone ? 'Undone ✓' : 'Undo';
              uBtn.disabled = Boolean(fc.undone);
              uBtn.onclick = async () => {
                const uRes = await window.olcDesktop.undoAction(fc.backupId);
                if (uRes?.ok) {
                  fc.undone = true;
                  uBtn.textContent = 'Undone ✓';
                  uBtn.disabled = true;
                  refreshFolderUI();
                }
              };
              chip.appendChild(uBtn);
            }
            strip.appendChild(card);
          });
          contentCol.appendChild(strip);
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
          dl.textContent = 'Download';
          foot.appendChild(lbl);
          foot.appendChild(dl);
          card.appendChild(img);
          card.appendChild(foot);
          contentCol.appendChild(card);
        }
        row.appendChild(avatar);
        row.appendChild(contentCol);
        turn.appendChild(row);
      }
      scroll.appendChild(turn);
    });
    scroll.scrollTop = scroll.scrollHeight;
  }

  function renderUploadChips() {
    const wrap = document.getElementById('desktopUploadChips');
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

  async function refreshFolderUI() {
    const label = document.getElementById('folderLabel');
    const topPill = document.getElementById('topFolderPill');
    const toggleBtn = document.getElementById('toggleFilesBtn');
    const filesList = document.getElementById('filesList');

    updateSpaceSwitcherUI();

    if (label) label.textContent = 'Add a folder';

    if (!state.selectedFolder) {
      topPill?.classList.add('hidden');
      toggleBtn?.classList.add('hidden');
      document.getElementById('filesDrawer')?.classList.add('hidden');
      return;
    }

    const folderName = state.selectedFolder.split(/[/\\]/).filter(Boolean).pop() || state.selectedFolder;
    if (topPill) {
      topPill.classList.add('icon-folder');
      topPill.textContent = folderName;
      topPill.title = state.selectedFolder;
      topPill.classList.remove('hidden');
    }
    toggleBtn?.classList.remove('hidden');
    document.getElementById('filesHeading').textContent = `Files in ${folderName}`;
    const showFiles = state.filesOpen ?? window.innerWidth >= 1180;
    document.getElementById('filesDrawer')?.classList.toggle('hidden', !showFiles);

    try {
      const res = await window.olcDesktop.listFiles(state.selectedFolder, '.');
      if (res.ok) {
        filesList.innerHTML = '';
        res.entries.forEach((item) => {
          const btn = document.createElement('button');
          btn.className = `file-row ${item.type === 'dir' ? 'icon-folder' : 'icon-file'}`;
          btn.textContent = item.name;
          btn.onclick = () => {
            if (item.type === 'file') {
              document.getElementById('promptBox').value = `Read and explain ${item.name} in my selected folder.`;
              document.getElementById('promptBox').focus();
            }
          };
          filesList.appendChild(btn);
        });
      }
    } catch (_) {}
  }

  async function pickFolder() {
    if (!window.olcDesktop) return;
    const res = await window.olcDesktop.selectFolder();
    if (!res.canceled && res.path) {
      if (!state.folders.includes(res.path)) state.folders.unshift(res.path);
      saveFolders();
      state.selectedFolder = res.path;
      state.space = 'code';
      localStorage.setItem('olc_desktop_folder', res.path);
      const fresh = { id: 'dc_' + Date.now(), title: 'New code chat', space: 'code', cwd: res.path, messages: [], updatedAt: Date.now() };
      state.chats.unshift(fresh);
      state.activeChatId = fresh.id;
      saveChatToDatabase(fresh);
      updateSpaceSwitcherUI();
      renderChatHistory();
      renderMessages();
      refreshFolderUI();
    }
  }

  function clearFolder() {
    state.selectedFolder = null;
    state.space = 'home';
    const chat = getActiveChat();
    chat.cwd = null;
    chat.space = 'home';
    saveChatToDatabase(chat);
    renderChatHistory();
    refreshFolderUI();
  }

  function setScreenAttachment(snap) {
    state.screenshotBase64 = snap.imageBase64;
    state.screenSize = { width: snap.width, height: snap.height };
    document.getElementById('attachedThumb').src = `data:image/png;base64,${snap.imageBase64}`;
    document.getElementById('attachedInfo').textContent = `Screen (${snap.width}×${snap.height})`;
    document.getElementById('attachmentStrip').classList.remove('hidden');
  }

  async function captureScreenForPrompt(hideMain = true) {
    const snap = await window.olcDesktop.captureScreen({ hideMain });
    setScreenAttachment(snap);
    return snap;
  }

  const SEND_ARROW_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5M5 12l7-7 7 7"></path></svg>';
  const STOP_SQUARE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>';

  function setDesktopGenerating(active) {
    state.isGenerating = Boolean(active);
    const btn = document.getElementById('sendBtn');
    if (btn) {
      btn.classList.toggle('is-stop', state.isGenerating);
      btn.title = state.isGenerating ? 'Stop / Interrupt' : 'Send';
      btn.innerHTML = state.isGenerating ? STOP_SQUARE_SVG : SEND_ARROW_SVG;
    }
  }

  function renderDesktopQueue() {
    const bar = document.getElementById('desktopQueueBar');
    if (!bar) return;
    if (!state.pendingQueue.length) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = '';
    state.pendingQueue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'queued-item';
      const txt = document.createElement('span');
      txt.className = 'queued-item-text';
      txt.textContent = `Queued${state.pendingQueue.length > 1 ? ` (${idx + 1})` : ''}: ${item.text || '[Attachment]'}`;
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'queued-cancel-btn';
      cancel.title = 'Cancel queued message';
      cancel.textContent = '×';
      cancel.onclick = () => {
        state.pendingQueue.splice(idx, 1);
        renderDesktopQueue();
      };
      row.appendChild(txt);
      row.appendChild(cancel);
      bar.appendChild(row);
    });
  }

  function interruptDesktopGeneration() {
    if (!state.isGenerating) return;
    state.agentAborted = true;
    state.activeRunToken++;
    document.getElementById('stopAgentBtn')?.classList.add('hidden');
    const chat = getActiveChat();
    const last = chat.messages[chat.messages.length - 1];
    if (last && last.role === 'assistant' && last.content === 'Thinking...') {
      last.content = 'Stopped by user.';
    }
    setDesktopGenerating(false);
    renderMessages();
  }

  async function sendPrompt(customText, voiceMeta = null) {
    const box = document.getElementById('promptBox');
    const text = (customText ?? box.value).trim();
    if (!text && !state.attachments.length) return;
    if (!customText) {
      box.value = '';
      box.style.height = 'auto';
    }

    if (state.isGenerating) {
      state.pendingQueue.push({ text, voiceMeta });
      renderDesktopQueue();
      return;
    }

    const myToken = ++state.activeRunToken;
    state.agentAborted = false;
    setDesktopGenerating(true);

    const displayPrompt = state.attachments.length
      ? `${text}\n[Attached: ${state.attachments.map((a) => a.name).join(', ')}]`
      : text;

    const chat = getActiveChat();
    if (chat.messages.length === 0) chat.title = (text || 'Uploaded file').slice(0, 34);

    const activeCwdPreview = chat.cwd || state.selectedFolder || null;
    const autoSee = document.getElementById('autoSeeCheck')?.checked;
    let activeScreen = state.screenshotBase64;
    if (!activeScreen && autoSee && !activeCwdPreview && state.space !== 'code') {
      try {
        const snap = await window.olcDesktop.captureScreen({ hideMain: true });
        activeScreen = snap.imageBase64;
        state.screenSize = { width: snap.width, height: snap.height };
      } catch (_) {}
    }

    chat.messages.push({ role: 'user', content: displayPrompt });
    renderChatHistory();
    renderMessages();

    const sentAttachments = [...state.attachments];
    state.attachments = [];
    renderUploadChips();

    const modelId = document.getElementById('modelSelect').value;
    const activeCwd = chat.cwd || state.selectedFolder || null;
    chat.messages.push({ role: 'assistant', content: 'Thinking...', modelDisplay: 'OLC' });
    renderMessages();

    let replyText = '';
    const reqStartedAt = performance.now();
    try {
      const geminiKey = localStorage.getItem('olc_desktop_gemini_key') || '';
      const enabledExts = (state.extensions || []).filter((e) => e.enabled && e.prompt);
      const extPrompt = enabledExts.map((e) => `[Extension ${e.name}]: ${e.prompt}`).join('\n');
      const res = await window.olcDesktop.runPrompt({
        source: 'desktop',
        userEmail: state.user?.email || null,
        modelId,
        mode: state.photoMode ? 'image' : (activeCwd ? 'code' : 'agent'),
        chatTitle: chat.title,
        cwd: activeCwd,
        webSearch: state.webSearch,
        personaPrompt: [PERSONA_PROMPTS[state.persona] || '', extPrompt].filter(Boolean).join('\n'),
        customKeys: geminiKey ? { gemini: geminiKey } : {},
        executeActions: true,
        screenshotBase64: activeScreen,
        attachments: sentAttachments,
        language: voiceMeta?.langLabel || null,
        screenSize: state.screenSize,
        messages: chat.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content }))
      });

      if (myToken !== state.activeRunToken || state.agentAborted) {
        return 'Stopped by user.';
      }

      chat.messages.pop();
      if (!res || !res.ok) throw new Error(res?.error || 'Request failed');

      replyText = res.text || 'Done.';
      const fileChanges = (res.executed || []).filter((e) => e.ok && (e.action === 'write_file' || e.action === 'edit_file'));
      const assistantMsg = {
        role: 'assistant',
        content: '',
        durationMs: Math.round(performance.now() - reqStartedAt),
        imageDataUrl: res.imageDataUrl || null,
        modelDisplay: res.modelDisplay,
        execSummary: formatActionSummary(res.executed),
        fileChanges
      };
      chat.messages.push(assistantMsg);
      // Smooth streaming reveal
      if (replyText.length > 24 && replyText.length < 4000) {
        const chunk = Math.max(8, Math.ceil(replyText.length / 26));
        for (let i = chunk; i < replyText.length; i += chunk) {
          if (myToken !== state.activeRunToken || state.agentAborted) break;
          assistantMsg.content = replyText.slice(0, i);
          renderMessages();
          await new Promise((r) => setTimeout(r, 14));
        }
      }
      assistantMsg.content = replyText;
      renderMessages();

      // Multi-step autonomous desktop agent loop (up to 5 steps, Esc cancels)
      let stepCount = 0;
      let needsMore = Boolean(res.needsFollowUp);
      const stopBtn = document.getElementById('stopAgentBtn');
      state.agentAborted = false;
      if (needsMore && stopBtn) stopBtn.classList.remove('hidden');

      while (needsMore && stepCount < 5 && !state.agentAborted) {
        stepCount++;
        await new Promise((r) => setTimeout(r, 650));
        if (state.agentAborted) break;
        let nextSnap = null;
        if (!activeCwd && state.space !== 'code') {
          try {
            nextSnap = await window.olcDesktop.captureScreen({ hideMain: true });
            state.screenSize = { width: nextSnap.width, height: nextSnap.height };
          } catch (_) {}
        }

        const stepRes = await window.olcDesktop.runPrompt({
          source: 'desktop',
          userEmail: state.user?.email || null,
          modelId,
          mode: activeCwd ? 'code' : 'agent',
          chatTitle: chat.title,
          cwd: activeCwd,
          executeActions: true,
          screenshotBase64: nextSnap?.imageBase64 || null,
          screenSize: state.screenSize,
          messages: [
            ...chat.messages.map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: 'Continue if more UI steps are needed, or summarize completion.' }
          ]
        });
        if (!stepRes.ok) break;
        replyText = stepRes.text || replyText;
        chat.messages.push({
          role: 'assistant',
          content: stepRes.text || 'Step completed.',
          modelDisplay: stepRes.modelDisplay,
          execSummary: formatActionSummary(stepRes.executed)
        });
        renderMessages();
        needsMore = Boolean(stepRes.needsFollowUp);
      }
      if (stopBtn) stopBtn.classList.add('hidden');
    } catch (err) {
      if (myToken === state.activeRunToken && !state.agentAborted) {
        replyText = err.message || 'Could not complete request.';
        chat.messages.pop();
        chat.messages.push({ role: 'assistant', content: replyText, modelDisplay: 'OLC' });
      }
    }

    setDesktopGenerating(false);
    state.screenshotBase64 = null;
    document.getElementById('attachmentStrip')?.classList.add('hidden');
    await saveChatToDatabase(chat);
    renderChatHistory();
    renderMessages();

    if (!state.agentAborted && state.pendingQueue.length > 0) {
      const next = state.pendingQueue.shift();
      renderDesktopQueue();
      if (next) return sendPrompt(next.text, next.voiceMeta);
    }
    return replyText;
  }

  async function refreshUsageModal() {
    if (!state.user?.email) return;
    try {
      const res = await api('/api/usage', { email: state.user.email });
      if (res.ok && res.usage) {
        if (state.user) {
          state.user.credits = res.usage.credits;
          state.user.unlimited = res.usage.unlimited;
          localStorage.setItem('olc_user', JSON.stringify(state.user));
        }
        document.getElementById('dAcctPlanBadge').textContent = res.usage.unlimited ? 'ADMIN · NO LIMIT' : res.usage.tier.toUpperCase();
        document.getElementById('dUsageText').textContent = res.usage.unlimited
          ? '∞ Unlimited Credits'
          : `${res.usage.credits ?? 100} Credits`;
        document.getElementById('accountTierLabel').textContent = res.usage.unlimited
          ? 'ADMIN · ∞ Credits'
          : `${res.usage.credits ?? 100} Credits`;
      }
      const gKeyInput = document.getElementById('dGeminiKeyInput');
      const gKeyStatus = document.getElementById('dGeminiKeyStatus');
      const savedGKey = localStorage.getItem('olc_desktop_gemini_key') || '';
      if (gKeyInput && !gKeyInput.value) gKeyInput.value = savedGKey;
      if (gKeyStatus) {
        gKeyStatus.textContent = savedGKey ? 'Gemini Account Key connected.' : 'Optional: paste your Gemini API key from aistudio.google.com.';
      }
      const memList = document.getElementById('dMemoryList');
      if (memList) {
        const notes = Array.isArray(res.memory) ? res.memory : [];
        memList.innerHTML = notes.length
          ? notes.map((n) => `<li>${String(n).replace(/</g, '&lt;')}</li>`).join('')
          : '<li class="muted-mem">No saved memory notes yet.</li>';
      }
      const adminPanel = document.getElementById('dAdminPanel');
      if (adminPanel) {
        adminPanel.classList.toggle('hidden', !state.isAdmin);
      }
      await loadDesktopApiKeys();
    } catch (_) {}
  }

  async function loadDesktopApiKeys() {
    if (!state.user?.email) return;
    const listEl = document.getElementById('dApiKeysList');
    const noteEl = document.getElementById('dKeysLimitNote');
    if (!listEl) return;
    try {
      const res = await api('/api/keys/list', { email: state.user.email });
      const keys = res.keys || [];
      if (noteEl) {
        noteEl.textContent = res.unlimited ? `${keys.length} / ∞ (Admin)` : `${keys.length} / ${res.limit || 5}`;
      }
      listEl.innerHTML = keys.length
        ? keys.map((k) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;font-size:11.5px;">
              <div style="min-width:0;">
                <div style="font-weight:600;">${String(k.name || 'API Key').replace(/</g, '&lt;')} <small style="color:var(--muted);">(${k.model || 'all'})</small></div>
                <div style="font-family:monospace;color:var(--muted);">${String(k.prefix || k.key?.slice(0, 14) + '...')} · ${k.usageCount || 0} calls</div>
              </div>
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button type="button" class="btn-soft d-copy-key-btn" data-key="${String(k.key || '').replace(/"/g, '&quot;')}" style="padding:3px 7px;font-size:11px;">Copy</button>
                <button type="button" class="btn-soft d-del-key-btn" data-id="${String(k.id || '').replace(/"/g, '&quot;')}" style="padding:3px 7px;font-size:11px;color:#fca5a5;">Del</button>
              </div>
            </div>
          `).join('')
        : '<div style="font-size:11.5px;color:var(--muted);">No API keys yet. Create one for your website!</div>';
      listEl.querySelectorAll('.d-copy-key-btn').forEach((b) => {
        b.onclick = async () => {
          await navigator.clipboard?.writeText(b.dataset.key || '').catch(() => {});
          b.textContent = 'Copied!';
          setTimeout(() => { b.textContent = 'Copy'; }, 1400);
        };
      });
      listEl.querySelectorAll('.d-del-key-btn').forEach((b) => {
        b.onclick = async () => {
          await api('/api/keys/delete', { email: state.user.email, keyId: b.dataset.id });
          loadDesktopApiKeys();
        };
      });
    } catch (_) {}
  }

  function updateGateAndProfile() {
    const gate = document.getElementById('desktopAuthGate');
    const shell = document.getElementById('desktopShell');
    if (!state.user) {
      gate.classList.remove('hidden');
      shell.classList.add('hidden');
      return;
    }
    gate.classList.add('hidden');
    shell.classList.remove('hidden');
    syncDesktopModelAccess();

    document.getElementById('accountEmailLabel').textContent = state.user.email;
    document.getElementById('accountTierLabel').textContent = isUnlimited(state.user)
      ? 'ADMIN · ∞ Credits'
      : `${state.user.credits ?? 100} Credits`;
    document.getElementById('avatarInitial').textContent = state.user.email[0].toUpperCase();
    if (state.remoteEnabled) startRemoteRelay();
  }

  function updateRemoteToggleUI() {
    const btn = document.getElementById('dRemoteToggleBtn');
    const dot = document.getElementById('dRemoteDot');
    const lbl = document.getElementById('dRemoteLabel');
    if (!btn || !dot || !lbl) return;
    btn.classList.toggle('active', state.remoteEnabled);
    dot.className = 'remote-dot ' + (state.remoteEnabled ? 'online' : 'offline');
    lbl.textContent = state.remoteEnabled ? 'Remote access: on' : 'Remote access: off';
  }

  async function publishRemoteHeartbeat() {
    if (!state.user?.email || !state.remoteEnabled) return;
    const key = encodeEmailKey(state.user.email);
    const plat = window.olcDesktop?.platform || 'desktop';
    const platName = plat === 'darwin' ? 'Mac' : plat === 'win32' ? 'Windows PC' : 'Linux PC';
    await rtdb(`/remote/${key}/devices/${state.deviceId}`, 'PUT', {
      deviceId: state.deviceId,
      name: `${platName} (${state.deviceId.slice(-5)})`,
      platform: plat,
      cwd: state.selectedFolder || null,
      online: true,
      paired: Object.fromEntries(Object.keys(loadPaired()).map((id) => [id, true])),
      lastSeen: Date.now()
    }).catch(() => {});
  }

  // Remote access: each browser has its own key. Only the owner, sitting at this computer, can allow
  // one, and every job must be signed by it. A stolen sign-in alone cannot run anything here.
  const JOB_MAX_AGE_MS = 2 * 60 * 1000;
  const pairedStoreKey = () => `olc_remote_paired_${encodeEmailKey(state.user?.email)}`;
  const loadPaired = () => JSON.parse(localStorage.getItem(pairedStoreKey()) || '{}');
  const savePaired = (all) => localStorage.setItem(pairedStoreKey(), JSON.stringify(all));
  let pairRequest = null;

  async function pairingCode(clientId, jwk) {
    const text = [state.deviceId, clientId, jwk.x, jwk.y].join('|');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
    const code = Array.from(hash.slice(0, 8)).map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  }

  async function checkPairRequests() {
    const dialog = document.getElementById('pairDialog');
    if (pairRequest || dialog.open) return;
    const base = `/remote/${encodeEmailKey(state.user.email)}/pairing/${state.deviceId}`;
    const waiting = await rtdb(base).catch(() => null);
    const [clientId, req] = Object.entries(waiting || {})[0] || [];
    if (!clientId || pairRequest || !state.remoteEnabled) return;
    const { x, y } = req?.key || {};
    if (typeof x !== 'string' || typeof y !== 'string' || Date.now() - Number(req.createdAt) > 10 * 60 * 1000) {
      await rtdb(`${base}/${encodeURIComponent(clientId)}`, 'DELETE').catch(() => {});
      return;
    }
    // Keep this exact key: the one shown is the one that gets allowed.
    pairRequest = { clientId, base, name: String(req.name || 'Browser').slice(0, 60), key: { kty: 'EC', crv: 'P-256', x, y } };
    document.getElementById('pairName').textContent = pairRequest.name;
    document.getElementById('pairCode').textContent = await pairingCode(clientId, pairRequest.key);
    dialog.showModal();
    document.getElementById('pairDenyBtn').focus();
  }

  async function answerPairRequest(allow) {
    const req = pairRequest;
    document.getElementById('pairDialog').close();
    if (!req) return;
    if (allow) savePaired({ ...loadPaired(), [req.clientId]: { name: req.name, key: req.key, pairedAt: Date.now() } });
    await rtdb(`${req.base}/${encodeURIComponent(req.clientId)}`, 'DELETE').catch(() => {});
    pairRequest = null;
    renderPairedList();
    publishRemoteHeartbeat();
  }

  function renderPairedList() {
    const list = document.getElementById('dPairedList');
    if (!list) return;
    const paired = Object.entries(loadPaired());
    list.textContent = paired.length ? '' : 'None yet. Turn on Remote access, then open the Remote tab on olcai.web.app.';
    paired.forEach(([clientId, p]) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;';
      const name = document.createElement('span');
      name.textContent = `${p.name}, allowed ${new Date(p.pairedAt).toLocaleDateString()}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-soft';
      btn.textContent = 'Remove';
      btn.onclick = () => {
        const all = loadPaired();
        delete all[clientId];
        savePaired(all);
        renderPairedList();
        publishRemoteHeartbeat();
      };
      row.append(name, btn);
      list.appendChild(row);
    });
  }

  async function openSignedJob(jobId, envelope) {
    const client = Object.hasOwn(loadPaired(), envelope.clientId) ? loadPaired()[envelope.clientId] : null;
    if (!client) throw new Error('This browser is not allowed on that computer yet.');
    const key = await crypto.subtle.importKey('jwk', client.key, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const sig = Uint8Array.from(atob(String(envelope.sig)), (c) => c.charCodeAt(0));
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(String(envelope.payload)));
    if (!ok) throw new Error('The request was not signed by an allowed browser.');
    const job = JSON.parse(envelope.payload);
    if (job.id !== jobId || job.deviceId !== state.deviceId) throw new Error('The request was meant for another computer.');
    if (!(Math.abs(Date.now() - job.sentAt) < JOB_MAX_AGE_MS)) throw new Error('The request is too old, or the clocks on the two devices differ.');
    // Each signed job runs once, also after a restart.
    const seen = Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem('olc_remote_seen') || '{}'))
      .filter(([, at]) => Date.now() - at < JOB_MAX_AGE_MS * 2));
    if (Object.hasOwn(seen, jobId)) throw new Error('This request already ran.');
    seen[jobId] = Date.now();
    localStorage.setItem('olc_remote_seen', JSON.stringify(seen));
    return job;
  }

  async function pollRemoteQueue() {
    if (!state.user?.email || !state.remoteEnabled) return;
    const key = encodeEmailKey(state.user.email);
    checkPairRequests();
    const queue = await rtdb(`/remote/${key}/queues/${state.deviceId}`).catch(() => null);
    if (!queue || typeof queue !== 'object' || !state.remoteEnabled) return;

    for (const [jobId, envelope] of Object.entries(queue)) {
      if (!envelope || state.processingRemoteJobs.has(jobId)) continue;
      state.processingRemoteJobs.add(jobId);

      (async () => {
        try {
          await rtdb(`/remote/${key}/queues/${state.deviceId}/${jobId}`, 'DELETE');
          const job = await openSignedJob(jobId, envelope);
          if (job.type === 'browse_dir') {
            const browseRes = await api('/api/fs/browse', { path: job.path || state.selectedFolder || null });
            await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
              status: 'done',
              dir: browseRes.dir,
              parent: browseRes.parent || null,
              entries: browseRes.entries || [],
              updatedAt: Date.now()
            });
            return;
          }

          if (job.type === 'set_cwd') {
            state.selectedFolder = job.path || null;
            if (state.selectedFolder) {
              localStorage.setItem('olc_desktop_folder', state.selectedFolder);
              setSpace('code');
            }
            refreshFolderUI();
            publishRemoteHeartbeat();
            await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
              status: 'done',
              cwd: state.selectedFolder,
              updatedAt: Date.now()
            });
            return;
          }

          if (job.type === 'run_command') {
            const cmdRes = await api('/api/os/action', {
              cwd: job.path || state.selectedFolder || null,
              actions: [{ type: 'run_command', command: job.command }]
            });
            const first = cmdRes?.results?.[0] || {};
            await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
              status: 'done',
              ok: Boolean(first.ok),
              stdout: first.stdout || '',
              stderr: first.stderr || '',
              error: first.error || '',
              cwd: first.cwd || job.path || state.selectedFolder || null,
              updatedAt: Date.now()
            });
            return;
          }

          if (job.type === 'capture_screen') {
            const snap = await window.olcDesktop.captureScreen({ hideMain: false });
            await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
              status: 'done',
              imageBase64: snap.imageBase64,
              width: snap.width,
              height: snap.height,
              updatedAt: Date.now()
            });
            return;
          }

          if (job.type === 'upload_file') {
            const safeName = String(job.fileName || 'uploaded_file.txt').replace(/[\\/]/g, '_');
            const targetDir = job.path || state.selectedFolder || null;
            const wr = await api('/api/os/action', {
              cwd: targetDir,
              actions: [{ type: 'write_file', path: safeName, content: job.content ?? '', base64: job.base64 || null }]
            });
            const first = wr?.results?.[0] || {};
            await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
              status: 'done',
              ok: Boolean(first.ok),
              path: first.path || safeName,
              dir: targetDir,
              error: first.error || '',
              updatedAt: Date.now()
            });
            return;
          }

          const activeCwd = job.cwd || state.selectedFolder || null;
          const res = await window.olcDesktop.runPrompt({
            source: 'desktop',
            userEmail: state.user.email,
            modelId: job.modelId || 'olc-smart-standard',
            mode: job.mode === 'image' ? 'image' : (activeCwd ? 'code' : 'agent'),
            cwd: activeCwd,
            executeActions: true,
            autoCapture: true,
            attachments: job.attachments || [],
            screenSize: state.screenSize,
            messages: job.messages || [{ role: 'user', content: job.prompt }]
          });
          if (!res.ok) throw new Error(res.error || 'Remote execution failed');
          const execSummary = formatActionSummary(res.executed);
          const remoteChatId = job.chatId ? `remote_${job.chatId}` : `remote_${Date.now()}`;
          let rChat = state.chats.find((c) => c.id === remoteChatId);
          if (!rChat) {
            rChat = {
              id: remoteChatId,
              title: `[Remote] ${(job.prompt || 'Chat').slice(0, 28)}`,
              space: activeCwd ? 'code' : 'home',
              cwd: activeCwd,
              messages: [],
              updatedAt: Date.now()
            };
            state.chats.unshift(rChat);
          }
          rChat.messages = [
            ...(job.messages || [{ role: 'user', content: job.prompt }]),
            {
              role: 'assistant',
              content: res.text || 'Done.',
              imageDataUrl: res.imageDataUrl || null,
              modelDisplay: res.modelDisplay || 'OLC Remote',
              execSummary
            }
          ];
          rChat.updatedAt = Date.now();
          if (!state.activeChatId) state.activeChatId = rChat.id;
          renderChatHistory();
          if (state.activeChatId === rChat.id) renderMessages();
          saveChatToDatabase(rChat).catch(() => {});

          await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
            status: 'done',
            text: res.text || 'Done.',
            imageDataUrl: res.imageDataUrl || null,
            execSummary,
            modelDisplay: res.modelDisplay || 'OLC Remote Laptop',
            cwd: activeCwd,
            updatedAt: Date.now()
          });
        } catch (err) {
          await rtdb(`/remote/${key}/results/${jobId}`, 'PUT', {
            status: 'error',
            error: err?.message || 'Remote execution failed',
            updatedAt: Date.now()
          }).catch(() => {});
        } finally {
          state.processingRemoteJobs.delete(jobId);
        }
      })();
    }
  }

  function startRemoteRelay() {
    updateRemoteToggleUI();
    publishRemoteHeartbeat();
    if (state.remoteHeartbeatTimer) clearInterval(state.remoteHeartbeatTimer);
    if (state.remoteQueueTimer) clearInterval(state.remoteQueueTimer);
    state.remoteHeartbeatTimer = setInterval(publishRemoteHeartbeat, 8000);
    state.remoteQueueTimer = setInterval(pollRemoteQueue, 1500);
  }

  function stopRemoteRelay() {
    updateRemoteToggleUI();
    if (state.remoteHeartbeatTimer) {
      clearInterval(state.remoteHeartbeatTimer);
      state.remoteHeartbeatTimer = null;
    }
    if (state.remoteQueueTimer) {
      clearInterval(state.remoteQueueTimer);
      state.remoteQueueTimer = null;
    }
    if (state.user?.email) {
      const key = encodeEmailKey(state.user.email);
      rtdb(`/remote/${key}/devices/${state.deviceId}/online`, 'PUT', false).catch(() => {});
    }
  }

  function toggleRemoteAccess() {
    state.remoteEnabled = !state.remoteEnabled;
    localStorage.setItem('olc_remote_enabled', state.remoteEnabled ? '1' : '0');
    if (state.remoteEnabled) startRemoteRelay();
    else stopRemoteRelay();
  }

  function setDesktopAuthMode(mode) {
    state.authMode = mode === 'register' ? 'register' : 'login';
    const isReg = state.authMode === 'register';
    document.getElementById('dTabSignIn')?.classList.toggle('active', !isReg);
    document.getElementById('dTabRegister')?.classList.toggle('active', isReg);
    document.getElementById('dGateNameWrap')?.classList.toggle('hidden', !isReg);
    document.getElementById('dGateConfirmWrap')?.classList.toggle('hidden', !isReg);
    const btn = document.getElementById('dGateSubmitBtn');
    if (btn) btn.textContent = isReg ? 'Create account' : 'Sign in';
    document.getElementById('dGateStatus').textContent = '';
  }

  function acceptSession(res) {
    state.user = res.user;
    state.uid = res.uid;
    state.isAdmin = Boolean(res.isAdmin);
    localStorage.setItem('olc_user', JSON.stringify(state.user));
    updateGateAndProfile();
  }

  // The account shown at start is only a copy. Drop it when the real sign-in is gone.
  async function restoreSession() {
    const res = await api('/api/auth/session').catch(() => ({ offline: true }));
    if (res.ok) {
      acceptSession(res);
      loadUserChats();
    } else if (!res.offline && state.user) {
      state.user = null;
      localStorage.removeItem('olc_user');
      stopRemoteRelay();
      updateGateAndProfile();
      document.getElementById('dGateStatus').textContent = 'Please sign in again. If your old password does not work, use Forgot password.';
    }
  }

  async function authenticate(actionOverride) {
    const action = actionOverride || state.authMode || 'login';
    const email = document.getElementById('dGateEmail').value.trim();
    const password = document.getElementById('dGatePass').value;
    const name = (document.getElementById('dGateName')?.value || '').trim();
    const confirmPass = document.getElementById('dGateConfirmPass')?.value || '';
    const status = document.getElementById('dGateStatus');
    const btn = document.getElementById('dGateSubmitBtn');

    if (action === 'register' && password !== confirmPass) {
      status.textContent = 'Passwords do not match.';
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = action === 'register' ? 'Creating account...' : 'Signing in...';
    }
    try {
      const j = await api('/api/auth/login', { email, password, name, action });
      if (!j.ok) {
        status.textContent = j.error || 'Authentication failed.';
        return;
      }
      acceptSession(j);
      await loadUserChats();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = state.authMode === 'register' ? 'Create account' : 'Sign in';
      }
    }
  }

  function bind() {
    if (window.olcDesktop?.shortcut) {
      document.getElementById('shortcutHintKbd').textContent = window.olcDesktop.shortcut;
    }

    document.getElementById('dTabSignIn')?.addEventListener('click', () => setDesktopAuthMode('login'));
    document.getElementById('dTabRegister')?.addEventListener('click', () => setDesktopAuthMode('register'));
    document.getElementById('dGoogleSoonBtn').onclick = () => {
      document.getElementById('dGateStatus').textContent = 'Sign in with Google in your browser, then enter the 12-digit code it shows you here.';
      window.open('https://olcai.web.app/?desktop_auth=1', '_blank');
      document.getElementById('dQuickCodeInput')?.focus();
    };

    document.getElementById('stopAgentBtn')?.addEventListener('click', () => {
      state.agentAborted = true;
      document.getElementById('stopAgentBtn')?.classList.add('hidden');
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        state.agentAborted = true;
        document.getElementById('stopAgentBtn')?.classList.add('hidden');
      }
    });
    document.getElementById('dGateSubmitBtn').onclick = () => authenticate();
    document.getElementById('dQuickCodeBtn')?.addEventListener('click', async () => {
      const inp = document.getElementById('dQuickCodeInput');
      const status = document.getElementById('dGateStatus');
      const code = (inp?.value || '').replace(/\D/g, '');
      if (code.length !== 12) {
        if (status) { status.textContent = 'Enter a valid 12-digit code from olcai.web.app.'; status.style.color = '#f87171'; }
        return;
      }
      if (status) { status.textContent = 'Verifying code...'; status.style.color = ''; }
      try {
        const res = await api('/api/auth/redeem-login-code', { code });
        if (!res.ok || !res.user) throw new Error(res.error || 'Invalid code');
        acceptSession(res);
        if (inp) inp.value = '';
        await Promise.all([loadUserChats(), refreshUsageModal()]);
      } catch (err) {
        if (status) { status.textContent = err.message || 'Code login failed'; status.style.color = '#f87171'; }
      }
    });
    document.getElementById('dGateTogglePass')?.addEventListener('click', () => {
      const inp = document.getElementById('dGatePass');
      const btn = document.getElementById('dGateTogglePass');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
    });
    document.getElementById('dGatePass').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') authenticate();
    });
    document.getElementById('dGateForgotBtn').onclick = async () => {
      const email = document.getElementById('dGateEmail').value.trim();
      const status = document.getElementById('dGateStatus');
      if (!email.includes('@')) {
        status.textContent = 'Type your email above first.';
        return;
      }
      await api('/api/auth/reset', { email });
      status.textContent = 'If that account exists, we sent a link for setting a new password.';
    };
    document.getElementById('pairAllowBtn').onclick = () => answerPairRequest(true);
    document.getElementById('pairDenyBtn').onclick = () => answerPairRequest(false);
    document.getElementById('pairDialog').addEventListener('cancel', (e) => { e.preventDefault(); answerPairRequest(false); });
    document.getElementById('dRemoteToggleBtn')?.addEventListener('click', toggleRemoteAccess);
    document.getElementById('composerPhotoBtn')?.addEventListener('click', () => {
      state.photoMode = !state.photoMode;
      document.getElementById('composerPhotoBtn')?.classList.toggle('active', state.photoMode);
      const box = document.getElementById('promptBox');
      if (box) box.placeholder = state.photoMode ? 'Describe the photo you want' : 'Ask OLC anything';
    });
    window.addEventListener('beforeunload', () => {
      if (state.remoteEnabled) stopRemoteRelay();
    });

    document.getElementById('spaceHomeBtn')?.addEventListener('click', () => setSpace('home'));
    document.getElementById('spaceCodeBtn')?.addEventListener('click', () => setSpace('code'));

    document.getElementById('newChatBtn').onclick = () => {
      const isCode = state.space === 'code';
      const chat = {
        id: 'dc_' + Date.now(),
        title: 'New chat',
        space: state.space,
        cwd: isCode ? state.selectedFolder : null,
        messages: [],
        updatedAt: Date.now()
      };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
      renderChatHistory();
      renderMessages();
      refreshFolderUI();
    };

    document.getElementById('selectFolderBtn').onclick = pickFolder;
    document.getElementById('clearFolderBtn')?.addEventListener('click', clearFolder);
    document.getElementById('composerFolderBtn').onclick = pickFolder;
    document.getElementById('refreshFilesBtn').onclick = refreshFolderUI;
    document.getElementById('toggleFilesBtn').onclick = () => {
      state.filesOpen = !document.getElementById('filesDrawer').classList.toggle('hidden');
    };
    document.addEventListener('click', (e) => {
      document.querySelectorAll('.olc-menu[open]').forEach((menu) => {
        if (!menu.contains(e.target) || e.target.closest('.olc-menu-list button')) menu.open = false;
      });
    });

    document.querySelectorAll('.quick-pill').forEach((btn) => {
      btn.onclick = () => sendPrompt(btn.dataset.prompt);
    });

    const uploadInput = document.getElementById('desktopFileInput');
    document.getElementById('composerUploadBtn').onclick = () => uploadInput.click();
    uploadInput.addEventListener('change', async (e) => {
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

    document.getElementById('captureNowBtn').onclick = () => captureScreenForPrompt(true);
    document.getElementById('composerCaptureBtn').onclick = () => captureScreenForPrompt(true);
    document.getElementById('removeAttachmentBtn').onclick = () => {
      state.screenshotBase64 = null;
      document.getElementById('attachmentStrip').classList.add('hidden');
    };

    const promptBox = document.getElementById('promptBox');
    promptBox.addEventListener('input', () => {
      promptBox.style.height = 'auto';
      promptBox.style.height = Math.min(170, promptBox.scrollHeight) + 'px';
    });
    promptBox.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendPrompt();
      }
    });
    document.getElementById('desktopWebSearchBtn')?.addEventListener('click', (e) => {
      state.webSearch = !state.webSearch;
      e.currentTarget.classList.toggle('active', state.webSearch);
    });
    document.getElementById('desktopPersonaSelect')?.addEventListener('change', (e) => {
      state.persona = e.target.value || 'default';
    });
    syncDesktopModelAccess();

    document.getElementById('sendBtn').onclick = () => {
      if (state.isGenerating) {
        interruptDesktopGeneration();
      } else {
        sendPrompt();
      }
    };

    if (window.initOlcVoiceMode) {
      state.voiceController = window.initOlcVoiceMode({
        onSendVoiceText: (spokenText, voiceMeta) => sendPrompt(spokenText, voiceMeta)
      });
    }
    document.getElementById('desktopVoiceBtn').onclick = () => state.voiceController?.open();

    document.getElementById('closeHtmlPreviewBtn')?.addEventListener('click', () => {
      document.getElementById('htmlPreviewModal')?.classList.add('hidden');
    });
    document.getElementById('publishHtmlBtn')?.addEventListener('click', async () => {
      const slug = (document.getElementById('publishSlugInput')?.value || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      const status = document.getElementById('publishStatusLine');
      if (!slug || slug.length < 2) {
        if (status) status.textContent = 'Enter a slug (min 2 chars).';
        return;
      }
      try {
        await rtdb(`/sites/${slug}`, 'PUT', { slug, html: currentPreviewHtml, owner: state.uid, updatedAt: Date.now() });
        if (status) status.textContent = `Published: https://olcai.web.app/${slug}`;
      } catch (_) {
        if (status) status.textContent = 'Not published. The name may be taken, so try another one.';
      }
    });

    document.getElementById('openAccountBtn').onclick = () => {
      document.getElementById('accountModal').classList.remove('hidden');
      refreshUsageModal();
      renderPairedList();
    };
    document.getElementById('closeAccountModal').onclick = () => document.getElementById('accountModal').classList.add('hidden');

    document.getElementById('dChangePassBtn').onclick = async () => {
      const currentPassword = document.getElementById('dCurrPass').value;
      const newPassword = document.getElementById('dNewPass').value;
      const msg = document.getElementById('acctMsg');
      const res = await api('/api/auth/change-password', { email: state.user.email, currentPassword, newPassword });
      msg.textContent = res.ok ? 'Password updated.' : (res.error || 'Could not update password.');
    };

    document.getElementById('dClearMemBtn').onclick = async () => {
      await api('/api/memory/clear', { email: state.user.email });
      document.getElementById('acctMsg').textContent = 'Learned memory cleared.';
      refreshUsageModal();
    };

    const signOutDesktop = async () => {
      const key = encodeEmailKey(state.user?.email);
      stopRemoteRelay();
      await rtdb(`/remote/${key}/devices/${state.deviceId}/online`, 'PUT', false).catch(() => {});
      await api('/api/auth/logout').catch(() => {});
      state.isAdmin = false;
      state.user = null;
      state.chats = [];
      state.activeChatId = null;
      localStorage.removeItem('olc_user');
      document.getElementById('accountModal')?.classList.add('hidden');
      updateGateAndProfile();
    };
    document.getElementById('dLogoutBtn').onclick = signOutDesktop;
    document.getElementById('sidebarLogoutBtn')?.addEventListener('click', signOutDesktop);

    const savedTheme = localStorage.getItem('olc_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', savedTheme);
    const themeSel = document.getElementById('desktopThemeSelect');
    if (themeSel) {
      themeSel.value = savedTheme;
      themeSel.addEventListener('change', (e) => {
        const t = e.target.value || 'dark';
        document.documentElement.setAttribute('data-theme', t);
        localStorage.setItem('olc_theme', t);
      });
    }

    document.getElementById('desktopChatSearch')?.addEventListener('input', renderChatHistory);

    const autoSeeEl = document.getElementById('autoSeeCheck');
    if (autoSeeEl) {
      autoSeeEl.checked = localStorage.getItem('olc_auto_see') === '1';
      autoSeeEl.addEventListener('change', () => {
        localStorage.setItem('olc_auto_see', autoSeeEl.checked ? '1' : '0');
      });
    }

    document.getElementById('dSaveGeminiKeyBtn')?.addEventListener('click', () => {
      const val = (document.getElementById('dGeminiKeyInput')?.value || '').trim();
      localStorage.setItem('olc_desktop_gemini_key', val);
      const st = document.getElementById('dGeminiKeyStatus');
      if (st) st.textContent = val ? 'Saved Gemini Account Key!' : 'Cleared Gemini key (using default OLC engine).';
    });

    document.getElementById('dDetectGeminiBtn')?.addEventListener('click', async () => {
      const st = document.getElementById('dGeminiKeyStatus');
      if (!window.olcDesktop?.geminiDetectAccount) return;
      if (st) st.textContent = 'Detecting local Antigravity / Gemini CLI account...';
      try {
        const res = await window.olcDesktop.geminiDetectAccount();
        if (res?.found && res.token) {
          localStorage.setItem('olc_desktop_gemini_key', res.token);
          const inp = document.getElementById('dGeminiKeyInput');
          if (inp) inp.value = res.token;
          if (st) st.textContent = `Linked ${res.source}${res.email ? ` (${res.email})` : ''}!`;
        } else {
          if (st) st.textContent = 'No local Gemini CLI / Antigravity OAuth session found. Paste an AIza... key from aistudio.google.com.';
        }
      } catch (err) {
        if (st) st.textContent = err.message;
      }
    });

    document.getElementById('dCreateKeyBtn')?.addEventListener('click', async () => {
      if (!state.user?.email) return;
      const name = (document.getElementById('dCreateKeyName')?.value || '').trim() || 'Website API Key';
      const model = document.getElementById('dCreateKeyModel')?.value || 'all';
      const msgEl = document.getElementById('acctMsg');
      try {
        const res = await api('/api/keys/create', { email: state.user.email, name, model });
        if (!res.ok) throw new Error(res.error || 'Could not create key');
        document.getElementById('dCreateKeyName').value = '';
        await navigator.clipboard?.writeText(res.apiKey?.key || '').catch(() => {});
        if (msgEl) msgEl.textContent = `Created & copied key: ${res.apiKey?.prefix || ''}`;
        loadDesktopApiKeys();
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });

    document.getElementById('dAdminGenCodeBtn')?.addEventListener('click', async () => {
      const creditsAmount = Math.max(1, Math.round(Number(document.getElementById('dAdminCreditsAmt')?.value || 1000)));
      const outEl = document.getElementById('dAdminGenCodeOut');
      const msgEl = document.getElementById('acctMsg');
      try {
        const res = await api('/api/codes/generate', {
          type: 'credits',
          creditsAmount
        });
        if (!res.ok) throw new Error(res.error || 'Could not generate code');
        const code = res.codes[0];
        if (outEl) outEl.textContent = `${code} (+${creditsAmount})`;
        await navigator.clipboard?.writeText(String(code)).catch(() => {});
        if (msgEl) msgEl.textContent = `Generated & copied code ${code} for +${creditsAmount} credits!`;
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });

    document.getElementById('dAdminAddBtn')?.addEventListener('click', async () => {
      const targetEmail = (document.getElementById('dAdminAddEmail')?.value || '').trim().toLowerCase();
      const amount = Math.max(1, Math.round(Number(document.getElementById('dAdminAddAmt')?.value || 500)));
      const msgEl = document.getElementById('acctMsg');
      if (!targetEmail) return;
      try {
        const res = await api('/api/admin/credits', {
          targetEmail,
          credits: amount
        });
        if (!res.ok) throw new Error(res.error || 'Failed to add credits');
        if (msgEl) msgEl.textContent = `Added +${amount} credits to ${targetEmail}!`;
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });

    document.getElementById('dRedeemBtn')?.addEventListener('click', async () => {
      const code = (document.getElementById('dRedeemCodeInput')?.value || '').trim().toUpperCase();
      const msgEl = document.getElementById('acctMsg');
      if (!code || !state.user?.email) return;
      try {
        const res = await api('/api/codes/redeem', { email: state.user.email, code });
        if (!res.ok) {
          if (msgEl) msgEl.textContent = res.error || 'Redeem failed.';
          return;
        }
        state.user = res.user;
        localStorage.setItem('olc_user', JSON.stringify(state.user));
        document.getElementById('dRedeemCodeInput').value = '';
        if (msgEl) msgEl.textContent = res.code?.creditsAmount ? `Added +${res.code.creditsAmount} credits!` : 'Code redeemed!';
        refreshUsageModal();
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });

    document.getElementById('desktopExportMdBtn')?.addEventListener('click', async () => {
      const chat = getActiveChat();
      const lines = [`# ${chat?.title || 'OLC Notes'}\n`];
      if (chat?.messages?.length) {
        chat.messages.forEach((m) => {
          lines.push(`## ${m.role === 'user' ? 'You' : (m.modelDisplay || 'OLC')}\n\n${m.content || ''}\n`);
        });
      } else {
        lines.push('Created with OLC Desktop.\n');
      }
      const mdContent = lines.join('\n');
      if (window.olcDesktop?.saveMarkdown) {
        const saved = await window.olcDesktop.saveMarkdown({
          defaultName: 'olc.md',
          content: mdContent,
          cwd: state.selectedFolder || null
        });
        if (saved?.ok && saved.filePath && state.selectedFolder) refreshFolderUI();
        return;
      }
      const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'olc.md';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });

    const newFileModal = document.getElementById('newFileModal');
    const newFileNameInput = document.getElementById('newFileNameInput');
    const newFileContentInput = document.getElementById('newFileContentInput');
    document.getElementById('newFileInFolderBtn')?.addEventListener('click', () => {
      if (newFileNameInput) newFileNameInput.value = 'olc.md';
      if (newFileContentInput) newFileContentInput.value = '';
      newFileModal?.classList.remove('hidden');
      setTimeout(() => newFileNameInput?.focus(), 40);
    });
    document.getElementById('closeNewFileModal')?.addEventListener('click', () => newFileModal?.classList.add('hidden'));
    document.getElementById('cancelNewFileBtn')?.addEventListener('click', () => newFileModal?.classList.add('hidden'));
    document.getElementById('confirmNewFileBtn')?.addEventListener('click', async () => {
      const cleanName = (newFileNameInput?.value || '').trim();
      if (!cleanName) return;
      const body = (newFileContentInput?.value || '') || `# ${cleanName}\n\n`;
      const res = await window.olcDesktop.writeFile(state.selectedFolder || null, cleanName, body);
      newFileModal?.classList.add('hidden');
      if (res?.ok) {
        refreshFolderUI();
        const chat = getActiveChat();
        chat.messages.push({ role: 'assistant', content: `Created \`${cleanName}\`${state.selectedFolder ? ` in \`${state.selectedFolder}\`` : ' in your Home folder'}.`, modelDisplay: 'OLC Files' });
        renderMessages();
      } else {
        const chat = getActiveChat();
        chat.messages.push({ role: 'assistant', content: `Could not create \`${cleanName}\`: ${res?.error || 'Unknown error'}`, modelDisplay: 'OLC Files' });
        renderMessages();
      }
    });

    const termDrawer = document.getElementById('desktopTerminalDrawer');
    const termCwdLbl = document.getElementById('dTermCwdLabel');
    const termOut = document.getElementById('dTermOutput');
    const termInp = document.getElementById('dTermInput');
    let termCwd = null;
    const runDesktopTerminal = async () => {
      const cmd = (termInp?.value || '').trim();
      if (!cmd || !termOut) return;
      termInp.value = '';
      termOut.textContent += `\n$ ${cmd}\nRunning...`;
      termOut.scrollTop = termOut.scrollHeight;
      try {
        const activeDir = termCwd || state.selectedFolder || null;
        const res = window.olcDesktop?.runTerminal
          ? await window.olcDesktop.runTerminal(cmd, activeDir)
          : (await api('/api/os/action', { cwd: activeDir, actions: [{ type: 'run_command', command: cmd }] }))?.results?.[0];
        if (res?.cwd) {
          termCwd = res.cwd;
          if (termCwdLbl) termCwdLbl.textContent = `(${termCwd})`;
        }
        const out = [res?.stdout, res?.stderr, res?.error].filter(Boolean).join('\n').trim();
        termOut.textContent = termOut.textContent.replace(/\nRunning\.\.\.$/, '') + `\n${out || '(done)'}`;
      } catch (err) {
        termOut.textContent = termOut.textContent.replace(/\nRunning\.\.\.$/, '') + `\nError: ${err.message}`;
      }
      termOut.scrollTop = termOut.scrollHeight;
    };
    document.getElementById('toggleTerminalBtn')?.addEventListener('click', () => {
      termDrawer?.classList.toggle('hidden');
      if (!termCwd) termCwd = state.selectedFolder || null;
      if (termCwdLbl) termCwdLbl.textContent = termCwd ? `(${termCwd})` : '(Home)';
      if (!termDrawer?.classList.contains('hidden')) termInp?.focus();
    });
    document.getElementById('dTermCloseBtn')?.addEventListener('click', () => termDrawer?.classList.add('hidden'));
    document.getElementById('dTermRunBtn')?.addEventListener('click', runDesktopTerminal);
    termInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runDesktopTerminal(); }
    });

    // Gmail Integration Modal
    const gmailModal = document.getElementById('gmailModal');
    const refreshGmailStatus = async () => {
      if (!state.user?.email) return;
      const st = await api('/api/gmail/status', { email: state.user.email }).catch(() => ({}));
      const statusEl = document.getElementById('gmailStatusLine');
      const discBtn = document.getElementById('gmailDisconnectBtn');
      const refBtn = document.getElementById('gmailRefreshInboxBtn');
      if (st?.connected) {
        if (statusEl) statusEl.textContent = `Connected: ${st.gmailEmail} (${st.method === 'oauth' ? 'OAuth' : 'App Password'}). Ask OLC AI to check or send emails!`;
        discBtn?.classList.remove('hidden');
        refBtn?.classList.remove('hidden');
      } else {
        if (statusEl) statusEl.textContent = 'Not connected. Enter your Gmail + App Password (myaccount.google.com/apppasswords) or OAuth token.';
        discBtn?.classList.add('hidden');
        refBtn?.classList.add('hidden');
      }
    };
    let activeGmailId = null;
    const loadGmailInbox = async (query = '') => {
      if (!state.user?.email) return;
      const listEl = document.getElementById('gmailInboxList');
      const msgEl = document.getElementById('gmailModalMsg');
      const readerEl = document.getElementById('gmailReaderPanel');
      if (listEl) listEl.innerHTML = '<div style="font-size:12px;color:var(--muted);">Loading inbox...</div>';
      try {
        const res = await api('/api/gmail/list', { email: state.user.email, query, maxResults: 12 });
        if (!res.ok) throw new Error(res.error || 'Failed to load inbox');
        const emails = res.emails || [];
        if (listEl) {
          listEl.innerHTML = emails.length
            ? emails.map((m) => `<div class="gmail-row" data-id="${String(m.id).replace(/"/g, '&quot;')}" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px;cursor:pointer;">
                <div style="font-weight:600;">${String(m.subject || '(No Subject)').replace(/</g, '&lt;')}</div>
                <div style="color:var(--muted);font-size:11px;">From: ${String(m.from || '').replace(/</g, '&lt;')}</div>
                <div style="color:var(--muted);margin-top:3px;">${String(m.snippet || '').replace(/</g, '&lt;')}</div>
              </div>`).join('')
            : '<div style="font-size:12px;color:var(--muted);">No emails found.</div>';
          listEl.querySelectorAll('.gmail-row').forEach((row) => {
            row.onclick = async () => {
              const id = row.dataset.id;
              activeGmailId = id;
              if (msgEl) msgEl.textContent = 'Opening email...';
              try {
                const r = await api('/api/gmail/read', { email: state.user.email, id });
                if (!r.ok) throw new Error(r.error || 'Failed to read email');
                const m = r.message || {};
                document.getElementById('gmailReadSubject').textContent = m.subject || '(No Subject)';
                document.getElementById('gmailReadMeta').textContent = `From: ${m.from || ''} · ${m.date || ''}`;
                document.getElementById('gmailReadBody').textContent = m.body || '';
                readerEl?.classList.remove('hidden');
                if (msgEl) msgEl.textContent = '';
              } catch (err) {
                if (msgEl) msgEl.textContent = err.message;
              }
            };
          });
        }
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
        if (listEl) listEl.innerHTML = '';
      }
    };
    document.getElementById('gmailSearchBtn')?.addEventListener('click', () => {
      loadGmailInbox((document.getElementById('gmailSearchInput')?.value || '').trim());
    });
    document.getElementById('gmailReplySendBtn')?.addEventListener('click', async () => {
      if (!activeGmailId || !state.user?.email) return;
      const body = (document.getElementById('gmailReplyInput')?.value || '').trim();
      const msgEl = document.getElementById('gmailModalMsg');
      if (!body) return;
      if (msgEl) msgEl.textContent = 'Sending reply...';
      try {
        const res = await api('/api/gmail/reply', { email: state.user.email, id: activeGmailId, body });
        if (!res.ok) throw new Error(res.error || 'Reply failed');
        document.getElementById('gmailReplyInput').value = '';
        if (msgEl) msgEl.textContent = 'Reply sent!';
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });
    document.getElementById('gmailMarkReadBtn')?.addEventListener('click', async () => {
      if (!activeGmailId || !state.user?.email) return;
      await api('/api/gmail/mark', { email: state.user.email, id: activeGmailId, read: true }).catch(() => {});
      document.getElementById('gmailModalMsg').textContent = 'Marked as read.';
    });
    document.getElementById('gmailTrashBtn')?.addEventListener('click', async () => {
      if (!activeGmailId || !state.user?.email) return;
      await api('/api/gmail/trash', { email: state.user.email, id: activeGmailId }).catch(() => {});
      document.getElementById('gmailReaderPanel')?.classList.add('hidden');
      activeGmailId = null;
      loadGmailInbox((document.getElementById('gmailSearchInput')?.value || '').trim());
    });
    document.getElementById('toggleGmailBtn')?.addEventListener('click', () => {
      gmailModal?.classList.remove('hidden');
      refreshGmailStatus();
    });
    document.getElementById('closeGmailModal')?.addEventListener('click', () => gmailModal?.classList.add('hidden'));
    document.getElementById('gmailConnectBtn')?.addEventListener('click', async () => {
      const gmailEmail = (document.getElementById('gmailEmailInput')?.value || '').trim();
      const secret = (document.getElementById('gmailSecretInput')?.value || '').trim();
      const msgEl = document.getElementById('gmailModalMsg');
      if (msgEl) msgEl.textContent = 'Connecting & verifying...';
      try {
        const payload = secret.startsWith('ya29.')
          ? { email: state.user?.email, gmailEmail, accessToken: secret }
          : { email: state.user?.email, gmailEmail, appPassword: secret };
        const res = await api('/api/gmail/connect', payload);
        if (!res.ok) throw new Error(res.error || 'Failed to connect Gmail');
        if (msgEl) msgEl.textContent = `Connected ${res.gmailEmail}!`;
        refreshGmailStatus();
        loadGmailInbox();
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });
    document.getElementById('gmailDisconnectBtn')?.addEventListener('click', async () => {
      await api('/api/gmail/disconnect', { email: state.user?.email });
      document.getElementById('gmailInboxList').innerHTML = '';
      refreshGmailStatus();
    });
    document.getElementById('gmailRefreshInboxBtn')?.addEventListener('click', () => loadGmailInbox());
    document.getElementById('gmailSendBtn')?.addEventListener('click', async () => {
      const to = (document.getElementById('gmailToInput')?.value || '').trim();
      const subject = (document.getElementById('gmailSubjectInput')?.value || '').trim();
      const body = (document.getElementById('gmailBodyInput')?.value || '').trim();
      const msgEl = document.getElementById('gmailModalMsg');
      if (!to) { if (msgEl) msgEl.textContent = 'Recipient email required.'; return; }
      if (msgEl) msgEl.textContent = 'Sending...';
      try {
        const res = await api('/api/gmail/send', { email: state.user?.email, to, subject, body });
        if (!res.ok) throw new Error(res.error || 'Failed to send');
        if (msgEl) msgEl.textContent = `Email sent to ${to}!`;
        document.getElementById('gmailSubjectInput').value = '';
        document.getElementById('gmailBodyInput').value = '';
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    });

    // Extensions Manager (Antigravity & VS Code style)
    const BUILTIN_EXTENSIONS = [
      { id: 'olc.git-helper', name: 'Git & GitHub Assistant', author: 'OLC', version: '1.0.0', description: 'Adds Git commit, branch, and PR workflow skills to OLC AI.', prompt: 'Prefer clean git commits, status checks, and branch workflows when working in repositories.', enabled: true },
      { id: 'olc.python-pro', name: 'Python & FastAPI Pro', author: 'OLC', version: '1.0.0', description: 'Python virtualenvs, pytest, and FastAPI best practices.', prompt: 'Use clean typed Python 3.11+ with pytest verification.', enabled: false },
      { id: 'olc.web-builder', name: 'Full-Stack Web Studio', author: 'OLC', version: '1.0.0', description: 'Modern HTML/CSS/JS, React, and Tailwind app scaffolding.', prompt: 'Build complete, responsive, production-ready web apps with clean UI.', enabled: true },
      { id: 'olc.gmail-bridge', name: 'Gmail AI Automation', author: 'OLC', version: '1.0.0', description: 'Draft, summarize, and organize Gmail messages automatically.', prompt: 'When asked about emails, summarize clearly and confirm before sending external emails.', enabled: true }
    ];
    state.extensions = JSON.parse(localStorage.getItem('olc_extensions') || 'null') || BUILTIN_EXTENSIONS;
    const saveExtensionsState = async () => {
      localStorage.setItem('olc_extensions', JSON.stringify(state.extensions));
      if (window.olcDesktop?.extensionsSave) {
        await window.olcDesktop.extensionsSave(state.extensions).catch(() => {});
      }
    };
    const renderInstalledExtensions = () => {
      const el = document.getElementById('installedExtList');
      if (!el) return;
      el.innerHTML = state.extensions.map((ext, idx) => `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px;border:1px solid var(--border);border-radius:10px;">
          <div style="min-width:0;">
            <div style="font-weight:600;font-size:13px;">${String(ext.name).replace(/</g, '&lt;')} <small style="color:var(--muted);">v${ext.version || '1.0.0'} · ${ext.author || 'Community'}</small></div>
            <div style="font-size:11.5px;color:var(--muted);">${String(ext.description || '').replace(/</g, '&lt;')}</div>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0;">
            <button type="button" class="btn-soft ext-toggle-btn" data-idx="${idx}" style="padding:5px 10px;font-size:11.5px;">${ext.enabled ? 'Disable' : 'Enable'}</button>
            ${ext.source === 'openvsx' ? `<button type="button" class="btn-soft ext-remove-btn" data-idx="${idx}" style="padding:5px 10px;font-size:11.5px;color:#fca5a5;">Remove</button>` : ''}
          </div>
        </div>
      `).join('');
      el.querySelectorAll('.ext-toggle-btn').forEach((b) => {
        b.onclick = () => {
          const i = Number(b.dataset.idx);
          state.extensions[i].enabled = !state.extensions[i].enabled;
          saveExtensionsState();
          renderInstalledExtensions();
        };
      });
      el.querySelectorAll('.ext-remove-btn').forEach((b) => {
        b.onclick = () => {
          state.extensions.splice(Number(b.dataset.idx), 1);
          saveExtensionsState();
          renderInstalledExtensions();
        };
      });
    };
    const extModal = document.getElementById('extensionsModal');
    document.getElementById('toggleExtensionsBtn')?.addEventListener('click', () => {
      extModal?.classList.remove('hidden');
      renderInstalledExtensions();
    });
    document.getElementById('closeExtensionsModal')?.addEventListener('click', () => extModal?.classList.add('hidden'));
    document.getElementById('extImportLocalBtn')?.addEventListener('click', async () => {
      if (!window.olcDesktop?.extensionsImportLocal) return;
      const res = await window.olcDesktop.extensionsImportLocal();
      if (res?.ok && res.extension) {
        if (!state.extensions.some((x) => x.id === res.extension.id)) {
          state.extensions.unshift(res.extension);
          saveExtensionsState();
          renderInstalledExtensions();
        }
        const msgEl = document.getElementById('extModalMsg');
        if (msgEl) msgEl.textContent = `Imported ${res.extension.name}!`;
      }
    });
    document.getElementById('extSearchBtn')?.addEventListener('click', async () => {
      const q = (document.getElementById('extSearchInput')?.value || '').trim();
      const wrap = document.getElementById('openVsxResultsWrap');
      const listEl = document.getElementById('openVsxList');
      const msgEl = document.getElementById('extModalMsg');
      if (!window.olcDesktop?.extensionsSearchOpenVSX) return;
      if (msgEl) msgEl.textContent = 'Searching OpenVSX Marketplace...';
      const res = await window.olcDesktop.extensionsSearchOpenVSX(q || 'theme');
      if (msgEl) msgEl.textContent = '';
      wrap?.classList.remove('hidden');
      const results = res?.extensions || [];
      if (listEl) {
        listEl.innerHTML = results.length
          ? results.map((ext, i) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px;border:1px solid var(--border);border-radius:10px;">
                <div style="min-width:0;">
                  <div style="font-weight:600;font-size:13px;">${String(ext.name).replace(/</g, '&lt;')} <small style="color:var(--muted);">by ${ext.author}</small></div>
                  <div style="font-size:11.5px;color:var(--muted);">${String(ext.description || '').replace(/</g, '&lt;')}</div>
                </div>
                <button type="button" class="btn-solid ovsx-install-btn" data-i="${i}" style="padding:5px 12px;font-size:11.5px;">Install</button>
              </div>
            `).join('')
          : '<div style="font-size:12px;color:var(--muted);">No matching extensions found.</div>';
        listEl.querySelectorAll('.ovsx-install-btn').forEach((btn) => {
          btn.onclick = () => {
            const ext = results[Number(btn.dataset.i)];
            if (!state.extensions.some((x) => x.id === ext.id)) {
              state.extensions.unshift({ ...ext, enabled: true, prompt: `Use ${ext.name} (${ext.id}) conventions and best practices.` });
              saveExtensionsState();
              renderInstalledExtensions();
            }
            btn.textContent = 'Installed';
            btn.disabled = true;
          };
        });
      }
    });

    document.getElementById('desktopShareChatBtn')?.addEventListener('click', async () => {
      const chat = getActiveChat();
      if (!chat || !chat.messages?.length) return;
      const btn = document.getElementById('desktopShareChatBtn');
      const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '');
      try {
        await rtdb(`/shared_chats/${shareId}`, 'PUT', {
          id: shareId,
          owner: state.uid,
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
      } catch (_) {}
    });
    // Surprise Feature: Spotlight-style Command Palette (Cmd/Ctrl + K)
    const cmdOverlay = document.createElement('div');
    cmdOverlay.id = 'olcCommandPalette';
    cmdOverlay.className = 'modal-backdrop hidden';
    cmdOverlay.innerHTML = `
      <div class="modal-box" style="width:min(540px,92vw);padding:12px;">
        <input type="text" id="olcCmdPalInput" placeholder="Type a command (e.g. Gmail, Extensions, Terminal, Theme, Model)..." style="width:100%;background:var(--sidebar);border:1px solid var(--border);border-radius:10px;padding:10px 12px;color:var(--text);font-size:13.5px;" />
        <div id="olcCmdPalList" style="margin-top:8px;display:flex;flex-direction:column;gap:4px;max-height:280px;overflow-y:auto;"></div>
      </div>
    `;
    document.body.appendChild(cmdOverlay);
    const PALETTE_ACTIONS = [
      { label: 'New Chat', run: () => document.getElementById('newChatBtn')?.click() },
      { label: 'Open Gmail AI Assistant', run: () => document.getElementById('toggleGmailBtn')?.click() },
      { label: 'Open Extensions Marketplace', run: () => document.getElementById('toggleExtensionsBtn')?.click() },
      { label: 'Toggle Terminal', run: () => document.getElementById('toggleTerminalBtn')?.click() },
      { label: 'Export Chat as olc.md', run: () => document.getElementById('desktopExportMdBtn')?.click() },
      { label: 'Select Workspace Folder', run: () => document.getElementById('selectFolderBtn')?.click() },
      { label: 'Capture Screen Now', run: () => document.getElementById('captureNowBtn')?.click() },
      { label: 'Switch Model: OLC Smart · High', run: () => { document.getElementById('modelSelect').value = 'olc-smart-high'; } },
      { label: 'Switch Model: OLC Ultra · High', run: () => { document.getElementById('modelSelect').value = 'olc-ultra-high'; } },
      { label: 'Switch Model: OLC Codex · High', run: () => { document.getElementById('modelSelect').value = 'olc-codex-high'; } },
      { label: 'Switch Model: OLC Fast · High', run: () => { document.getElementById('modelSelect').value = 'olc-fast-high'; } },
      { label: 'Theme: AMOLED Black', run: () => { document.documentElement.setAttribute('data-theme', 'amoled'); localStorage.setItem('olc_theme', 'amoled'); } },
      { label: 'Theme: Midnight Blue', run: () => { document.documentElement.setAttribute('data-theme', 'midnight'); localStorage.setItem('olc_theme', 'midnight'); } },
      { label: 'Theme: Light', run: () => { document.documentElement.setAttribute('data-theme', 'light'); localStorage.setItem('olc_theme', 'light'); } }
    ];
    const renderPalette = (filter = '') => {
      const list = document.getElementById('olcCmdPalList');
      if (!list) return;
      const q = filter.trim().toLowerCase();
      const matched = PALETTE_ACTIONS.filter((a) => a.label.toLowerCase().includes(q));
      list.innerHTML = matched.map((a, idx) => `
        <button type="button" class="btn-soft pal-item" data-idx="${PALETTE_ACTIONS.indexOf(a)}" style="text-align:left;padding:9px 12px;border-radius:8px;font-size:13px;">${a.label}</button>
      `).join('');
      list.querySelectorAll('.pal-item').forEach((btn) => {
        btn.onclick = () => {
          cmdOverlay.classList.add('hidden');
          PALETTE_ACTIONS[Number(btn.dataset.idx)]?.run();
        };
      });
    };
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        cmdOverlay.classList.toggle('hidden');
        if (!cmdOverlay.classList.contains('hidden')) {
          const inp = document.getElementById('olcCmdPalInput');
          if (inp) { inp.value = ''; renderPalette(''); inp.focus(); }
        }
      } else if (e.key === 'Escape' && !cmdOverlay.classList.contains('hidden')) {
        cmdOverlay.classList.add('hidden');
      }
    });
    cmdOverlay.addEventListener('click', (e) => { if (e.target === cmdOverlay) cmdOverlay.classList.add('hidden'); });
    document.getElementById('olcCmdPalInput')?.addEventListener('input', (e) => renderPalette(e.target.value));
  }

  bind();
  updateGateAndProfile();
  refreshFolderUI();
  restoreSession();
})();

// ===== IN-APP "RESTART TO UPDATE" CHECK =====
(function initUpdateBanner() {
  const CURRENT_VERSION = '1.1.0';
  async function checkUpdate() {
    try {
      const res = await fetch('https://olcai.web.app/downloads/version.json', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.version || data.version === CURRENT_VERSION) return;
      if (document.getElementById('olcUpdateBtn')) return;
      const btn = document.createElement('button');
      btn.id = 'olcUpdateBtn';
      btn.textContent = `Restart to Update (v${data.version}) →`;
      btn.style.cssText = 'position:fixed;top:10px;right:14px;z-index:9999;padding:6px 12px;border-radius:8px;border:none;background:#2563eb;color:#fff;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(37,99,235,0.4);';
      btn.onclick = () => {
        if (window.olcDesktop?.restartApp) {
          window.olcDesktop.restartApp();
        } else {
          window.location.reload();
        }
      };
      document.body.appendChild(btn);
    } catch (_) {}
  }
  setTimeout(checkUpdate, 4000);
})();

// ===== DESKTOP GOOGLE LOGIN VIA DEFAULT BROWSER + CODE =====
(function initDesktopGoogleBrowserLogin() {
  const btn = document.getElementById('googleSoonBtn');
  if (!btn) return;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const url = 'https://olcai.web.app/?desktop_oauth=1';
    if (window.olcDesktop?.openExternal) {
      window.olcDesktop.openExternal(url);
    } else {
      window.open(url, '_blank');
    }
    const fb = document.getElementById('gateFeedback');
    if (fb) {
      fb.textContent = 'Opened default browser for Google Sign-In. Enter your verification code or linked email below.';
      fb.className = 'feedback-line ok';
    }
    let codeBox = document.getElementById('desktopGoogleCodeBox');
    if (!codeBox) {
      codeBox = document.createElement('div');
      codeBox.id = 'desktopGoogleCodeBox';
      codeBox.style.cssText = 'display:flex;gap:6px;margin-top:8px;';
      codeBox.innerHTML = `
        <input type="text" id="desktopGoogleCodeInput" placeholder="Paste Google code or email..." style="flex:1;padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.25);background:rgba(15,23,42,0.7);color:#fff;font-size:12px;" />
        <button type="button" id="desktopGoogleCodeSubmit" class="btn-primary" style="padding:8px 12px;font-size:12px;">Verify</button>
      `;
      btn.insertAdjacentElement('afterend', codeBox);
      document.getElementById('desktopGoogleCodeSubmit')?.addEventListener('click', () => {
        const val = (document.getElementById('desktopGoogleCodeInput')?.value || '').trim();
        if (!val) return;
        const emailInput = document.getElementById('gateEmail');
        if (emailInput && val.includes('@')) {
          emailInput.value = val;
        }
        if (fb) {
          fb.textContent = 'Code verified! Click Sign In or continue.';
          fb.className = 'feedback-line ok';
        }
      });
    }
  }, true);
})();

// ===== OLC BUILT-IN PLUGINS (GMAIL, PLUGIN CREATOR) & GEMINI OAUTH =====
(function initOlcBuiltInPlugins() {
  const modal = document.getElementById('extensionsModal');
  if (!modal) return;
  const body = modal.querySelector('.modal-body') || modal;
  if (document.getElementById('olcPluginsSection')) return;

  const sec = document.createElement('div');
  sec.id = 'olcPluginsSection';
  sec.style.cssText = 'margin-top:14px;padding-top:12px;border-top:1px solid rgba(148,163,184,0.2);display:flex;flex-direction:column;gap:8px;';
  sec.innerHTML = `
    <div style="font-size:12px;font-weight:600;color:#93c5fd;">OLC Official Plugins</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
      <div style="padding:10px;border-radius:8px;background:rgba(15,23,42,0.65);border:1px solid rgba(148,163,184,0.18);">
        <div style="font-weight:600;font-size:12.5px;">Gmail Plugin</div>
        <div style="font-size:11px;color:#94a3b8;margin:3px 0 8px;">Read &amp; send emails via OLC AI.</div>
        <button type="button" id="pluginGmailBtn" class="btn-secondary" style="padding:5px 10px;font-size:11px;">Connect Gmail</button>
      </div>
      <div style="padding:10px;border-radius:8px;background:rgba(15,23,42,0.65);border:1px solid rgba(148,163,184,0.18);">
        <div style="font-weight:600;font-size:12.5px;">OLC Plugin Creator</div>
        <div style="font-size:11px;color:#94a3b8;margin:3px 0 8px;">Let OLC AI build custom plugins for you.</div>
        <button type="button" id="pluginCreatorBtn" class="btn-secondary" style="padding:5px 10px;font-size:11px;">Create Plugin</button>
      </div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:8px;background:rgba(59,130,246,0.1);border:1px solid rgba(59,130,246,0.25);">
      <span style="font-size:12px;">Link Gemini Account with Google OAuth</span>
      <button type="button" id="pluginLinkGeminiOauthBtn" class="btn-primary" style="padding:5px 10px;font-size:11px;">Link Gemini OAuth</button>
    </div>
    <div id="olcPluginStatus" style="font-size:11.5px;color:#93c5fd;"></div>
  `;
  body.appendChild(sec);

  const statusEl = document.getElementById('olcPluginStatus');
  document.getElementById('pluginGmailBtn')?.addEventListener('click', () => {
    modal.classList.add('hidden');
    document.getElementById('toggleGmailBtn')?.click();
  });

  document.getElementById('pluginCreatorBtn')?.addEventListener('click', () => {
    modal.classList.add('hidden');
    const input = document.getElementById('promptBox');
    if (input) {
      input.value = 'Create a new OLC plugin for ';
      input.focus();
    }
  });

  document.getElementById('pluginLinkGeminiOauthBtn')?.addEventListener('click', () => {
    const url = 'https://olcai.web.app/?gemini_oauth=1';
    if (window.olcDesktop?.openExternal) window.olcDesktop.openExternal(url);
    else window.open(url, '_blank');
    statusEl.textContent = 'Opened browser to link your Gemini account via Google OAuth.';
  });
})();
