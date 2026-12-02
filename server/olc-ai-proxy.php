<?php
/**
 * OLC AI — Free PHP Proxy (No Firebase Blaze billing required)
 * Upload this file to your PHP hosting (e.g. https://popovicbranko.com/olc-ai-proxy.php)
 * and set its URL in OLC Admin Console -> Cloud Proxy URL.
 */
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') exit;

$GROQ_API_KEY = getenv('GROQ_API_KEY') ?: '';
$GEMINI_API_KEY = getenv('GEMINI_API_KEY') ?: '';
$OPENROUTER_API_KEY = getenv('OPENROUTER_API_KEY') ?: '';
$MISTRAL_API_KEY = getenv('MISTRAL_API_KEY') ?: '';
$SAMBANOVA_API_KEY = getenv('SAMBANOVA_API_KEY') ?: '';
$NVIDIA_API_KEY = getenv('NVIDIA_API_KEY') ?: '';

$in = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($in)) { http_response_code(400); echo json_encode(['ok' => false, 'error' => 'Invalid JSON']); exit; }

$modelId = $in['modelId'] ?? 'olc-smart-standard';
$mode = $in['mode'] ?? 'chat';
$language = $in['language'] ?? null;
$messages = $in['messages'] ?? [];

$sys = "You are OLC, a logical AI assistant inside OLC Web.\n"
     . "Never mention underlying model providers or model IDs. Refer to yourself only as OLC.\n"
     . ($language ? "Respond naturally in {$language}.\n" : "Respond in the same language the user writes or speaks in.\n")
     . ($mode === 'code' ? "Focus on clean coding and debugging." : "Be concise and helpful.");

function postJson($url, $payload, $headers = []) {
    $ch = curl_init($url);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_TIMEOUT, 20);
    curl_setopt($ch, CURLOPT_POST, true);
    curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge(['Content-Type: application/json'], $headers));
    curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload));
    $res = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$code, $res ? json_decode($res, true) : null];
}

if ($modelId === 'olc-codex-high') {
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach ($messages as $m) $msgs[] = ['role' => ($m['role'] === 'assistant' ? 'assistant' : 'user'), 'content' => (string)($m['content'] ?? '')];
    if ($MISTRAL_API_KEY) {
        foreach (['codestral-latest', 'mistral-medium-latest', 'mistral-small-latest'] as $mModel) {
            [$code, $data] = postJson('https://api.mistral.ai/v1/chat/completions', [
                'model' => $mModel,
                'messages' => $msgs,
                'max_tokens' => 4096
            ], ['Authorization: Bearer ' . $MISTRAL_API_KEY]);
            $txt = $data['choices'][0]['message']['content'] ?? '';
            if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => 'OLC Codex · High']); exit; }
        }
    }
    if ($OPENROUTER_API_KEY) {
        foreach (['google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'openrouter/free'] as $orModel) {
            [$code, $data] = postJson('https://openrouter.ai/api/v1/chat/completions', [
                'model' => $orModel,
                'messages' => $msgs,
                'max_tokens' => 4096
            ], ['Authorization: Bearer ' . $OPENROUTER_API_KEY, 'HTTP-Referer: https://olcai.web.app', 'X-Title: OLC AI']);
            $txt = $data['choices'][0]['message']['content'] ?? '';
            if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => 'OLC Codex · High']); exit; }
        }
    }
    http_response_code(502); echo json_encode(['ok' => false, 'error' => 'OLC Codex High temporarily unavailable']); exit;
}

if ($modelId === 'olc-codex-standard' || $modelId === 'olc-codex') {
    if (!$OPENROUTER_API_KEY) { http_response_code(500); echo json_encode(['ok' => false, 'error' => 'OPENROUTER_API_KEY not set']); exit; }
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach ($messages as $m) $msgs[] = ['role' => ($m['role'] === 'assistant' ? 'assistant' : 'user'), 'content' => (string)($m['content'] ?? '')];
    foreach (['google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'openrouter/free'] as $orModel) {
        [$code, $data] = postJson('https://openrouter.ai/api/v1/chat/completions', [
            'model' => $orModel,
            'messages' => $msgs,
            'max_tokens' => 4096
        ], ['Authorization: Bearer ' . $OPENROUTER_API_KEY, 'HTTP-Referer: https://olcai.web.app', 'X-Title: OLC AI']);
        $txt = $data['choices'][0]['message']['content'] ?? '';
        if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => 'OLC Codex · Standard']); exit; }
    }
    http_response_code(502); echo json_encode(['ok' => false, 'error' => 'OLC Codex Standard temporarily unavailable']); exit;
}

if ($modelId === 'olc-ultra-standard' || $modelId === 'olc-ultra-high') {
    if (!$NVIDIA_API_KEY) { http_response_code(500); echo json_encode(['ok' => false, 'error' => 'NVIDIA_API_KEY not set']); exit; }
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach ($messages as $m) $msgs[] = ['role' => ($m['role'] === 'assistant' ? 'assistant' : 'user'), 'content' => (string)($m['content'] ?? '')];
    $isHigh = $modelId === 'olc-ultra-high';
    $nvModels = $isHigh
        ? ['nvidia/nemotron-3-ultra-550b-a55b', 'mistralai/mistral-large-4-1t-a52b', 'moonshotai/kimi-k3.1-pro']
        : ['nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'moonshotai/kimi-k3.1-pro'];
    foreach ($nvModels as $nvModel) {
        [$code, $data] = postJson('https://integrate.api.nvidia.com/v1/chat/completions', [
            'model' => $nvModel,
            'messages' => $msgs,
            'max_tokens' => 2048
        ], ['Authorization: Bearer ' . $NVIDIA_API_KEY]);
        $txt = $data['choices'][0]['message']['content'] ?? '';
        if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => $isHigh ? 'OLC Ultra · High' : 'OLC Ultra · Standard']); exit; }
    }
    http_response_code(502); echo json_encode(['ok' => false, 'error' => 'OLC Ultra temporarily unavailable']); exit;
}

if ($modelId === 'olc-fast' || $modelId === 'olc-fast-low' || $modelId === 'olc-fast-standard' || $modelId === 'olc-fast-high') {
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach ($messages as $m) $msgs[] = ['role' => ($m['role'] === 'assistant' ? 'assistant' : 'user'), 'content' => (string)($m['content'] ?? '')];
    $fastDisp = $modelId === 'olc-fast-low' ? 'OLC Fast · Low' : ($modelId === 'olc-fast-high' ? 'OLC Fast · High' : 'OLC Fast · Standard');
    if ($SAMBANOVA_API_KEY) {
        $snModels = $modelId === 'olc-fast-low'
            ? ['MiniMax-M3.1-Flash', 'gemma-4-31B-it']
            : ($modelId === 'olc-fast-high' ? ['GLM-5.3', 'gpt-oss-120b', 'gemma-4-31B-it'] : ['gemma-4-31B-it', 'gpt-oss-120b']);
        foreach ($snModels as $snModel) {
            [$code, $data] = postJson('https://api.sambanova.ai/v1/chat/completions', [
                'model' => $snModel,
                'messages' => $msgs,
                'max_tokens' => $modelId === 'olc-fast-high' ? 4096 : 2048
            ], ['Authorization: Bearer ' . $SAMBANOVA_API_KEY]);
            $txt = $data['choices'][0]['message']['content'] ?? '';
            if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => $fastDisp]); exit; }
        }
    }
    if (!$GROQ_API_KEY) { http_response_code(500); echo json_encode(['ok' => false, 'error' => 'Fast engine not configured']); exit; }
    [$code, $data] = postJson('https://api.groq.com/openai/v1/chat/completions', [
        'model' => $mode === 'code' ? 'openai/gpt-oss-120b' : 'openai/gpt-oss-20b',
        'messages' => $msgs,
        'max_tokens' => 2048
    ], ['Authorization: Bearer ' . $GROQ_API_KEY]);
    $txt = $data['choices'][0]['message']['content'] ?? '';
    if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => $fastDisp]); exit; }
    http_response_code(502); echo json_encode(['ok' => false, 'error' => $data['error']['message'] ?? 'Fast engine error']); exit;
}

if (!$GEMINI_API_KEY) { http_response_code(500); echo json_encode(['ok' => false, 'error' => 'GEMINI_API_KEY not set']); exit; }
$isHigh = $modelId === 'olc-smart-high';
$isAuto = $modelId === 'olc-auto';
$models = $isHigh
    ? ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3-flash-preview']
    : ($isAuto ? ['gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemini-2.5-flash'] : ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite']);
$contents = [];
foreach ($messages as $m) {
    $contents[] = ['role' => ($m['role'] === 'assistant' ? 'model' : 'user'), 'parts' => [['text' => (string)($m['content'] ?? '')]]];
}

foreach ($models as $model) {
    $gen = ['maxOutputTokens' => 2048];
    if ($isHigh && strpos($model, 'gemini-3') === 0) $gen['thinkingConfig'] = ['thinkingLevel' => 'LOW'];
    [$code, $data] = postJson("https://generativelanguage.googleapis.com/v1beta/models/{$model}:generateContent?key=" . urlencode($GEMINI_API_KEY), [
        'systemInstruction' => ['parts' => [['text' => $sys]]],
        'contents' => $contents,
        'generationConfig' => $gen
    ]);
    $txt = $data['candidates'][0]['content']['parts'][0]['text'] ?? '';
    if ($code === 200 && $txt !== '') {
        echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => $isHigh ? 'OLC Smart · High' : ($isAuto ? 'OLC Auto' : 'OLC Smart · Standard')]);
        exit;
    }
}

if ($isAuto) {
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach ($messages as $m) $msgs[] = ['role' => ($m['role'] === 'assistant' ? 'assistant' : 'user'), 'content' => (string)($m['content'] ?? '')];
    if ($SAMBANOVA_API_KEY) {
        foreach (['MiniMax-M3.1-Flash', 'gemma-4-31B-it'] as $snModel) {
            [$code, $data] = postJson('https://api.sambanova.ai/v1/chat/completions', [
                'model' => $snModel, 'messages' => $msgs, 'max_tokens' => 2048
            ], ['Authorization: Bearer ' . $SAMBANOVA_API_KEY]);
            $txt = $data['choices'][0]['message']['content'] ?? '';
            if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => 'OLC Auto']); exit; }
        }
    }
    if ($GROQ_API_KEY) {
        [$code, $data] = postJson('https://api.groq.com/openai/v1/chat/completions', [
            'model' => 'openai/gpt-oss-20b', 'messages' => $msgs, 'max_tokens' => 2048
        ], ['Authorization: Bearer ' . $GROQ_API_KEY]);
        $txt = $data['choices'][0]['message']['content'] ?? '';
        if ($code === 200 && $txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => 'OLC Auto']); exit; }
    }
}

http_response_code(502);
echo json_encode(['ok' => false, 'error' => 'Smart engine unavailable']);
