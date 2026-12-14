import { apiKey, deepseekChat, getBody, requirePost, sendError, sendJson, sendMissingKey } from '../server/http.js';

export default async function plan(req, res) {
  if (!requirePost(req, res)) return;
  const key = apiKey();
  if (!key) return sendMissingKey(res);
  try {
    const { text } = getBody(req);
    if (typeof text !== 'string' || !text.trim()) return sendJson(res, 400, { error: '请输入要安排的事项' });
    if (text.length > 10000) return sendJson(res, 413, { error: '输入内容过长' });
    const plan = await deepseekChat({ key, temperature: 0.2, maxTokens: 1500, messages: [
      { role: 'system', content: '你是老年友好生活安排助手。把用户输入中的每个独立安排都拆开，不能遗漏。仅整理日常事务，不提供医疗建议，不推测未提及信息。输出JSON：{"events":[{"title":"事项","date":"YYYY-MM-DD","time":"HH:mm","durationMinutes":60,"remindMinutes":30,"bring":"携带物品","needsDate":false,"needsTime":false}]}。每项单独列日期时间；日期或时间模糊、未提及则留空并标记needs字段。未提及时长建议60分钟，提醒提前30分钟。' },
      { role: 'user', content: `今天日期：${new Date().toLocaleDateString('sv-SE')}。逐项整理以下全部安排：${text.trim()}` },
    ] });
    if (!Array.isArray(plan.events)) plan.events = plan.title ? [plan] : [];
    return sendJson(res, 200, { plan });
  } catch (error) { return sendError(res, error, '无法整理这条安排'); }
}
