const { onRequest } = require('firebase-functions/v2/https');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

exports.olcChatProxy = onRequest({ cors: true, secrets: ['GROQ_API_KEY', 'GEMINI_API_KEY'] }, async (req, res) => {
  if (req.method === 'OPTIONS') {
    return res.status(204).set(CORS_HEADERS).send('');
  }
  if (req.method !== 'POST') {
    return res.status(405).set(CORS_HEADERS).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { modelId = 'olc-smart-standard', messages = [], mode = 'chat', language = null } = req.body || {};
    const sys = [
      'You are OLC, a logical AI assistant inside OLC Web.',
      'Never mention underlying model providers or model IDs. Refer to yourself only as OLC.',
      language ? `Respond naturally in ${language}.` : 'Respond in the same language the user writes or speaks in.',
      mode === 'code' ? 'Focus on clean coding and debugging.' : 'Be concise and helpful.'
    ].join('\n');

    if (modelId === 'olc-codex-high') {
      const mKey = process.env.MISTRAL_API_KEY;
      if (!mKey) return res.status(500).set(CORS_HEADERS).json({ ok: false, error: 'Server MISTRAL_API_KEY not configured' });
      for (const mModel of ['codestral-latest', 'mistral-medium-latest', 'mistral-small-latest']) {
        const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mKey}` },
          body: JSON.stringify({ model: mModel, messages: [{ role: 'system', content: sys }, ...messages], max_tokens: 4096 })
        });
        const j = await r.json();
        const txt = j?.choices?.[0]?.message?.content;
        if (r.ok && txt) return res.status(200).set(CORS_HEADERS).json({ ok: true, text: txt, modelDisplay: 'OLC Codex · High' });
      }
      return res.status(502).set(CORS_HEADERS).json({ ok: false, error: 'OLC Codex High temporarily unavailable' });
    }

    if (modelId === 'olc-codex-standard' || modelId === 'olc-codex') {
      const orKey = process.env.OPENROUTER_API_KEY;
      if (!orKey) return res.status(500).set(CORS_HEADERS).json({ ok: false, error: 'Server OPENROUTER_API_KEY not configured' });
      for (const orModel of ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'openrouter/free']) {
        const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${orKey}`, 'HTTP-Referer': 'https://olcai.web.app', 'X-Title': 'OLC Web' },
          body: JSON.stringify({ model: orModel, messages: [{ role: 'system', content: sys }, ...messages], max_tokens: 4096 })
        });
        const j = await r.json();
        const txt = j?.choices?.[0]?.message?.content;
        if (r.ok && txt) return res.status(200).set(CORS_HEADERS).json({ ok: true, text: txt, modelDisplay: 'OLC Codex · Standard' });
      }
      return res.status(502).set(CORS_HEADERS).json({ ok: false, error: 'OLC Codex Standard temporarily unavailable' });
    }

    if (modelId === 'olc-fast') {
      const groqKey = process.env.GROQ_API_KEY;
      if (!groqKey) return res.status(500).set(CORS_HEADERS).json({ ok: false, error: 'Server GROQ_API_KEY not configured' });
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: mode === 'code' ? 'openai/gpt-oss-120b' : 'openai/gpt-oss-20b',
          messages: [{ role: 'system', content: sys }, ...messages],
          max_tokens: 2048
        })
      });
      const j = await r.json();
      if (!r.ok) return res.status(r.status).set(CORS_HEADERS).json({ ok: false, error: j?.error?.message || 'Fast engine error' });
      return res.status(200).set(CORS_HEADERS).json({ ok: true, text: j.choices[0].message.content, modelDisplay: 'OLC Fast 1.0.0' });
    }

    const gemKey = process.env.GEMINI_API_KEY;
    if (!gemKey) return res.status(500).set(CORS_HEADERS).json({ ok: false, error: 'Server GEMINI_API_KEY not configured' });
    const isHigh = modelId === 'olc-smart-high';
    const models = isHigh
      ? ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3-flash-preview']
      : ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];

    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content || '') }]
    }));

    for (const model of models) {
      const genConfig = { maxOutputTokens: 2048 };
      if (isHigh && model.startsWith('gemini-3')) genConfig.thinkingConfig = { thinkingLevel: 'LOW' };
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(gemKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: genConfig })
      });
      const j = await r.json();
      const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
      if (r.ok && text) {
        return res.status(200).set(CORS_HEADERS).json({
          ok: true,
          text,
          modelDisplay: isHigh ? 'OLC Smart · High' : 'OLC Smart · Standard'
        });
      }
    }
    return res.status(502).set(CORS_HEADERS).json({ ok: false, error: 'Smart engine temporarily unavailable' });
  } catch (err) {
    return res.status(500).set(CORS_HEADERS).json({ ok: false, error: err.message });
  }
});
