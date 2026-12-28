// Shared ChatGPT-style Voice Mode controller (Animated Orb + 5 Voices + 80 Languages + Mic STT + Speech TTS)
(() => {
  const OLC_VOICES = [
    { id: 'atlas', name: 'Atlas', desc: 'Calm', rate: 0.98, prefer: /daniel|alex|david|aaron|evan|nathan|guy|andrew|google uk english male/i },
    { id: 'nova', name: 'Nova', desc: 'Warm', rate: 1, prefer: /samantha|zoe|aria|jenny|zira|google us english/i },
    { id: 'echo', name: 'Echo', desc: 'Quick', rate: 1.08, prefer: /nicky|moira|tessa|ryan|mark|emma/i },
    { id: 'lyra', name: 'Lyra', desc: 'Soft', rate: 0.95, prefer: /ava|allison|kate|serena|susan|michelle/i },
    { id: 'titan', name: 'Titan', desc: 'Steady', rate: 0.96, prefer: /tom|rishi|george|oliver|brian|christopher/i }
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

  // Joke and robot voices that come with macOS. They must never read a reply.
  const BAD_VOICES = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|pipe organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;
  const ROBOT_VOICES = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b|espeak/i;
  // When a language has no voice of its own, these sound right. Any other voice would read it with a foreign accent.
  const CLOSE_LANGUAGES = { sr: ['hr', 'bs'], bs: ['hr', 'sr'], hr: ['bs', 'sr'], nb: ['no', 'nn'], fil: ['tl'], he: ['iw'], id: ['in'] };
  const SOUTH_SLAVIC = ['sr', 'hr', 'bs'];
  const COMMON_WORDS = {
    en: 'the and is are you your to of in it that for with this have can what not be my was will how hello hi thanks yes please',
    sr: 'je i da se na u su za sam si ti ja od što šta sta kako ovo to koji koja koje ali ili nije nisam mogu možeš mozes može moze imam ima biti bi ako kad sa će ce ću cu samo sada dobro zdravo ćao cao hvala molim treba tvoj moj vam mi te ga',
    sl: 'je in da se na ne za sem si ti jaz od kaj kako to ki ali ni lahko ima če bi samo zdaj dobro živjo hvala prosim ste smo pa tudi',
    de: 'der die das und ist nicht ich du sie wir ein eine zu mit für auf von den wie was kann hallo danke bitte',
    fr: 'le la les et est une des pas je tu vous nous pour avec que qui dans sur bonjour merci oui ce du',
    es: 'el la los las y es una no que de en por con para yo tú usted como qué hola gracias sí está puedo del',
    it: 'il lo la gli e è una non che di per con sono come cosa ciao grazie sì posso della questo',
    pt: 'o os as e é uma não que de em por com para eu você como olá obrigado sim está posso do da isso',
    nl: 'de het een en is niet ik je jij wij van voor met op dat wat hoe kan hallo bedankt ja',
    pl: 'i w z na nie to jest się że co jak do dla ale czy mogę cześć dziękuję tak jestem są',
    cs: 'a je se na v že to jak co ale pro jsem jsi není mohu ahoj děkuji ano jsou který',
    sk: 'a je sa na v že to ako čo ale pre som si nie je môžem ahoj ďakujem áno sú ktorý',
    hu: 'a az és van nem hogy egy ez én te mit szia köszönöm igen vagy de meg',
    ro: 'și este nu că un o de la cu pentru eu tu ce cum salut mulțumesc da sunt pot',
    tr: 've bir bu için ne ben sen değil var mı nasıl merhaba teşekkürler evet çok ile',
    sv: 'och är inte jag du det en ett för med som på vad hur hej tack ja kan'
  };
  const WORD_SETS = Object.entries(COMMON_WORDS).map(([base, words]) => [base, new Set(words.split(' '))]);
  const SCRIPTS = [
    [/[\u3040-\u30ff]/, ['ja']], [/[\uac00-\ud7af]/, ['ko']], [/[\u4e00-\u9fff]/, ['zh', 'ja']],
    [/[\u0370-\u03ff]/, ['el']], [/[\u0590-\u05ff]/, ['he']], [/[\u0600-\u06ff]/, ['ar', 'fa', 'ur']],
    [/[\u0900-\u097f]/, ['hi', 'mr', 'ne']], [/[\u0980-\u09ff]/, ['bn']], [/[\u0a00-\u0a7f]/, ['pa']],
    [/[\u0a80-\u0aff]/, ['gu']], [/[\u0b80-\u0bff]/, ['ta']], [/[\u0c00-\u0c7f]/, ['te']], [/[\u0c80-\u0cff]/, ['kn']],
    [/[\u0d00-\u0d7f]/, ['ml']], [/[\u0d80-\u0dff]/, ['si']], [/[\u0e00-\u0e7f]/, ['th']], [/[\u0e80-\u0eff]/, ['lo']],
    [/[\u1000-\u109f]/, ['my']], [/[\u1780-\u17ff]/, ['km']], [/[\u10a0-\u10ff]/, ['ka']], [/[\u0530-\u058f]/, ['hy']],
    [/[\u1200-\u137f]/, ['am']]
  ];
  const CYRILLIC = ['ru', 'sr', 'uk', 'bg', 'mk', 'kk', 'mn'];

  const baseOf = (code) => String(code || '').toLowerCase().split(/[-_]/)[0];
  // Keeps the chosen region (en-GB, pt-PT) when the text is in the same language.
  const fullCode = (base, chosen) => (baseOf(chosen) === base ? chosen : (OLC_LANGUAGES.find(([code]) => baseOf(code) === base)?.[0] || base));

  // The language a text is written in, or `chosen` when the text does not tell.
  function detectLanguage(text, chosen) {
    const sample = String(text || '').slice(0, 1500).toLowerCase();
    const chosenBase = baseOf(chosen);
    const letters = (sample.match(/\p{L}/gu) || []).length || 1;
    const share = (re) => (sample.match(new RegExp(re.source, 'g')) || []).length / letters;

    if (share(/[\u0400-\u04ff]/) > 0.4) {
      if (/[ђћ]/.test(sample)) return fullCode('sr', chosen);
      if (/[ѓќѕ]/.test(sample)) return fullCode('mk', chosen);
      if (/[іїєґ]/.test(sample) && chosenBase !== 'kk') return fullCode('uk', chosen);
      if (CYRILLIC.includes(chosenBase)) return chosen;
      if (/[јљњџ]/.test(sample)) return fullCode('sr', chosen);
      if (/[ыэё]/.test(sample)) return fullCode('ru', chosen);
      return fullCode(/(^|\s)(је|да|се|сам|шта|како|здраво|хвала)(\s|$|[,.!?])/.test(sample) ? 'sr' : 'ru', chosen);
    }
    for (const [re, bases] of SCRIPTS) {
      if (share(re) > 0.25) return bases.includes(chosenBase) ? chosen : fullCode(bases[0], chosen);
    }

    const words = sample.match(/\p{L}+/gu) || [];
    const south = SOUTH_SLAVIC.includes(chosenBase);
    let best = null;
    let bestScore = 0;
    let chosenScore = 0;
    for (const [base, set] of WORD_SETS) {
      let score = words.filter((w) => set.has(w)).length;
      if (base === 'sr') score += (sample.match(/[ćđ]/g) || []).length;
      if (base === chosenBase || (base === 'sr' && south)) chosenScore = score;
      if (score > bestScore) { best = base; bestScore = score; }
    }
    if (!best || chosenScore === bestScore) return chosen;
    // A chosen language without a word list is replaced only when the text is clearly something else.
    const known = south || WORD_SETS.some(([base]) => base === chosenBase);
    if (!known && bestScore < Math.max(3, words.length * 0.2)) return chosen;
    if (best === 'sr' && south) return chosen;
    return fullCode(best, chosen);
  }

  // The most natural installed voice for a language, or null when none can say it properly.
  function pickVoice(voices, lang, profile) {
    const wanted = String(lang).toLowerCase().replace('_', '-');
    const base = baseOf(lang);
    const score = (v) => {
      const name = v.name || '';
      const id = `${name} ${v.voiceURI || ''}`;
      let s = 0;
      if (/natural|neural/i.test(id)) s += 60;
      else if (/premium/i.test(id)) s += 55;
      else if (/enhanced|siri/i.test(id)) s += 45;
      else if (/google/i.test(id)) s += 30;
      if (ROBOT_VOICES.test(name)) s -= 40;
      if (String(v.lang).toLowerCase().replace('_', '-') === wanted) s += 20;
      if (profile.prefer.test(name)) s += 15;
      return s;
    };
    for (const option of [base, ...(CLOSE_LANGUAGES[base] || [])]) {
      const pool = voices.filter((v) => baseOf(v.lang) === option && !BAD_VOICES.test(v.name || ''));
      if (pool.length) return pool.reduce((a, b) => (score(b) > score(a) ? b : a));
    }
    return null;
  }

  const SERBIAN_LATIN = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'đ', е: 'e', ж: 'ž', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'č', џ: 'dž', ш: 'š' };
  const toLatin = (text) => text.replace(/[\u0400-\u04ff]/g, (c) => {
    const latin = SERBIAN_LATIN[c.toLowerCase()];
    if (!latin) return c;
    return c === c.toLowerCase() ? latin : latin[0].toUpperCase() + latin.slice(1);
  });

  // Leaves only what a person would say out loud.
  const speakable = (text) => String(text || '')
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(#{1,6}|[-*+>]|\|)\s+/gm, '')
    .replace(/^[\s|:-]+$/gm, '')
    .replace(/[*`~|]|__/g, '')
    .replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, '')
    .trim();

  // Browsers cut long speech off, so it goes in short parts.
  function inParts(text) {
    const parts = [];
    for (const sentence of text.split(/(?<=[.!?…。！？])\s+|\n+/)) {
      let rest = sentence.trim();
      while (rest.length > 220) {
        const cut = Math.max(rest.lastIndexOf(', ', 220) + 1, 0) || rest.lastIndexOf(' ', 220);
        const at = cut > 40 ? cut : 220;
        parts.push(rest.slice(0, at).trim());
        rest = rest.slice(at).trim();
      }
      if (!/[\p{L}\p{N}]/u.test(rest)) continue;
      // Short sentences stay together, otherwise there is a pause after each one.
      const last = parts.length - 1;
      if (last >= 0 && parts[last].length + rest.length < 200) parts[last] += (/[.!?…:;,。！？]$/.test(parts[last]) ? ' ' : '. ') + rest;
      else parts.push(rest);
    }
    return parts;
  }

  // Browsers load the voice list late: reading it at once can give an empty list.
  const loadVoices = () => new Promise((resolve) => {
    const synth = window.speechSynthesis;
    const now = synth.getVoices();
    if (now.length) return resolve(now);
    const finish = () => { clearTimeout(timer); synth.removeEventListener?.('voiceschanged', finish); resolve(synth.getVoices()); };
    const timer = setTimeout(finish, 1500);
    synth.addEventListener?.('voiceschanged', finish);
  });

  const SAMPLES = {
    en: (name) => `Hi, I am ${name}. This is how I sound.`,
    sr: (name) => `Zdravo, ja sam ${name}. Ovako zvučim.`,
    hr: (name) => `Bok, ja sam ${name}. Ovako zvučim.`,
    bs: (name) => `Zdravo, ja sam ${name}. Ovako zvučim.`
  };

  window.olcVoiceTools = { detectLanguage, pickVoice, speakable, inParts, toLatin, voices: OLC_VOICES };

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
    let langChosen = Boolean(localStorage.getItem('olc_voice_lang'));
    let selectedLang = localStorage.getItem('olc_voice_lang')
      || OLC_LANGUAGES.find(([code]) => code === navigator.language)?.[0]
      || OLC_LANGUAGES.find(([code]) => baseOf(code) === baseOf(navigator.language))?.[0]
      || 'en-US';
    let recognition = null;
    let speechRun = 0;

    function syncVoiceSelection(id) {
      selectedVoiceId = id;
      localStorage.setItem('olc_voice_id', id);
      picker.value = id;
      document.querySelectorAll('.voice-chip').forEach((c) => c.classList.toggle('active', c.dataset.voiceId === id));
    }

    langPicker.value = selectedLang;
    langPicker.onchange = () => {
      selectedLang = langPicker.value;
      langChosen = true;
      localStorage.setItem('olc_voice_lang', selectedLang);
      const label = OLC_LANGUAGES.find((l) => l[0] === selectedLang)?.[1] || selectedLang;
      setOrbState('idle', `Language set to ${label}`);
    };

    syncVoiceSelection(selectedVoiceId);

    function setOrbState(mode, label) {
      orb.className = `olc-voice-orb ${mode}`;
      if (label) stateLabel.textContent = label;
    }

    // `lang` fixes the language; without it the reply's own language decides.
    async function speakReply(text, lang) {
      if (!('speechSynthesis' in window)) return;
      stopSpeaking();
      const run = speechRun;
      const clean = speakable(text) || 'The code is ready in the chat.';
      const replyLang = lang || detectLanguage(clean, selectedLang);
      const profile = OLC_VOICES.find((v) => v.id === selectedVoiceId) || OLC_VOICES[0];
      const voices = await loadVoices();
      if (run !== speechRun) return;

      const voice = pickVoice(voices, replyLang, profile);
      if (voices.length && !voice) {
        const label = OLC_LANGUAGES.find((l) => l[0] === replyLang)?.[1] || replyLang;
        setOrbState('idle', `No ${label} voice on this device. Add one in the system speech settings.`);
        return;
      }
      const spoken = baseOf(replyLang) === 'sr' && voice && baseOf(voice.lang) !== 'sr' ? toLatin(clean) : clean;
      const parts = inParts(spoken);
      const finish = () => {
        if (run === speechRun) setOrbState('idle', 'Tap Speak to talk');
      };
      if (!parts.length) return finish();
      parts.forEach((part, i) => {
        const utter = new SpeechSynthesisUtterance(part);
        utter.lang = voice?.lang || replyLang;
        if (voice) utter.voice = voice;
        utter.rate = profile.rate;
        if (i === 0) utter.onstart = () => { if (run === speechRun) setOrbState('speaking', `${profile.name} is speaking`); };
        if (i === parts.length - 1) utter.onend = finish;
        utter.onerror = finish;
        window.speechSynthesis.speak(utter);
      });
    }

    function stopSpeaking() {
      speechRun += 1;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    }

    function speakSample() {
      const v = OLC_VOICES.find((x) => x.id === selectedVoiceId) || OLC_VOICES[0];
      const sample = SAMPLES[baseOf(selectedLang)];
      speakReply((sample || SAMPLES.en)(v.name), sample ? selectedLang : 'en-US');
    }

    async function handleSpokenQuery(text) {
      if (!text.trim()) return;
      stopSpeaking();
      // Answer in the language that was spoken, not in the one the picker happens to show.
      const spokenLang = detectLanguage(text, selectedLang);
      const spokenLabel = OLC_LANGUAGES.find((l) => l[0] === spokenLang)?.[1] || spokenLang;
      const langLabel = langChosen || spokenLang !== selectedLang ? spokenLabel : null;
      transcriptEl.textContent = `You: "${text}"`;
      setOrbState('thinking', 'Thinking...');
      try {
        const reply = await onSendVoiceText(text, { langCode: spokenLang, langLabel });
        if (!reply) return setOrbState('idle', 'Added to the queue. The answer will be in the chat.');
        transcriptEl.textContent = reply;
        speakReply(reply);
      } catch (err) {
        setOrbState('idle', 'Error: ' + err.message);
      }
    }

    picker.onchange = () => {
      syncVoiceSelection(picker.value);
      speakSample();
    };

    document.querySelectorAll('.voice-chip').forEach((chip) => {
      chip.onclick = () => {
        syncVoiceSelection(chip.dataset.voiceId);
        speakSample();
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
      stopSpeaking();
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
      stopSpeaking();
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
