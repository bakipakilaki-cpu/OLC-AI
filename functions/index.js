const { onRequest } = require('firebase-functions/v2/https');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const NAMES = {
  'olc-auto': 'OLC Auto',
  'olc-fast': 'OLC Fast · Standard',
  'olc-fast-low': 'OLC Fast · Low',
  'olc-fast-standard': 'OLC Fast · Standard',
  'olc-fast-high': 'OLC Fast · High',
  'olc-smart-standard': 'OLC Smart · Standard',
  'olc-smart-high': 'OLC Smart · High',
  'olc-codex': 'OLC Codex · Standard',
  'olc-codex-standard': 'OLC Codex · Standard',
  'olc-codex-high': 'OLC Codex · High',
  'olc-ultra-standard': 'OLC Ultra · Standard',
  'olc-ultra-high': 'OLC Ultra · High'
};

async function groq(model, messages, sys) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return '';
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: [{ role: 'system', content: sys }, ...messages], max_tokens: 4096 }),
    signal: AbortSignal.timeout(20000)
  });
  const j = await r.json();
  return (r.ok && j?.choices?.[0]?.message?.content?.trim()) || '';
}

async function gemini(model, messages, sys) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return '';
  const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { maxOutputTokens: 8192 } }),
    signal: AbortSignal.timeout(20000)
  });
  const j = await r.json();
  return (r.ok && j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim()) || '';
}

exports.olcChatProxy = onRequest({ cors: true, secrets: ['GROQ_API_KEY', 'GEMINI_API_KEY'] }, async (req, res) => {
  if (req.method === 'OPTIONS') return res.status(204).set(CORS_HEADERS).send('');
  if (req.method !== 'POST') return res.status(405).set(CORS_HEADERS).json({ ok: false, error: 'Method not allowed' });

  const { modelId = 'olc-smart-standard', mode = 'chat', language = null } = req.body || {};
  const messages = (Array.isArray(req.body?.messages) ? req.body.messages : []).map((m) => ({
    role: m?.role === 'assistant' ? 'assistant' : 'user',
    content: String(m?.content || '')
  }));
  if (!messages.length) return res.status(400).set(CORS_HEADERS).json({ ok: false, error: 'Messages required' });

  const sys = [
    'You are OLC, a logical AI assistant inside OLC Web.',
    'Never mention underlying model providers or model IDs. Refer to yourself only as OLC.',
    language ? `Respond naturally in ${language}.` : 'Respond in the same language the user writes or speaks in.',
    mode === 'code' ? 'Focus on clean coding and debugging.' : 'Be concise and helpful.'
  ].join('\n');

  const big = () => groq('openai/gpt-oss-120b', messages, sys);
  const small = () => groq('openai/gpt-oss-20b', messages, sys);
  const lite = () => gemini('gemini-3.5-flash-lite', messages, sys);
  const high = () => gemini('gemini-3.8-flash', messages, sys);

  // Only the two secrets above exist here, so every tier maps to one of them.
  let order = [lite, small, big];
  if (modelId.startsWith('olc-codex') || modelId === 'olc-fast-high') order = [big, lite, small];
  else if (modelId.startsWith('olc-fast')) order = mode === 'code' ? [big, small, lite] : [small, big, lite];
  else if (modelId.startsWith('olc-ultra') || modelId === 'olc-smart-high') order = [high, lite, big];

  for (const call of order) {
    const text = await call().catch(() => '');
    if (text) {
      return res.status(200).set(CORS_HEADERS).json({ ok: true, text, modelDisplay: NAMES[modelId] || 'OLC Smart · Standard' });
    }
  }
  return res.status(502).set(CORS_HEADERS).json({ ok: false, error: 'OLC is temporarily unavailable. Try again in a minute.' });
});
