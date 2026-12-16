const MAX_REQUEST_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff']);
const http = require('node:http');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function response(statusCode, payload, origin = '*') {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    },
    body: JSON.stringify(payload),
  };
}

function parseBody(event) {
  let raw = event.body || '';
  if (event.isBase64Encoded && raw) raw = Buffer.from(raw, 'base64').toString('utf8');
  if (Buffer.byteLength(raw, 'utf8') > MAX_REQUEST_BYTES) throw new HttpError(413, '请求内容过大，请减少照片或缩短录音后重试');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new HttpError(400, '请求内容格式不正确');
  }
}

function getDeepSeekKey() {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new HttpError(503, '尚未在 CloudBase 云函数环境变量中配置 DeepSeek API Key');
  return key;
}

async function deepSeekJson(key, messages, { maxTokens = 1200, temperature = 0.1 } = {}) {
  const upstream = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'deepseek-flash',
      temperature,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      messages,
    }),
  });
  const data = await upstream.json();
  if (!upstream.ok) throw new HttpError(502, data.error?.message || 'DeepSeek 请求失败');
  try {
    return JSON.parse(data.choices?.[0]?.message?.content || '{}');
  } catch {
    throw new HttpError(502, 'AI 返回内容无法解析，请稍后重试');
  }
}

async function plan(text, key) {
  if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, '请输入要安排的事项');
  if (text.length > 10000) throw new HttpError(413, '输入内容过长');
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const result = await deepSeekJson(key, [
    { role: 'system', content: '你是老年友好生活安排助手。把用户输入中的每个独立安排都拆开，不能遗漏。仅整理日常事务，不提供医疗建议，不推测未提及信息。输出JSON：{"events":[{"title":"事项","date":"YYYY-MM-DD","time":"HH:mm","durationMinutes":60,"remindMinutes":30,"bring":"携带物品","needsDate":false,"needsTime":false}]}。每项单独列日期时间；日期或时间模糊、未提及则留空并标记needs字段。未提及时长建议60分钟，提醒提前30分钟。' },
    { role: 'user', content: `今天日期：${date}。逐项整理以下全部安排：${text.trim()}` },
  ], { temperature: 0.2, maxTokens: 1500 });
  if (!Array.isArray(result.events)) result.events = result.title ? [result] : [];
  return { plan: result };
}

async function transcribe(audio, key) {
  if (typeof audio !== 'string' || !audio) throw new HttpError(400, '没有收到录音数据');
  const wav = Buffer.from(audio, 'base64');
  if (wav.length > 3 * 1024 * 1024) throw new HttpError(413, '录音过大，请缩短后重试');
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  const upstream = await fetch('https://api.deepseek.com/v1/tools/asr', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  const result = await upstream.json();
  if (!upstream.ok) throw new HttpError(502, result.error?.message || 'DeepSeek 语音识别失败');
  return { text: result.text || '', duration_ms: result.duration_ms || 0 };
}

async function homeCheckOcr(images, key) {
  if (!Array.isArray(images) || !images.length || images.length > 5) throw new HttpError(400, '请选择 1 至 5 张居家检查照片');
  const recognized = [];
  let totalBytes = 0;
  for (let i = 0; i < images.length; i += 1) {
    const image = images[i];
    if (!image || !ALLOWED_IMAGE_TYPES.has(image.mimeType) || typeof image.data !== 'string' || !image.data) {
      throw new HttpError(400, `第 ${i + 1} 张照片格式不受支持`);
    }
    const bytes = Buffer.from(image.data, 'base64');
    if (bytes.length > 3 * 1024 * 1024) throw new HttpError(413, '单张照片过大，请压缩后重试');
    totalBytes += bytes.length;
    if (totalBytes > 3 * 1024 * 1024) throw new HttpError(413, '照片合计过大，请减少张数或压缩后重试');
    const form = new FormData();
    form.append('purpose', 'text_recognition');
    const safeName = String(image.name || `home-check-${i + 1}.jpg`).replace(/[\\/\r\n]/g, '_');
    form.append('file', new Blob([bytes], { type: image.mimeType }), safeName);
    const upstream = await fetch('https://api.deepseek.com/v1/tools/ocr', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    const payload = await upstream.json();
    if (!upstream.ok || payload.error) throw new HttpError(502, payload.error?.message || `第 ${i + 1} 张照片 OCR 失败`);
    recognized.push(`照片 ${i + 1}（${String(image.name || '未命名')}）：\n${(payload.pages || []).map(page => page.text || '').join('\n')}`);
  }
  const rawText = recognized.join('\n\n');
  if (!rawText.trim()) throw new HttpError(400, '没有从照片中读到文字，请换一张清晰、无遮挡的照片');
  const parsed = await deepSeekJson(key, [
    { role: 'system', content: '你是健康测量记录的结构化整理助手。只从用户提供的OCR原文提取居家血压、血糖、体重测量记录，不提供诊断或治疗建议。必须逐行检查所有照片和所有页，把每一组独立测量值拆为一条记录；同一天多次测量必须分别保留，不得合并或遗漏。血压的高压和低压组成一条记录；血糖、体重每个数值各一条记录。数值和日期不能猜测或补造，无法确认则对应字段留空。日期有年份时输出YYYY-MM-DD，无年份但有月日时输出MM/DD；没有明确日期留空。时间/时段尽量原样提取，无则空字符串。忽略年龄、参考区间、药品剂量、医院检验等非居家测量数据。输出JSON：{"records":[{"type":"血压|血糖|体重","date":"YYYY-MM-DD或MM/DD或空","time":"时段或时间或空","sys":数字或空,"dia":数字或空,"glu":数字或空,"weight":数字或空}]}。不要把一行的日期或读数套用到无明确关联的其他行。' },
    { role: 'user', content: `请逐条整理这些 OCR 原文中的全部居家测量记录，不要遗漏不同日期或时段的数据：\n${rawText.slice(0, 80000)}` },
  ], { temperature: 0.1, maxTokens: 5000 });
  return { records: Array.isArray(parsed.records) ? parsed.records.slice(0, 50) : [], rawText: rawText.slice(0, 30000) };
}

async function medicineOcr(image, key) {
  if (!image || !ALLOWED_IMAGE_TYPES.has(image.mimeType) || typeof image.data !== 'string' || !image.data) {
    throw new HttpError(400, '请选择清晰的药盒或处方照片');
  }
  const bytes = Buffer.from(image.data, 'base64');
  if (bytes.length > 3 * 1024 * 1024) throw new HttpError(413, '照片过大，请压缩后重试（不超过 3 MB）');
  const form = new FormData();
  form.append('purpose', 'text_recognition');
  const safeName = String(image.name || 'medicine.jpg').replace(/[\\/\r\n]/g, '_');
  form.append('file', new Blob([bytes], { type: image.mimeType }), safeName);
  const upstream = await fetch('https://api.deepseek.com/v1/tools/ocr', {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
  });
  const payload = await upstream.json();
  if (!upstream.ok || payload.error) throw new HttpError(502, payload.error?.message || '药品照片识别失败');
  const rawText = (payload.pages || []).map(page => page.text || '').join('\n').trim();
  if (!rawText) throw new HttpError(400, '没有读到文字，请换一张清晰、正对药盒的照片');
  const parsed = await deepSeekJson(key, [
    { role: 'system', content: '你是药品包装文字提取助手。只从 OCR 原文逐字提取明确出现的药品通用名或商品名、规格，以及包装上明确印出的文字。不得推断药品身份、适应症、处方、剂量、每次用量、服用时间、频率或疗程；无法确认的字段留空。包装上的通用用法说明不能当成患者个人医嘱。输出 JSON：{"name":"明确识别到的药名或空字符串","strength":"明确规格或空字符串","labelText":"明确的用法文字或空字符串"}。' },
    { role: 'user', content: `请从以下药盒或处方 OCR 文字中提取字段，不要补充推测：\n${rawText.slice(0, 12000)}` },
  ], { maxTokens: 500, temperature: 0 });
  return {
    medicine: {
      name: typeof parsed.name === 'string' ? parsed.name.slice(0, 100) : '',
      strength: typeof parsed.strength === 'string' ? parsed.strength.slice(0, 100) : '',
      labelText: typeof parsed.labelText === 'string' ? parsed.labelText.slice(0, 500) : '',
    },
    rawText: rawText.slice(0, 12000),
  };
}

async function healthAnalysis(records, key) {
  const encoded = JSON.stringify(records);
  if (encoded.length > 28000) throw new HttpError(413, '档案内容过长');
  const analysis = await deepSeekJson(key, [
    { role: 'system', content: '你是健康档案解释助手。只根据用户提供的报告摘要和测量记录回答，不可把未提供的检查值或医学知识编造为事实。输出JSON：{"summary":"通俗总结","riskLevel":"需关注/未见明确风险提示/无法判断/建议尽快咨询医生","riskReason":"说明依据与局限","evidence":["逐条引用用户档案中的事实"],"questions":["建议问医生的问题"]}。不得诊断、预测疾病概率、建议自行停药或调整治疗。没有明确数据支持时必须标为无法判断；如记录中明确写有危急异常，建议尽快联系医生或急救服务。说明不同检测的参考范围可能因机构而异。' },
    { role: 'user', content: `请解释这些档案资料。只引用其中明确存在的事实：${encoded}` },
  ], { maxTokens: 1200 });
  return { analysis };
}

async function handleApi(event = {}) {
  const headers = event.headers || {};
  const requestOrigin = headers.origin || headers.Origin;
  const allowedOrigin = process.env.APP_ORIGIN || '*';
  const origin = allowedOrigin;
  if (event.httpMethod === 'OPTIONS') return response(204, {}, origin);
  if (event.httpMethod !== 'POST') return response(405, { error: '只支持 POST 请求' }, origin);
  if (allowedOrigin !== '*' && requestOrigin && requestOrigin !== allowedOrigin) return response(403, { error: '访问来源不受支持' }, allowedOrigin);

  try {
    const body = parseBody(event);
    const key = getDeepSeekKey();
    let result;
    switch (event.path) {
      case '/api/plan': result = await plan(body.text, key); break;
      case '/api/asr': result = await transcribe(body.audio, key); break;
      case '/api/home-check-ocr': result = await homeCheckOcr(body.images, key); break;
      case '/api/medicine-ocr': result = await medicineOcr(body.image, key); break;
      case '/api/health-analysis': result = await healthAnalysis(body, key); break;
      default: throw new HttpError(404, '找不到这个接口');
    }
    return response(200, result, origin);
  } catch (error) {
    return response(error.status || 400, { error: error.message || '请求失败，请稍后重试' }, origin);
  }
}

const server = http.createServer((req, res) => {
  const chunks = [];
  let receivedBytes = 0;
  req.on('data', (chunk) => {
    receivedBytes += chunk.length;
    if (receivedBytes > MAX_REQUEST_BYTES) {
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '请求内容过大，请减少照片或缩短录音后重试' }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    const result = await handleApi({
      httpMethod: req.method,
      path: new URL(req.url, 'http://localhost').pathname,
      headers: req.headers,
      body: Buffer.concat(chunks).toString('utf8'),
    });
    res.writeHead(result.statusCode, result.headers);
    res.end(result.body);
  });
  req.on('error', (error) => {
    console.error('请求读取失败：', error.message);
    if (!res.writableEnded) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '请求读取失败，请重试' }));
    }
  });
});

server.listen(9000, '0.0.0.0', () => {
  console.log('Lumin Care HTTP function listening on port 9000');
});
