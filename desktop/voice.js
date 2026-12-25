// Shared ChatGPT-style Voice Mode controller (Animated Orb + 5 Voices + 80 Languages + Mic STT + Speech TTS)
(() => {
  const OLC_VOICES = [
    { id: 'atlas', name: 'Atlas', desc: 'Calm & deep', pitch: 0.85, rate: 0.96, prefer: /daniel|alex|david|google uk english male|aaron/i },
    { id: 'nova', name: 'Nova', desc: 'Warm & natural', pitch: 1.12, rate: 1.03, prefer: /samantha|victoria|karen|zira|aria|google us english/i },
    { id: 'echo', name: 'Echo', desc: 'Crisp & fast', pitch: 1.0, rate: 1.13, prefer: /nicky|moira|tessa|mark|ryan/i },
    { id: 'lyra', name: 'Lyra', desc: 'Soft & studio', pitch: 1.08, rate: 0.93, prefer: /ava|allison|kate|serena|susan/i },
    { id: 'titan', name: 'Titan', desc: 'Bold & steady', pitch: 0.76, rate: 0.95, prefer: /fred|rishi|george|guy|tom/i }
  ];

  // 80 languages (77+ global languages including Serbian & Russian)
  const OLC_LANGUAGES = [
    ['en-US', 'English (US)'],
    ['sr-RS', 'Serbian (Srpski)'],
    ['ru-RU', 'Russian (Русский)'],
    ['hr-HR', 'Croatian (Hrvatski)'],
    ['bs-BA', 'Bosnian (Bosanski)'],
    ['sl-SI', 'Slovenian (Slovenščina)'],
    ['mk-MK', 'Macedonian (Македонски)'],
    ['bg-BG', 'Bulgarian (Български)'],
    ['uk-UA', 'Ukrainian (Українська)'],
    ['de-DE', 'German (Deutsch)'],
    ['fr-FR', 'French (Français)'],
    ['es-ES', 'Spanish (Español)'],
    ['it-IT', 'Italian (Italiano)'],
    ['pt-BR', 'Portuguese (Brazil)'],
    ['pt-PT', 'Portuguese (Portugal)'],
    ['nl-NL', 'Dutch (Nederlands)'],
    ['pl-PL', 'Polish (Polski)'],
    ['cs-CZ', 'Czech (Čeština)'],
    ['sk-SK', 'Slovak (Slovenčina)'],
    ['hu-HU', 'Hungarian (Magyar)'],
    ['ro-RO', 'Romanian (Română)'],
    ['el-GR', 'Greek (Ελληνικά)'],
    ['tr-TR', 'Turkish (Türkçe)'],
    ['sv-SE', 'Swedish (Svenska)'],
    ['nb-NO', 'Norwegian (Norsk)'],
    ['da-DK', 'Danish (Dansk)'],
    ['fi-FI', 'Finnish (Suomi)'],
    ['is-IS', 'Icelandic (Íslenska)'],
    ['et-EE', 'Estonian (Eesti)'],
    ['lv-LV', 'Latvian (Latviešu)'],
    ['lt-LT', 'Lithuanian (Lietuvių)'],
    ['sq-AL', 'Albanian (Shqip)'],
    ['ar-SA', 'Arabic (العربية)'],
    ['he-IL', 'Hebrew (עברית)'],
    ['fa-IR', 'Persian (فارسی)'],
    ['hi-IN', 'Hindi (हिन्दी)'],
    ['bn-BD', 'Bengali (বাংলা)'],
    ['ur-PK', 'Urdu (اردو)'],
    ['pa-IN', 'Punjabi (ਪੰਜਾਬੀ)'],
    ['ta-IN', 'Tamil (தமிழ்)'],
    ['te-IN', 'Telugu (తెలుగు)'],
    ['mr-IN', 'Marathi (मराठी)'],
    ['gu-IN', 'Gujarati (ગુજરાતી)'],
    ['kn-IN', 'Kannada (ಕನ್ನಡ)'],
    ['ml-IN', 'Malayalam (മലയാളം)'],
    ['si-LK', 'Sinhala (සිංහල)'],
    ['ne-NP', 'Nepali (नेपाली)'],
    ['zh-CN', 'Chinese Simplified (中文)'],
    ['zh-TW', 'Chinese Traditional (繁體)'],
    ['ja-JP', 'Japanese (日本語)'],
    ['ko-KR', 'Korean (한국어)'],
    ['vi-VN', 'Vietnamese (Tiếng Việt)'],
    ['th-TH', 'Thai (ไทย)'],
    ['id-ID', 'Indonesian (Bahasa Indonesia)'],
    ['ms-MY', 'Malay (Bahasa Melayu)'],
    ['fil-PH', 'Filipino (Tagalog)'],
    ['km-KH', 'Khmer (ភាសាខ្មែរ)'],
    ['lo-LA', 'Lao (ລາວ)'],
    ['my-MM', 'Burmese (မြန်မာ)'],
    ['ka-GE', 'Georgian (ქართული)'],
    ['hy-AM', 'Armenian (Հայերեն)'],
    ['az-AZ', 'Azerbaijani (Azərbaycan)'],
    ['kk-KZ', 'Kazakh (Қазақша)'],
    ['uz-UZ', 'Uzbek (Oʻzbek)'],
    ['mn-MN', 'Mongolian (Монгол)'],
    ['sw-KE', 'Swahili (Kiswahili)'],
    ['af-ZA', 'Afrikaans'],
    ['zu-ZA', 'Zulu (isiZulu)'],
    ['am-ET', 'Amharic (አማርኛ)'],
    ['yo-NG', 'Yoruba'],
    ['ha-NG', 'Hausa'],
    ['en-GB', 'English (UK)'],
    ['en-AU', 'English (Australia)'],
    ['es-MX', 'Spanish (Mexico)'],
    ['fr-CA', 'French (Canada)'],
    ['ca-ES', 'Catalan (Català)'],
    ['eu-ES', 'Basque (Euskara)'],
    ['gl-ES', 'Galician (Galego)'],
    ['ga-IE', 'Irish (Gaeilge)'],
    ['cy-GB', 'Welsh (Cymraeg)']
  ];

  function createVoiceModalHTML() {
    return `
      <div class="olc-voice-backdrop hidden" id="olcVoiceModal">
        <div class="olc-voice-panel">
          <div class="olc-voice-top">
            <div class="olc-voice-title">OLC Voice Mode · ${OLC_LANGUAGES.length} Languages</div>
            <div class="olc-voice-selectors">
              <select id="olcVoiceLangPicker" title="Choose Language (${OLC_LANGUAGES.length}+)">
                ${OLC_LANGUAGES.map(([code, label]) => `<option value="${code}">${label}</option>`).join('')}
              </select>
              <select id="olcVoicePicker" title="Choose Voice">
                ${OLC_VOICES.map((v) => `<option value="${v.id}">${v.name}</option>`).join('')}
              </select>
              <button class="olc-voice-close" id="olcVoiceCloseBtn" title="Close Voice Mode">×</button>
            </div>
          </div>

          <div class="olc-voice-stage">
            <div class="olc-voice-orb idle" id="olcVoiceOrb">
              <div class="orb-ring r1"></div>
              <div class="orb-ring r2"></div>
              <div class="orb-core"></div>
            </div>
            <div class="olc-voice-state" id="olcVoiceStateLabel">Tap microphone or pick a voice &amp; language</div>
            <div class="olc-voice-transcript" id="olcVoiceTranscript"></div>
          </div>

          <div class="olc-voice-pills">
            ${OLC_VOICES.map((v, i) => `
              <button class="voice-chip ${i === 0 ? 'active' : ''}" data-voice-id="${v.id}">
                <span>${v.name}</span>
              </button>
            `).join('')}
          </div>

          <div class="olc-voice-controls">
            <select id="olcVoiceModelSelect" title="Switch Speak AI Model" style="padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.25);background:rgba(15,23,42,0.85);color:#fff;font-size:12px;">
              <option value="olc-auto">OLC Auto</option>
              <option value="olc-fast-standard">OLC Fast · Standard</option>
              <option value="olc-fast-high">OLC Fast · High</option>
              <option value="olc-codex-standard">OLC Codex · Standard</option>
              <option value="olc-codex-high">OLC Codex · High</option>
              <option value="olc-local-fast">OLC Local · Fast</option>
              <option value="olc-local-standard">OLC Local · Standard</option>
            </select>
            <button class="voice-mic-btn" id="olcVoiceMicBtn">Speak</button>
            <button class="voice-stop-btn" id="olcVoiceStopBtn">Stop Audio</button>
            <input type="text" id="olcVoiceTextFallback" placeholder="Or type to hear OLC reply aloud..." />
          </div>
        </div>
      </div>
    `;
  }

  function injectStyles() {
    if (document.getElementById('olc-voice-styles')) return;
    const style = document.createElement('style');
    style.id = 'olc-voice-styles';
    style.textContent = `
      .olc-voice-backdrop {
        position: fixed; inset: 0; z-index: 120;
        background: rgba(10, 11, 15, 0.9); backdrop-filter: blur(20px);
        display: grid; place-items: center; padding: 20px;
      }
      .olc-voice-panel {
        width: min(560px, 95vw);
        background: #17181d; border: 1px solid rgba(255,255,255,0.12);
        border-radius: 24px; padding: 22px;
        display: flex; flex-direction: column; gap: 18px;
        box-shadow: 0 32px 90px rgba(0,0,0,0.7);
      }
      .olc-voice-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .olc-voice-title { font-weight: 700; font-size: 14.5px; color: #f4f4f5; }
      .olc-voice-selectors { display: flex; align-items: center; gap: 7px; }
      .olc-voice-selectors select {
        background: #23252d; color: #f4f4f5; border: 1px solid rgba(255,255,255,0.12);
        border-radius: 10px; padding: 6px 9px; font-size: 12px; max-width: 170px;
      }
      .olc-voice-close {
        width: 32px; height: 32px; border-radius: 50%; background: #23252d;
        color: #f4f4f5; border: 1px solid rgba(255,255,255,0.12); font-size: 18px; cursor: pointer;
      }
      .olc-voice-stage {
        display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 18px 10px;
      }
      .olc-voice-orb {
        position: relative; width: 156px; height: 156px; display: grid; place-items: center;
      }
      .olc-voice-orb .orb-core {
        width: 108px; height: 108px; border-radius: 50%;
        background: radial-gradient(circle at 35% 30%, #93c5fd, #3b82f6 55%, #1d4ed8);
        box-shadow: 0 0 42px rgba(59,130,246,0.45);
        transition: transform 0.25s ease, filter 0.25s ease;
      }
      .olc-voice-orb .orb-ring {
        position: absolute; inset: 0; border-radius: 50%;
        border: 1.5px solid rgba(96,165,250,0.35);
      }
      .olc-voice-orb.idle .orb-core { animation: orbBreathe 3.2s ease-in-out infinite; }
      .olc-voice-orb.listening .orb-core {
        background: radial-gradient(circle at 35% 30%, #6ee7b7, #10b981 60%, #047857);
        box-shadow: 0 0 48px rgba(16,185,129,0.55);
        animation: orbListen 0.9s ease-in-out infinite;
      }
      .olc-voice-orb.listening .r1 { animation: ringExpand 1.3s ease-out infinite; }
      .olc-voice-orb.thinking .orb-core { animation: orbThink 1.1s linear infinite; filter: hue-rotate(25deg); }
      .olc-voice-orb.speaking .orb-core { animation: orbSpeak 0.45s ease-in-out infinite alternate; }
      .olc-voice-orb.speaking .r1, .olc-voice-orb.speaking .r2 {
        animation: ringExpand 1.1s ease-out infinite;
      }
      .olc-voice-orb.speaking .r2 { animation-delay: 0.45s; }
      @keyframes orbBreathe { 0%,100% { transform: scale(1); } 50% { transform: scale(1.06); } }
      @keyframes orbListen { 0%,100% { transform: scale(1); } 50% { transform: scale(1.13); } }
      @keyframes orbSpeak { 0% { transform: scale(0.97); } 100% { transform: scale(1.16); } }
      @keyframes orbThink { 0% { transform: scale(0.95) rotate(0deg); } 50% { transform: scale(1.06) rotate(180deg); } 100% { transform: scale(0.95) rotate(360deg); } }
      @keyframes ringExpand { 0% { transform: scale(0.76); opacity: 0.8; } 100% { transform: scale(1.38); opacity: 0; } }
      .olc-voice-state { font-size: 13.5px; font-weight: 600; color: #e4e4e7; }
      .olc-voice-transcript {
        font-size: 13px; color: #9ca3af; text-align: center; min-height: 36px; max-height: 90px; overflow-y: auto;
      }
      .olc-voice-pills { display: flex; justify-content: center; flex-wrap: wrap; gap: 7px; }
      .voice-chip {
        background: #23252d; color: #9ca3af; border: 1px solid rgba(255,255,255,0.1);
        border-radius: 999px; padding: 6px 13px; font-size: 12.5px; cursor: pointer;
      }
      .voice-chip.active { background: #3b82f6; color: #fff; border-color: #3b82f6; font-weight: 600; }
      .olc-voice-controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
      .voice-mic-btn {
        background: #ffffff; color: #111; border: none; border-radius: 999px;
        padding: 9px 18px; font-size: 13px; font-weight: 700; cursor: pointer;
      }
      .voice-stop-btn {
        background: #23252d; color: #f4f4f5; border: 1px solid rgba(255,255,255,0.12);
        border-radius: 999px; padding: 9px 14px; font-size: 12.5px; cursor: pointer;
      }
      .olc-voice-controls input {
        flex: 1; min-width: 170px; background: #23252d; color: #f4f4f5;
        border: 1px solid rgba(255,255,255,0.12); border-radius: 999px; padding: 9px 14px; font-size: 13px;
      }
    `;
    document.head.appendChild(style);
  }

  window.initOlcVoiceMode = function ({ onSendVoiceText }) {
    injectStyles();
    if (!document.getElementById('olcVoiceModal')) {
      document.body.insertAdjacentHTML('beforeend', createVoiceModalHTML());
    }

    const modal = document.getElementById('olcVoiceModal');
    const orb = document.getElementById('olcVoiceOrb');
    const stateLabel = document.getElementById('olcVoiceStateLabel');
    const transcriptEl = document.getElementById('olcVoiceTranscript');
    const picker = document.getElementById('olcVoicePicker');
    const langPicker = document.getElementById('olcVoiceLangPicker');
    const micBtn = document.getElementById('olcVoiceMicBtn');
    const stopBtn = document.getElementById('olcVoiceStopBtn');
    const fallbackInput = document.getElementById('olcVoiceTextFallback');

    let selectedVoiceId = localStorage.getItem('olc_voice_id') || 'atlas';
    let selectedLang = localStorage.getItem('olc_voice_lang') || 'en-US';
    let recognition = null;

    function syncVoiceSelection(id) {
      selectedVoiceId = id;
      localStorage.setItem('olc_voice_id', id);
      picker.value = id;
      document.querySelectorAll('.voice-chip').forEach((c) => c.classList.toggle('active', c.dataset.voiceId === id));
    }

    langPicker.value = selectedLang;
    langPicker.onchange = () => {
      selectedLang = langPicker.value;
      localStorage.setItem('olc_voice_lang', selectedLang);
      const label = OLC_LANGUAGES.find((l) => l[0] === selectedLang)?.[1] || selectedLang;
      setOrbState('idle', `Language set to ${label}`);
    };

    syncVoiceSelection(selectedVoiceId);

    function setOrbState(mode, label) {
      orb.className = `olc-voice-orb ${mode}`;
      if (label) stateLabel.textContent = label;
    }

    function speakReply(text) {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const profile = OLC_VOICES.find((v) => v.id === selectedVoiceId) || OLC_VOICES[0];
      const utter = new SpeechSynthesisUtterance(text.replace(/```[\s\S]*?```/g, 'Code ready in chat.'));
      utter.lang = selectedLang;

      const sysVoices = window.speechSynthesis.getVoices();
      const langPrefix = selectedLang.split('-')[0].toLowerCase();
      const langVoices = sysVoices.filter((sv) => (sv.lang || '').toLowerCase().startsWith(langPrefix));
      const pool = langVoices.length ? langVoices : sysVoices;
      const matched = pool.find((sv) => profile.prefer.test(sv.name)) || pool[OLC_VOICES.indexOf(profile) % Math.max(1, pool.length)];

      if (matched) utter.voice = matched;
      utter.pitch = profile.pitch;
      utter.rate = profile.rate;
      utter.onstart = () => setOrbState('speaking', `Speaking (${profile.name} · ${selectedLang})...`);
      utter.onend = () => {
        setOrbState('idle', `${profile.name} ready · Listening...`);
        const backdrop = document.getElementById('olcVoiceBackdrop');
        const mic = document.getElementById('olcVoiceMicBtn');
        if (backdrop?.classList.contains('open') && mic && !mic.disabled && !mic.classList.contains('listening')) {
          setTimeout(() => {
            try {
              if (backdrop.classList.contains('open') && !mic.classList.contains('listening')) mic.click();
            } catch (_) {}
          }, 500);
        }
      };
      window.speechSynthesis.speak(utter);
    }

    async function handleSpokenQuery(text) {
      if (!text.trim()) return;
      const langLabel = OLC_LANGUAGES.find((l) => l[0] === selectedLang)?.[1] || selectedLang;
      transcriptEl.textContent = `You: "${text}"`;
      setOrbState('thinking', `Thinking (${langLabel})...`);
      try {
        const reply = await onSendVoiceText(text, { langCode: selectedLang, langLabel });
        transcriptEl.textContent = reply;
        speakReply(reply);
      } catch (err) {
        setOrbState('idle', 'Error: ' + err.message);
      }
    }

    picker.onchange = () => {
      syncVoiceSelection(picker.value);
      const v = OLC_VOICES.find((x) => x.id === picker.value);
      speakReply(`Hi, I am ${v.name}.`);
    };

    document.querySelectorAll('.voice-chip').forEach((chip) => {
      chip.onclick = () => {
        syncVoiceSelection(chip.dataset.voiceId);
        const v = OLC_VOICES.find((x) => x.id === chip.dataset.voiceId);
        speakReply(`Voice switched to ${v.name}.`);
      };
    });

    let mediaRecorder = null;
    let mediaChunks = [];
    let mediaStream = null;

    async function toggleDesktopMicRecording() {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        micBtn.textContent = 'Transcribing...';
        micBtn.disabled = true;
        mediaRecorder.stop();
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setOrbState('idle', 'Microphone unavailable — type below to talk.');
        fallbackInput.focus();
        return;
      }

      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaChunks = [];
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '');
        mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);

        mediaRecorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) mediaChunks.push(ev.data);
        };

        mediaRecorder.onstop = async () => {
          mediaStream?.getTracks().forEach((t) => t.stop());
          mediaStream = null;
          const blob = new Blob(mediaChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
          mediaRecorder = null;
          micBtn.textContent = 'Speak';
          micBtn.disabled = false;

          if (blob.size < 400) {
            setOrbState('idle', 'No speech detected — try again.');
            return;
          }

          setOrbState('thinking', 'Transcribing voice...');
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            const audioBase64 = String(dataUrl).split(',')[1] || '';
            const { url, token } = await window.olcDesktop.apiInfo();
            const r = await fetch(`${url}/api/voice/transcribe`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-OLC-Local': token },
              body: JSON.stringify({ audioBase64, mimeType: blob.type || 'audio/webm' })
            });
            const j = await r.json();
            if (!r.ok || !j.ok || !j.text) {
              throw new Error(j?.error || 'Could not transcribe audio.');
            }
            await handleSpokenQuery(j.text);
          } catch (err) {
            setOrbState('idle', 'Voice error: ' + err.message);
          }
        };

        mediaRecorder.start();
        setOrbState('listening', 'Listening... click "Stop & Send" when done');
        micBtn.textContent = 'Stop & Send';
      } catch (err) {
        mediaStream?.getTracks().forEach((t) => t.stop());
        mediaStream = null;
        mediaRecorder = null;
        micBtn.textContent = 'Speak';
        micBtn.disabled = false;
        setOrbState('idle', 'Mic permission denied or unavailable.');
      }
    }

    micBtn.onclick = () => {
      if (window.olcDesktop) {
        toggleDesktopMicRecording();
        return;
      }

      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        toggleDesktopMicRecording();
        return;
      }
      if (recognition) {
        recognition.stop();
        recognition = null;
        return;
      }
      recognition = new SR();
      recognition.lang = selectedLang;
      recognition.interimResults = true;
      setOrbState('listening', `Listening (${selectedLang})...`);
      micBtn.textContent = 'Listening...';

      let finalText = '';
      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalText += t + ' ';
          else interim += t;
        }
        transcriptEl.textContent = finalText || interim;
      };
      recognition.onerror = (e) => {
        micBtn.textContent = 'Speak';
        recognition = null;
        if (e.error === 'network' || e.error === 'service-not-allowed') {
          toggleDesktopMicRecording();
          return;
        }
        setOrbState('idle', 'Mic error: ' + e.error);
      };
      recognition.onend = () => {
        micBtn.textContent = 'Speak';
        recognition = null;
        if (finalText.trim()) handleSpokenQuery(finalText.trim());
        else setOrbState('idle', 'Tap Speak to talk');
      };
      recognition.start();
    };

    stopBtn.onclick = () => {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      if (recognition) recognition.stop();
      if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
      setOrbState('idle', 'Audio stopped');
    };

    fallbackInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = fallbackInput.value.trim();
        if (!val) return;
        fallbackInput.value = '';
        handleSpokenQuery(val);
      }
    });

    document.getElementById('olcVoiceCloseBtn').onclick = () => {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      if (recognition) recognition.stop();
      modal.classList.add('hidden');
    };

    return {
      open: () => {
        modal.classList.remove('hidden');
        setOrbState('idle', 'Tap Speak or choose a language & voice');
      },
      getLanguage: () => ({
        langCode: selectedLang,
        langLabel: OLC_LANGUAGES.find((l) => l[0] === selectedLang)?.[1] || selectedLang
      })
    };
  };
})();

document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'olcVoiceModelSelect') {
    const mainSelect = document.getElementById('modelSelect');
    if (mainSelect) {
      mainSelect.value = e.target.value;
      mainSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
});
