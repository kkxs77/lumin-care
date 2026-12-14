import { apiKey, deepseekChat, getBody, requirePost, sendError, sendJson, sendMissingKey } from '../server/http.js';

export default async function healthAnalysis(req, res) {
  if (!requirePost(req, res)) return;
  const key = apiKey();
  if (!key) return sendMissingKey(res);
  try {
    const records = getBody(req);
    const encoded = JSON.stringify(records);
    if (encoded.length > 28000) return sendJson(res, 413, { error: '档案内容过长' });
    const analysis = await deepseekChat({ key, maxTokens: 1200, messages: [
      { role: 'system', content: '你是健康档案解释助手。只根据用户提供的报告摘要和测量记录回答，不可把未提供的检查值或医学知识编造为事实。输出JSON：{"summary":"通俗总结","riskLevel":"需关注/未见明确风险提示/无法判断/建议尽快咨询医生","riskReason":"说明依据与局限","evidence":["逐条引用用户档案中的事实"],"questions":["建议问医生的问题"]}。不得诊断、预测疾病概率、建议自行停药或调整治疗。没有明确数据支持时必须标为无法判断；如记录中明确写有危急异常，建议尽快联系医生或急救服务。说明不同检测的参考范围可能因机构而异。' },
      { role: 'user', content: `请解释这些档案资料。只引用其中明确存在的事实：${encoded}` },
    ] });
    return sendJson(res, 200, { analysis });
  } catch (error) { return sendError(res, error, '无法完成档案分析'); }
}
