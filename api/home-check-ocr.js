import { apiKey, deepseekChat, getBody, requirePost, sendError, sendJson, sendMissingKey } from '../server/http.js';

const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff']);

export default async function homeCheckOcr(req, res) {
  if (!requirePost(req, res)) return;
  const key = apiKey();
  if (!key) return sendMissingKey(res);
  try {
    const { images = [] } = getBody(req);
    if (!Array.isArray(images) || !images.length || images.length > 5) return sendJson(res, 400, { error: '请选择 1 至 5 张居家检查照片' });
    const recognized = [];
    let totalBytes = 0;
    for (let i = 0; i < images.length; i++) {
      const image = images[i];
      if (!image || !allowedTypes.has(image.mimeType) || typeof image.data !== 'string' || !image.data) throw new Error(`第 ${i + 1} 张照片格式不受支持`);
      const bytes = Buffer.from(image.data, 'base64');
      if (bytes.length > 3 * 1024 * 1024) throw new Error('单张照片过大，请压缩后重试');
      totalBytes += bytes.length;
      if (totalBytes > 3 * 1024 * 1024) throw new Error('照片合计过大，请减少张数或压缩后重试');
      const form = new FormData();
      form.append('purpose', 'text_recognition');
      form.append('file', new Blob([bytes], { type: image.mimeType }), String(image.name || `home-check-${i + 1}.jpg`).replace(/[\\/\r\n]/g, '_'));
      const response = await fetch('https://api.deepseek.com/v1/tools/ocr', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
      const payload = await response.json();
      if (!response.ok || payload.error) throw new Error(payload.error?.message || `第 ${i + 1} 张照片 OCR 失败`);
      recognized.push(`照片 ${i + 1}（${String(image.name || '未命名')}）：\n${(payload.pages || []).map(page => page.text || '').join('\n')}`);
    }
    const rawText = recognized.join('\n\n');
    if (!rawText.trim()) return sendJson(res, 400, { error: '没有从照片中读到文字，请换一张清晰、无遮挡的照片' });
    const parsed = await deepseekChat({ key, temperature: 0.1, maxTokens: 5000, messages: [
      { role: 'system', content: '你是健康测量记录的结构化整理助手。只从用户提供的OCR原文提取居家血压、血糖、体重测量记录，不提供诊断或治疗建议。必须逐行检查所有照片和所有页，把每一组独立测量值拆为一条记录；同一天多次测量必须分别保留，不得合并或遗漏。血压的高压和低压组成一条记录；血糖、体重每个数值各一条记录。数值和日期不能猜测或补造，无法确认则对应字段留空。日期有年份时输出YYYY-MM-DD，无年份但有月日时输出MM/DD；没有明确日期留空。时间/时段尽量原样提取，无则空字符串。忽略年龄、参考区间、药品剂量、医院检验等非居家测量数据。输出JSON：{"records":[{"type":"血压|血糖|体重","date":"YYYY-MM-DD或MM/DD或空","time":"时段或时间或空","sys":数字或空,"dia":数字或空,"glu":数字或空,"weight":数字或空}]}。不要把一行的日期或读数套用到无明确关联的其他行。' },
      { role: 'user', content: `请逐条整理这些 OCR 原文中的全部居家测量记录，不要遗漏不同日期或时段的数据：\n${rawText.slice(0, 80000)}` },
    ] });
    return sendJson(res, 200, { records: Array.isArray(parsed.records) ? parsed.records.slice(0, 50) : [], rawText: rawText.slice(0, 30000) });
  } catch (error) { return sendError(res, error, '居家检查照片识别失败'); }
}
