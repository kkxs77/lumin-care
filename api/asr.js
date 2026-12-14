import { apiKey, getBody, requirePost, sendError, sendJson, sendMissingKey } from '../server/http.js';

export default async function asr(req, res) {
  if (!requirePost(req, res)) return;
  const key = apiKey();
  if (!key) return sendMissingKey(res);
  try {
    const { audio } = getBody(req);
    if (typeof audio !== 'string' || !audio) return sendJson(res, 400, { error: '没有收到录音数据' });
    const wav = Buffer.from(audio, 'base64');
    if (wav.length > 3 * 1024 * 1024) return sendJson(res, 413, { error: '录音过大，请缩短后重试' });
    const form = new FormData();
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    const response = await fetch('https://api.deepseek.com/v1/tools/asr', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || 'DeepSeek 语音识别失败');
    return sendJson(res, 200, { text: result.text || '', duration_ms: result.duration_ms || 0 });
  } catch (error) { return sendError(res, error, '语音识别失败'); }
}
