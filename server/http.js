export function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export function requirePost(req, res) {
  if (req.method === 'POST') return true;
  sendJson(res, 405, { error: '只支持 POST 请求' });
  return false;
}

export function getBody(req) {
  // Vercel's Node.js runtime parses JSON request bodies before invoking a function.
  if (req.body && typeof req.body === 'object') return req.body;
  return {};
}

export function apiKey() {
  return process.env.DEEPSEEK_API_KEY;
}

export function sendMissingKey(res) {
  sendJson(res, 503, { error: '尚未配置 DeepSeek API Key' });
}

export async function deepseekChat({ key, messages, maxTokens = 1000, temperature = 0.1 }) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'deepseek-flash', temperature, max_tokens: maxTokens,
      response_format: { type: 'json_object' }, messages,
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || 'DeepSeek 请求失败');
  return JSON.parse(data.choices?.[0]?.message?.content || '{}');
}

export function sendError(res, error, fallback) {
  sendJson(res, 400, { error: error?.message || fallback });
}
