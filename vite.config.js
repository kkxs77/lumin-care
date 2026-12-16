import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''));
  return {
  plugins: [{
    name: 'lumin-deepseek-api',
    configureServer(server) {
      server.middlewares.use('/api/plan', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405; res.setHeader('Content-Type','application/json; charset=utf-8');
          res.end(JSON.stringify({ error: '只支持 POST 请求' })); return;
        }
        const key = process.env.DEEPSEEK_API_KEY;
        if (!key) {
          res.statusCode = 503; res.setHeader('Content-Type','application/json; charset=utf-8');
          res.end(JSON.stringify({ error: '尚未配置 DeepSeek API Key' })); return;
        }
        try {
          let body = '';
          for await (const chunk of req) { body += chunk; if (body.length > 12000) throw new Error('输入内容过长'); }
          const { text } = JSON.parse(body || '{}');
          if (typeof text !== 'string' || !text.trim()) throw new Error('请输入要安排的事项');
          const upstream = await fetch('https://api.deepseek.com/chat/completions', {
            method:'POST', headers:{ Authorization:`Bearer ${key}`, 'Content-Type':'application/json' },
            body:JSON.stringify({
              model:'deepseek-flash', temperature:0.2, max_tokens:500,
              response_format:{type:'json_object'},
              messages:[
                {role:'system',content:'你是老年友好生活安排助手。把用户输入中的每个独立安排都拆开，不能遗漏。仅整理日常事务，不提供医疗建议，不推测未提及信息。输出JSON：{"events":[{"title":"事项","date":"YYYY-MM-DD","time":"HH:mm","durationMinutes":60,"remindMinutes":30,"bring":"携带物品","needsDate":false,"needsTime":false}]}。每项单独列日期时间；日期或时间模糊、未提及则留空并标记needs字段。未提及时长建议60分钟，提醒提前30分钟。'},
                {role:'user',content:`今天日期：${new Date().toLocaleDateString('sv-SE')}。逐项整理以下全部安排：${text.trim()}`}
              ]
            })
          });
          const data = await upstream.json();
          if (!upstream.ok) throw new Error(data.error?.message || 'DeepSeek 请求失败');
          const plan = JSON.parse(data.choices?.[0]?.message?.content || '{}');
          if (!Array.isArray(plan.events)) plan.events = plan.title ? [plan] : [];
          res.setHeader('Content-Type','application/json; charset=utf-8');
          res.end(JSON.stringify({ plan }));
        } catch (error) {
          res.statusCode = 400; res.setHeader('Content-Type','application/json; charset=utf-8');
          res.end(JSON.stringify({ error: error.message || '无法整理这条安排' }));
        }
      });
      server.middlewares.use('/api/asr', async (req,res)=>{
        res.setHeader('Content-Type','application/json; charset=utf-8');
        if(req.method!=='POST'){res.statusCode=405;res.end(JSON.stringify({error:'只支持 POST 请求'}));return;}
        const key=process.env.DEEPSEEK_API_KEY;
        if(!key){res.statusCode=503;res.end(JSON.stringify({error:'尚未配置 DeepSeek API Key'}));return;}
        try{
          let body='';for await(const chunk of req){body+=chunk;if(body.length>12*1024*1024)throw new Error('录音文件过大，请缩短后重试');}
          const {audio}=JSON.parse(body||'{}');
          if(typeof audio!=='string'||!audio)throw new Error('没有收到录音数据');
          const wav=Buffer.from(audio,'base64');
          if(wav.length>8*1024*1024)throw new Error('录音超过 8 MB，请缩短后重试');
          const form=new FormData();form.append('file',new Blob([wav],{type:'audio/wav'}),'speech.wav');
          const upstream=await fetch('https://api.deepseek.com/v1/tools/asr',{method:'POST',headers:{Authorization:`Bearer ${key}`},body:form});
          const result=await upstream.json();if(!upstream.ok)throw new Error(result.error?.message||'DeepSeek 语音识别失败');
          res.end(JSON.stringify({text:result.text||'',duration_ms:result.duration_ms||0}));
        }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message||'语音识别失败'}));}
      });
      server.middlewares.use('/api/home-check-ocr', async (req,res)=>{
        res.setHeader('Content-Type','application/json; charset=utf-8');
        if(req.method!=='POST'){res.statusCode=405;res.end(JSON.stringify({error:'只支持 POST 请求'}));return;}
        const key=process.env.DEEPSEEK_API_KEY;
        if(!key){res.statusCode=503;res.end(JSON.stringify({error:'尚未配置 DeepSeek API Key'}));return;}
        try{
          let body='';for await(const chunk of req){body+=chunk;if(body.length>20*1024*1024)throw new Error('照片总量过大，请减少照片数量或压缩后再试');}
          const {images=[]}=JSON.parse(body||'{}');
          if(!Array.isArray(images)||!images.length||images.length>5)throw new Error('请选择 1 至 5 张居家检查照片');
          const allowed=new Set(['image/jpeg','image/png','image/webp','image/gif','image/bmp','image/tiff']);
          const recognized=[];
          for(let i=0;i<images.length;i++){
            const image=images[i];
            if(!image||!allowed.has(image.mimeType)||typeof image.data!=='string'||!image.data)throw new Error('第 '+(i+1)+' 张照片格式不受支持');
            const form=new FormData();form.append('purpose','text_recognition');
            form.append('file',new Blob([Buffer.from(image.data,'base64')],{type:image.mimeType}),String(image.name||('home-check-'+(i+1)+'.jpg')).replace(/[\\/\r\n]/g,'_'));
            const ocrResponse=await fetch('https://api.deepseek.com/v1/tools/ocr',{method:'POST',headers:{Authorization:`Bearer ${key}`},body:form});
            const ocrPayload=await ocrResponse.json();
            if(!ocrResponse.ok||ocrPayload.error)throw new Error(ocrPayload.error?.message||('第 '+(i+1)+' 张照片 OCR 失败'));
            recognized.push('照片 '+(i+1)+'（'+String(image.name||'未命名')+'）：\n'+(ocrPayload.pages||[]).map(page=>page.text||'').join('\n'));
          }
          const rawText=recognized.join('\n\n');
          if(!rawText.trim())throw new Error('没有从照片中读到文字，请换一张清晰、无遮挡的照片');
          const structured=await fetch('https://api.deepseek.com/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({
            model:'deepseek-flash',temperature:0.1,max_tokens:5000,response_format:{type:'json_object'},
            messages:[
              {role:'system',content:'你是健康测量记录的结构化整理助手。只从用户提供的OCR原文提取居家血压、血糖、体重测量记录，不提供诊断或治疗建议。必须逐行检查所有照片和所有页，把每一组独立测量值拆为一条记录；同一天多次测量必须分别保留，不得合并或遗漏。血压的高压和低压组成一条记录；血糖、体重每个数值各一条记录。数值和日期不能猜测或补造，无法确认则对应字段留空。日期有年份时输出YYYY-MM-DD，无年份但有月日时输出MM/DD；没有明确日期留空。时间/时段尽量原样提取，无则空字符串。忽略年龄、参考区间、药品剂量、医院检验等非居家测量数据。输出JSON：{"records":[{"type":"血压|血糖|体重","date":"YYYY-MM-DD或MM/DD或空","time":"时段或时间或空","sys":数字或空,"dia":数字或空,"glu":数字或空,"weight":数字或空}]}。不要把一行的日期或读数套用到无明确关联的其他行。'},
              {role:'user',content:'请逐条整理这些 OCR 原文中的全部居家测量记录，不要遗漏不同日期或时段的数据：\n'+rawText.slice(0,80000)}
            ]
          })});
          const structuredPayload=await structured.json();
          if(!structured.ok)throw new Error(structuredPayload.error?.message||'无法整理识别出的测量记录');
          const parsed=JSON.parse(structuredPayload.choices?.[0]?.message?.content||'{}');
          res.end(JSON.stringify({records:Array.isArray(parsed.records)?parsed.records.slice(0,50):[],rawText:rawText.slice(0,30000)}));
        }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message||'居家检查照片识别失败'}));}
      });
      server.middlewares.use('/api/medicine-ocr', async (req,res)=>{
        res.setHeader('Content-Type','application/json; charset=utf-8');
        if(req.method!=='POST'){res.statusCode=405;res.end(JSON.stringify({error:'只支持 POST 请求'}));return;}
        const key=process.env.DEEPSEEK_API_KEY;
        if(!key){res.statusCode=503;res.end(JSON.stringify({error:'尚未配置 DeepSeek API Key'}));return;}
        try{
          let body='';for await(const chunk of req){body+=chunk;if(body.length>5*1024*1024)throw new Error('照片数据过大，请压缩后重试');}
          const {image}=JSON.parse(body||'{}');
          const allowed=new Set(['image/jpeg','image/png','image/webp','image/gif','image/bmp','image/tiff']);
          if(!image||!allowed.has(image.mimeType)||typeof image.data!=='string'||!image.data)throw new Error('请选择清晰的药盒或处方照片');
          const bytes=Buffer.from(image.data,'base64');if(bytes.length>3*1024*1024)throw new Error('照片过大，请压缩后重试（不超过 3 MB）');
          const form=new FormData();form.append('purpose','text_recognition');
          form.append('file',new Blob([bytes],{type:image.mimeType}),String(image.name||'medicine.jpg').replace(/[\\/\r\n]/g,'_'));
          const upstream=await fetch('https://api.deepseek.com/v1/tools/ocr',{method:'POST',headers:{Authorization:`Bearer ${key}`},body:form});
          const payload=await upstream.json();if(!upstream.ok||payload.error)throw new Error(payload.error?.message||'药品照片识别失败');
          const rawText=(payload.pages||[]).map(page=>page.text||'').join('\n').trim();if(!rawText)throw new Error('没有读到文字，请换一张清晰、正对药盒的照片');
          const structured=await fetch('https://api.deepseek.com/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({
            model:'deepseek-flash',temperature:0,max_tokens:500,response_format:{type:'json_object'},messages:[
              {role:'system',content:'你是药品包装文字提取助手。只从 OCR 原文逐字提取明确出现的药品通用名或商品名、规格，以及包装上明确印出的文字。不得推断药品身份、适应症、处方、剂量、每次用量、服用时间、频率或疗程；无法确认的字段留空。包装上的通用用法说明不能当成患者个人医嘱。输出 JSON：{"name":"明确识别到的药名或空字符串","strength":"明确规格或空字符串","labelText":"明确的用法文字或空字符串"}。'},
              {role:'user',content:`请从以下药盒或处方 OCR 文字中提取字段，不要补充推测：\n${rawText.slice(0,12000)}`}
            ]
          })});
          const data=await structured.json();if(!structured.ok)throw new Error(data.error?.message||'无法整理识别出的药品文字');
          const parsed=JSON.parse(data.choices?.[0]?.message?.content||'{}');
          res.end(JSON.stringify({medicine:{name:typeof parsed.name==='string'?parsed.name.slice(0,100):'',strength:typeof parsed.strength==='string'?parsed.strength.slice(0,100):'',labelText:typeof parsed.labelText==='string'?parsed.labelText.slice(0,500):''},rawText:rawText.slice(0,12000)}));
        }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message||'药品照片识别失败'}));}
      });
      server.middlewares.use('/api/health-analysis', async (req,res)=>{
        res.setHeader('Content-Type','application/json; charset=utf-8');
        if(req.method!=='POST'){res.statusCode=405;res.end(JSON.stringify({error:'只支持 POST 请求'}));return;}
        const key=process.env.DEEPSEEK_API_KEY;
        if(!key){res.statusCode=503;res.end(JSON.stringify({error:'尚未配置 DeepSeek API Key'}));return;}
        try{
          let body='';for await(const chunk of req){body+=chunk;if(body.length>30000)throw new Error('档案内容过长');}
          const records=JSON.parse(body||'{}');
          const upstream=await fetch('https://api.deepseek.com/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({
            model:'deepseek-flash',temperature:0.1,max_tokens:900,response_format:{type:'json_object'},
            messages:[
              {role:'system',content:'你是健康档案解释助手。只根据用户提供的报告摘要和测量记录回答，不可把未提供的检查值或医学知识编造为事实。输出JSON：{"summary":"通俗总结","riskLevel":"需关注/未见明确风险提示/无法判断/建议尽快咨询医生","riskReason":"说明依据与局限","evidence":["逐条引用用户档案中的事实"],"questions":["建议问医生的问题"]}。不得诊断、预测疾病概率、建议自行停药或调整治疗。没有明确数据支持时必须标为无法判断；如记录中明确写有危急异常，建议尽快联系医生或急救服务。说明不同检测的参考范围可能因机构而异。'},
              {role:'user',content:`请解释这些档案资料。只引用其中明确存在的事实：${JSON.stringify(records)}`}
            ]
          })});
          const data=await upstream.json();if(!upstream.ok)throw new Error(data.error?.message||'DeepSeek 请求失败');
          const analysis=JSON.parse(data.choices?.[0]?.message?.content||'{}');res.end(JSON.stringify({analysis}));
        }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message||'无法完成档案分析'}));}
      });
    }
  }]
  };
});
