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

$NAMES = [
    'olc-auto' => 'OLC Auto',
    'olc-fast' => 'OLC Fast · Standard', 'olc-fast-low' => 'OLC Fast · Low', 'olc-fast-standard' => 'OLC Fast · Standard', 'olc-fast-high' => 'OLC Fast · High',
    'olc-smart-standard' => 'OLC Smart · Standard', 'olc-smart-high' => 'OLC Smart · High',
    'olc-codex' => 'OLC Codex · Standard', 'olc-codex-standard' => 'OLC Codex · Standard', 'olc-codex-high' => 'OLC Codex · High',
    'olc-ultra-standard' => 'OLC Ultra · Standard', 'olc-ultra-high' => 'OLC Ultra · High',
];
$display = $NAMES[$modelId] ?? 'OLC Smart · Standard';

$chat = [['role' => 'system', 'content' => $sys]];
$contents = [];
foreach ($messages as $m) {
    $isBot = ($m['role'] ?? '') === 'assistant';
    $text = (string)($m['content'] ?? '');
    $chat[] = ['role' => $isBot ? 'assistant' : 'user', 'content' => $text];
    $contents[] = ['role' => $isBot ? 'model' : 'user', 'parts' => [['text' => $text]]];
}

// Every provider except Gemini speaks the same chat format.
function chatCall($url, $key, $model, $chat) {
    if (!$key) return '';
    [$code, $data] = postJson($url, ['model' => $model, 'messages' => $chat, 'max_tokens' => 4096], [
        'Authorization: Bearer ' . $key, 'HTTP-Referer: https://olcai.web.app', 'X-Title: OLC AI'
    ]);
    return $code === 200 ? trim((string)($data['choices'][0]['message']['content'] ?? '')) : '';
}
function geminiCall($key, $model, $contents, $sys) {
    if (!$key) return '';
    [$code, $data] = postJson("https://generativelanguage.googleapis.com/v1beta/models/{$model}:generateContent?key=" . urlencode($key), [
        'systemInstruction' => ['parts' => [['text' => $sys]]],
        'contents' => $contents,
        'generationConfig' => ['maxOutputTokens' => 4096]
    ]);
    if ($code !== 200) return '';
    return trim(implode('', array_column($data['candidates'][0]['content']['parts'] ?? [], 'text')));
}

$GROQ = 'https://api.groq.com/openai/v1/chat/completions';
$engines = [
    'groq-small' => fn() => chatCall($GROQ, $GROQ_API_KEY, 'openai/gpt-oss-20b', $chat),
    'groq-large' => fn() => chatCall($GROQ, $GROQ_API_KEY, 'openai/gpt-oss-120b', $chat),
    'gemini-lite' => fn() => geminiCall($GEMINI_API_KEY, 'gemini-3.5-flash-lite', $contents, $sys),
    'gemini-high' => fn() => geminiCall($GEMINI_API_KEY, 'gemini-3.8-flash', $contents, $sys),
    'openrouter' => fn() => chatCall('https://openrouter.ai/api/v1/chat/completions', $OPENROUTER_API_KEY, 'openrouter/free', $chat),
    'mistral' => fn() => chatCall('https://api.mistral.ai/v1/chat/completions', $MISTRAL_API_KEY, 'codestral-latest', $chat),
    'nvidia' => fn() => chatCall('https://integrate.api.nvidia.com/v1/chat/completions', $NVIDIA_API_KEY, 'nvidia/nemotron-3.5-lightning-30b-a3b', $chat),
];

if ($modelId === 'olc-codex-high') $first = ['mistral', 'groq-large'];
elseif (strpos($modelId, 'olc-codex') === 0) $first = ['openrouter', 'groq-large'];
elseif (strpos($modelId, 'olc-ultra') === 0) $first = ['nvidia', 'gemini-high'];
elseif ($modelId === 'olc-fast-high' || (strpos($modelId, 'olc-fast') === 0 && $mode === 'code')) $first = ['groq-large'];
elseif (strpos($modelId, 'olc-fast') === 0) $first = ['groq-small'];
elseif ($modelId === 'olc-smart-high') $first = ['gemini-high', 'gemini-lite'];
else $first = ['gemini-lite'];

// The chosen engine first, then anything else that has a key.
foreach (array_unique(array_merge($first, ['gemini-lite', 'groq-large', 'groq-small', 'openrouter'])) as $name) {
    $txt = $engines[$name]();
    if ($txt !== '') { echo json_encode(['ok' => true, 'text' => $txt, 'modelDisplay' => $display]); exit; }
}

http_response_code(502);
echo json_encode(['ok' => false, 'error' => 'OLC is temporarily unavailable. Check the API keys on the server.']);
