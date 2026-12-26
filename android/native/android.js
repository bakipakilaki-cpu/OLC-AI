// Android layer: native speech, file saving, back button and the phone layout.
// Loaded before voice.js and app.js, only inside the Android app.
(() => {
  const native = (method, options = {}, plugin = 'OlcNative') => window.Capacitor.nativePromise(plugin, method, options);
  const $ = (id) => document.getElementById(id);
  const icon = (d) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

  /* ---------- Speech: Android WebView has neither SpeechRecognition nor speechSynthesis ---------- */
  let activeRecognition = null;
  const utterances = new Map();
  let utteranceId = 0;

  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() {
      activeRecognition = this;
      native('startListening', { lang: this.lang || 'en-US' }).catch((err) => {
        if (activeRecognition !== this) return;
        activeRecognition = null;
        this.onerror?.({ error: err?.message || 'not-allowed' });
      });
    }
    stop() { native('stopListening').catch(() => {}); }
    abort() { this.stop(); }
  };
  window.SpeechSynthesisUtterance = class {
    constructor(text = '') { this.text = text; this.lang = 'en-US'; this.pitch = 1; this.rate = 1; }
  };
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      getVoices: () => [],
      cancel: () => { utterances.clear(); native('stopSpeaking').catch(() => {}); },
      speak: (u) => {
        const id = String(++utteranceId);
        utterances.set(id, u);
        native('speak', { id, text: u.text, lang: u.lang, pitch: u.pitch, rate: u.rate })
          .catch(() => { utterances.delete(id); u.onend?.({}); });
      }
    }
  });

  window.__olcNativeEvent = (e) => {
    if (e.type.startsWith('tts')) {
      const u = utterances.get(e.id);
      if (!u) return;
      if (e.type === 'ttsStart') u.onstart?.({});
      else { utterances.delete(e.id); u.onend?.({}); }
      return;
    }
    const rec = activeRecognition;
    if (!rec) return;
    if (e.type === 'sttResult') {
      const result = [{ transcript: e.text }];
      result.isFinal = e.final;
      rec.onresult?.({ resultIndex: 0, results: [result] });
      if (!e.final) return;
    }
    activeRecognition = null;
    if (e.type === 'sttError') rec.onerror?.({ error: e.error });
    else rec.onend?.({});
  };

  /* ---------- Files: blob downloads go through the Android "save as" screen ---------- */
  // A neutral type is used because Android renames main.py to main.py.txt when told it is plain text.
  const anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click() {
    if (!this.hasAttribute('download') || !/^(blob|data):/.test(this.href)) return anchorClick.call(this);
    const name = this.download || 'olc-file';
    fetch(this.href).then((r) => r.blob()).then((blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => resolve({ name, mime: /\.pdf$/i.test(name) ? 'application/pdf' : 'application/octet-stream', base64: String(reader.result).split(',')[1] || '' });
      reader.readAsDataURL(blob);
    })).then((file) => native('saveFile', file)).catch((err) => {
      if (err?.message !== 'cancelled') alert('The file could not be saved.');
    });
  };

  /* ---------- Phone layout ---------- */
  const goTo = (tab) => document.querySelector(`.nav-btn[data-tab="${tab}"]`)?.click();
  const closeDrawer = () => $('wsDrawerCloseBtn')?.click();

  function buildLayout() {
    // Not available on Google Play: desktop installers, codes sold elsewhere, and developer/admin tools.
    ['redeemCodeInput', 'newApiKeyName', 'testApiBtn', 'linkGoogleBtn'].forEach((id) => $(id)?.closest('.card')?.classList.add('android-off'));
    ['profileDownloadBtn', 'googleSoonBtn', 'adminNavTab', 'download25mModal'].forEach((id) => $(id)?.classList.add('android-off'));
    document.querySelector('.auth-divider')?.classList.add('android-off');
    // These need a desktop or WebGPU.
    document.querySelectorAll('#wsModelSelect option[value^="olc-local"], #wsModelSelect option[value="olc-webllm"], #olcVoiceModelSelect option[value^="olc-local"]').forEach((o) => o.remove());

    const topbar = document.querySelector('.gpt-topbar');
    const tools = topbar.lastElementChild;
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'android-bar-btn';
    plus.setAttribute('aria-label', 'New chat');
    plus.innerHTML = icon('M12 5v14M5 12h14');
    plus.onclick = () => $('newChatBtn')?.click();
    topbar.appendChild(plus);

    const nav = document.createElement('div');
    nav.className = 'android-nav';
    const item = (label, run) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = () => { closeDrawer(); run(); };
      nav.appendChild(b);
    };
    item('Remote', () => goTo('remote'));
    item('Account', () => goTo('account'));
    const share = $('webShareChatBtn');
    share.className = '';
    share.textContent = 'Share';
    $('webExportMdBtn').className = '';
    $('webExportMdBtn').textContent = 'Save chat as file';
    const theme = document.createElement('label');
    theme.append('Theme', $('webThemeSelect'));
    nav.append(share, $('webExportMdBtn'), theme);
    tools.remove();
    $('wsQuotaBox').before(nav);

    [['view-remote', 'Remote'], ['view-account', 'Account']].forEach(([id, title]) => {
      const bar = document.createElement('div');
      bar.className = 'android-page-bar';
      bar.innerHTML = `<button type="button" class="android-bar-btn" aria-label="Back to chat">${icon('M19 12H5M12 19l-7-7 7-7')}</button><h1>${title}</h1>`;
      bar.querySelector('button').onclick = () => goTo('workspace');
      $(id).prepend(bar);
    });
  }

  /* ---------- Back button: returns true when the page handled it ---------- */
  window.olcBack = () => {
    const shown = (el) => el && !el.classList.contains('hidden') && !el.classList.contains('android-off');
    const dialog = document.querySelector('dialog[open]');
    if (dialog) { dialog.close(); return true; }
    if (shown($('olcVoiceModal'))) { $('olcVoiceCloseBtn').click(); return true; }
    if (shown($('htmlPreviewModal'))) { $('closeHtmlPreviewBtn').click(); return true; }
    if ($('wsSidebar')?.classList.contains('open')) { closeDrawer(); return true; }
    if (shown($('mainAppShell')) && !$('view-workspace').classList.contains('active')) { goTo('workspace'); return true; }
    return false;
  };

  /* ---------- Theme and keyboard ---------- */
  const root = document.documentElement;
  // On older WebViews the page does not reach behind the status bar, which then stays dark.
  const behindBars = () => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;height:env(safe-area-inset-top, 0px)';
    root.appendChild(probe);
    const height = probe.offsetHeight;
    probe.remove();
    return height > 0;
  };
  const syncBars = () => native('setStyle', { style: root.dataset.theme === 'light' && behindBars() ? 'LIGHT' : 'DARK' }, 'SystemBars').catch(() => {});
  new MutationObserver(syncBars).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  let tallest = window.innerHeight;
  window.addEventListener('resize', () => {
    tallest = Math.max(tallest, window.innerHeight);
    root.classList.toggle('ime-open', tallest - window.innerHeight > 140);
  });

  buildLayout();
  syncBars();
})();
