import cloudbase from '@cloudbase/js-sdk';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const apiUrl = (path) => `${API_BASE_URL}${path}`;
const CLOUDBASE_KEY = import.meta.env.VITE_CLOUDBASE_PUBLISHABLE_KEY || '';
const authApp = CLOUDBASE_KEY ? cloudbase.init({
  env: 'fine-bobolink-d8gj3i04e0b43ce4c',
  region: 'ap-shanghai',
  accessKey: CLOUDBASE_KEY
}) : null;
const cloudAuth = authApp?.auth;

/* ============================================================
   Lumin·循小伴 · 全站交互逻辑
   纯前端 + localStorage 数据持久化（无需后端即可完整运行）
   模块：路由 / 数据层 / 语音朗读 / 适老化设置 / 六大模块 / 注册引导
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- 数据层：localStorage ---------------- */
  let DB_KEY = 'lumin_health_db_v1';
  let activeUserId = null;
  const defaultDB = {
    profile: null,               // 个人基础信息（注册引导填写）
    settings: { font: 'large', fontPx: 20, inkColor: '#1a1a1a', contrast: false, voice: true, rate: 0.9, familyNotify: true, autoRead: false, clickSound: false, pageZoom: false },
    medicines: [],               // 今日待办药品（初始为空，由用户自己录入）
    medRecords: [],              // 用药历史（初始为空）
    checkRecords: [],            // 居家自测记录（初始为空，不再预置演示数据）
    reports: []                  // 医院检查报告档案（初始为空）
  };

  function loadDB() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (!raw) return JSON.parse(JSON.stringify(defaultDB));
      const db = JSON.parse(raw);
      // 合并新增的默认字段；settings 子对象逐字段合并，避免旧数据缺新开关
      const merged = Object.assign(JSON.parse(JSON.stringify(defaultDB)), db);
      merged.settings = Object.assign({}, defaultDB.settings, db.settings || {});
      return merged;
    } catch (e) {
      return JSON.parse(JSON.stringify(defaultDB));
    }
  }
  let db = loadDB();
  // 一次性迁移：清掉旧版本预置的演示记录（按固定 id 精确匹配，绝不误删用户真实录入的数据）
  (function purgeDemoRecords() {
    const DEMO_IDS = ['m1','m2','m3','mr1','mr2','c1','c2','c3','c4','c5','c6','c7','r1'];
    const isDemo = r => DEMO_IDS.indexOf(r.id) !== -1;
    const before = db.medicines.length + db.medRecords.length + db.checkRecords.length + db.reports.length;
    db.medicines = db.medicines.filter(r => !isDemo(r));
    db.medRecords = db.medRecords.filter(r => !isDemo(r));
    db.checkRecords = db.checkRecords.filter(r => !isDemo(r));
    db.reports = db.reports.filter(r => !isDemo(r));
    const after = db.medicines.length + db.medRecords.length + db.checkRecords.length + db.reports.length;
    if (after !== before) { try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) {} }
  })();
  // 跨天自动重置服药打卡：昨天的"已服用"不应带到今天
  (function resetDailyMedicine() {
    const today = (function () {
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    })();
    if (db.medicineDate !== today) {
      db.medicines.forEach(m => { m.status = 'pending'; });
      db.medicineDate = today;
      try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) {}
    }
  })();
  // 字号只保留三档：普通 18 / 大字 20 / 超大字 24（旧版自定义字号自动归并）
  (function normalizeFontSize() {
    const allowed = [18, 20, 24];
    const px = Number(db.settings.fontPx);
    if (allowed.includes(px)) return;
    const next = !px ? 20 : px <= 18 ? 18 : px <= 20 ? 20 : 24;
    db.settings.fontPx = next;
    db.settings.font = next === 18 ? 'standard' : next === 20 ? 'large' : 'xlarge';
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) {}
  })();
  function saveDB() { localStorage.setItem(DB_KEY, JSON.stringify(db)); }
  function accountStorageKey(key) { return activeUserId ? `${key}_${activeUserId}` : key; }
  function prepareAccountStorage(user) {
    activeUserId = user.id || user.uid;
    if (!activeUserId) throw new Error('登录成功，但没有取得账号编号，请重新登录。');
    DB_KEY = accountStorageKey('lumin_health_db_v1');
    if (!localStorage.getItem(DB_KEY)) {
      const oldData = localStorage.getItem('lumin_health_db_v1');
      if (oldData) {
        localStorage.setItem(DB_KEY, oldData);
        localStorage.removeItem('lumin_health_db_v1');
      }
    }
    const planKey = accountStorageKey('lumin_plans');
    if (!localStorage.getItem(planKey)) {
      const oldPlans = localStorage.getItem('lumin_plans');
      if (oldPlans) {
        localStorage.setItem(planKey, oldPlans);
        localStorage.removeItem('lumin_plans');
      }
    }
    db = loadDB();
    // 首次启用账号时，把原来保存在本机的资料归到第一个登录账号名下。
    const today = new Date().toLocaleDateString('sv-SE');
    if (db.medicineDate !== today) {
      db.medicines.forEach(m => { m.status = 'pending'; });
      db.medicineDate = today;
    }
    const allowed = [18, 20, 24];
    const px = Number(db.settings.fontPx);
    if (!allowed.includes(px)) {
      const next = !px ? 20 : px <= 18 ? 18 : px <= 20 ? 20 : 24;
      db.settings.fontPx = next;
      db.settings.font = next === 18 ? 'standard' : next === 20 ? 'large' : 'xlarge';
    }
    saveDB();
  }
  function showAuthScreen(message = '') {
    const screen = document.getElementById('authScreen');
    if (!screen) return;
    screen.hidden = false;
    document.body.classList.add('auth-locked');
    document.getElementById('authMessage').textContent = message;
  }
  let authMode = 'login';
  let pendingSignupVerification = null;
  let authBusy = false;
  function renderAuthMode() {
    const signup = authMode === 'signup';
    document.getElementById('authTitle').textContent = signup ? '创建账号' : '欢迎回来';
    document.getElementById('authIntro').textContent = signup
      ? '输入邮箱和密码，我们会发送验证码完成邮箱验证。'
      : '使用邮箱和密码登录，查看本设备保存的健康资料。';
    document.getElementById('authPassword').autocomplete = signup ? 'new-password' : 'current-password';
    document.getElementById('authSubmit').textContent = pendingSignupVerification ? '验证并创建账号' : (signup ? '发送验证码' : '登录');
    document.getElementById('authModeSwitch').textContent = signup ? '已有账号？返回登录' : '还没有账号？创建账号';
    document.getElementById('authVerifyWrap').hidden = !pendingSignupVerification;
  }
  async function enterAuthenticatedApp(user) {
    prepareAccountStorage(user);
    document.getElementById('authScreen').hidden = true;
    document.body.classList.remove('auth-locked');
    if (!window.luminAppInitialized) {
      window.luminAppInitialized = true;
      init();
    } else {
      applySettings();
      route();
      renderHome(); renderMedicine(); renderCheckForm(); renderCheckCards();
      renderAnalysis(); renderRecords(); renderSettings(); renderTopbar();
    }
  }
  function initAuthScreen() {
    const screen = document.getElementById('authScreen');
    if (!screen) return;
    renderAuthMode();
    if (!cloudAuth) {
      showAuthScreen('还差最后一步：把 Publishable Key 填入项目根目录的 .env.local，然后重新启动本地页面。');
      document.getElementById('authSubmit').disabled = true;
      document.getElementById('authModeSwitch').disabled = true;
      return;
    }
    document.getElementById('authModeSwitch').onclick = () => {
      if (pendingSignupVerification) return;
      authMode = authMode === 'login' ? 'signup' : 'login';
      document.getElementById('authMessage').textContent = '';
      renderAuthMode();
    };
    document.getElementById('authForm').onsubmit = async event => {
      event.preventDefault();
      if (authBusy) return;
      const email = document.getElementById('authEmail').value.trim();
      const password = document.getElementById('authPassword').value;
      const code = document.getElementById('authCode').value.trim();
      const message = document.getElementById('authMessage');
      const submit = document.getElementById('authSubmit');
      message.textContent = '';
      if (!email || !document.getElementById('authEmail').validity.valid) {
        message.textContent = '请输入有效的邮箱地址。'; return;
      }
      if (password.length < 8) { message.textContent = '密码至少需要 8 位。'; return; }
      authBusy = true; submit.disabled = true;
      try {
        if (pendingSignupVerification) {
          if (!code) throw new Error('请输入邮件中的验证码。');
          const { data, error } = await pendingSignupVerification.verifyOtp({ token: code });
          if (error) throw error;
          pendingSignupVerification = null;
          await enterAuthenticatedApp(data.user);
        } else if (authMode === 'signup') {
          const { data, error } = await cloudAuth.signUp({ email, password });
          if (error) throw error;
          if (!data?.verifyOtp) throw new Error('验证码流程没有启动，请检查 CloudBase 邮箱验证配置。');
          pendingSignupVerification = data;
          renderAuthMode();
          message.textContent = '验证码已发送，请查看邮箱（也检查一下垃圾邮件）。';
          document.getElementById('authCode').focus();
        } else {
          const { data, error } = await cloudAuth.signInWithPassword({ email, password });
          if (error) throw error;
          await enterAuthenticatedApp(data.user);
        }
      } catch (error) {
        message.textContent = error?.message || '操作失败，请稍后再试。';
      } finally {
        authBusy = false; submit.disabled = false;
      }
    };
  }
  async function startWithAuth() {
    initAuthScreen();
    if (!cloudAuth) return;
    try {
      const { data, error } = await cloudAuth.getSession();
      if (error) throw error;
      if (data?.session?.user) await enterAuthenticatedApp(data.session.user);
      else showAuthScreen();
    } catch (error) {
      showAuthScreen(error?.message || '暂时无法连接登录服务，请检查网络或稍后重试。');
    }
  }
  function uid(p) { return p + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); }
  // 删除记录：type 决定从哪个数据集移除，全部刷新受影响的页面
  function deleteRecord(type, id) {
    const map = { medicine: 'medicines', medhistory: 'medRecords', check: 'checkRecords', report: 'reports' };
    const key = map[type];
    if (!key) return;
    const item = db[key].find(r => r.id === id);
    if (!item) return;
    confirmDelete(itemLabel(type, item), () => {
      db[key] = db[key].filter(r => r.id !== id);
      saveDB();
      refreshAllViews();
      toast('已删除：' + itemLabel(type, item));
    });
  }
  function itemLabel(type, item) {
    if (type === 'medicine') return (item.name || '药品') + '（' + (item.time || '时间未定') + '）';
    if (type === 'medhistory') return (item.date || '') + ' · ' + (item.name || '用药记录');
    if (type === 'report') return (item.date || '') + ' · ' + (item.name || '报告');
    return (item.date || '') + ' · ' + (item.type || '自测') + ' ' + (item.label || '');
  }
  // 删除后统一重绘所有引用到数据的视图
  function refreshAllViews() {
    renderHome(); renderMedicine(); renderAnalysis(); renderRecords(); renderSettings(); renderCheckCards();
  }

  /* ---------------- 工具 ---------------- */
  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }

  /* ---------------- Toast ---------------- */
  let toastTimer;
  function toast(msg, type) {
    const kind = type === 'error' || type === 'info' ? type : 'success';
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('success', 'error', 'info');
    t.classList.add(kind, 'show');
    t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), kind === 'error' ? 3200 : 2200);
  }

  /* ---------------- 点击音效（操作反馈：短促"滴"声） ---------------- */
  let audioCtx = null;
  function playClickSound() {
    if (!db.settings.clickSound) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      o.connect(g); g.connect(audioCtx.destination);
      const t = audioCtx.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.start(t); o.stop(t + 0.13);
    } catch (e) { /* 浏览器不支持时静默 */ }
  }

  /* ---------------- 电话校验（11 位数字） ---------------- */
  function phoneError(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return '请输入 11 位号码';
    if (/\D/.test(s)) return '号码只能填数字，请去掉其他字符';
    if (s.length < 11) return '还差 ' + (11 - s.length) + ' 位，请填满 11 位';
    if (s.length > 11) return '超过 11 位了，请删掉多余的 ' + (s.length - 11) + ' 位数字';
    return '';
  }
  function setFieldErr(inputSel, errSel, msg) {
    const input = $(inputSel), err = $(errSel);
    if (!input) return;
    input.classList.toggle('invalid', !!msg);
    if (err) err.textContent = msg || '';
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }
  const PHONE_FIELDS = [
    ['#gPhone', '#gPhoneErr', '手机号'],
    ['#gContactPhone', '#gContactPhoneErr', '紧急联系人电话']
  ];

  /* ---------------- 循证健康贴士（辟谣向，带来源） ---------------- */
  const TIPS = [
    { title:'空腹晨练更健康？不一定', text:'清晨空腹锻炼，容易头晕、心慌。老年人建议先喝杯温水、吃点东西，再出门活动。', source:'中国疾控中心 · 老年人健康提示' },
    { title:'“输液通血管”能防中风？别信', text:'所谓“定期输液通血管”没有科学依据，反而可能加重心脏和肾脏负担。规律服药、控制血压更重要。', source:'国家卫健委 · 健康中国' },
    { title:'保健品能替代降压药？错', text:'保健品不能代替药物。降压药要按医嘱按时吃，自行停药、换药很危险。', source:'中国高血压防治指南' },
    { title:'喝茶能降血糖？别当真', text:'茶水本身不含降糖成分，不能替代治疗。控制饮食、按时监测、遵医嘱用药才可靠。', source:'中国2型糖尿病防治指南' },
    { title:'骨头汤补钙？汤里钙很少', text:'骨头汤里钙含量很低，脂肪却不少。补钙更推荐牛奶、豆制品，再适当晒太阳。', source:'中国居民膳食指南' },
    { title:'血压正常了就能停药？不行', text:'血压降到正常，是药物在起作用。擅自停药容易反弹，是否调整要听医生的。', source:'中国高血压防治指南' },
    { title:'“排毒清宿便”要先知真假', text:'“排毒”“清宿便”多是营销说法，人体肝肾本身就能代谢。别乱吃泻药和排毒产品。', source:'中国科协 · 科普中国' },
    { title:'多吃粗粮就一定好？要适量', text:'粗粮纤维多，吃太多会胀气、影响消化。粗细搭配、循序渐进才合适。', source:'中国居民膳食指南' }
  ];
  const TIP_KEY = 'lumin_tip_index';
  let tipIdx = (function () {
    try { const n = Number(localStorage.getItem(TIP_KEY)); return Number.isInteger(n) && n >= 0 ? n % TIPS.length : 0; }
    catch (e) { return 0; }
  })();
  function renderTip() {
    const t = TIPS[tipIdx];
    if (!t) return;
    const title = $('#tipTitle'), text = $('#tipText'), source = $('#tipSource'), card = $('#tipCard');
    if (title) title.textContent = t.title;
    if (text) text.textContent = t.text;
    if (source) source.textContent = '依据：' + t.source;
    if (card) card.setAttribute('aria-label', t.title + '，' + t.text + '，点击展开更多');
  }
  function nextTip() {
    tipIdx = (tipIdx + 1) % TIPS.length;
    try { localStorage.setItem(TIP_KEY, String(tipIdx)); } catch (e) {}
    renderTip();
    toast('换了一条健康贴士');
  }

  /* ---------------- 自定义弹窗（不用 alert/confirm） ---------------- */
  function openModal(html, onMount) {
    const mask = $('#modalMask');
    const box = $('#modalBox');
    box.innerHTML = html;
    box.scrollTop = 0;
    mask.classList.add('show');
    if (onMount) onMount(box);
  }
  function closeModal() {
    const mask = $('#modalMask');
    mask.classList.remove('show');
    if (mask.dataset.previewUrl) { URL.revokeObjectURL(mask.dataset.previewUrl); delete mask.dataset.previewUrl; }
  }
  // 通用确认删除弹窗（防误删；按钮够大、文字清楚，默认焦点在“取消”）
  function confirmDelete(name, onConfirm, opts) {
    const o = opts || {};
    openModal(`
      <h3>🗑 ${esc(o.title || '确认删除？')}</h3>
      <p class="card-body" style="margin:12px 0">${esc(name)}</p>
      <p class="disclaimer">${esc(o.note || '删除后无法恢复。只是填错了，可以用「修改记录」改正。')}</p>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary red" id="confirmDelBtn">${esc(o.confirmText || '确认删除')}</button>
      </div>`, (box) => {
      const cancel = $('[data-close]', box);
      if (cancel) cancel.focus();
      $('#confirmDelBtn', box).onclick = () => { closeModal(); onConfirm(); };
    });
  }

  /* ---------------- 语音朗读（重点摘要 + 点读） ---------------- */
  let voiceOn = db.settings.voice;
  let speaking = false;          // 是否正在主动朗读
  let speakOwner = null;         // 朗读来源：'page' 或点读按钮元素
  let keepAliveTimer = null;     // Chrome 长文本自动暂停兜底

  function updateReadBtn() {
    const btn = $('#btnRead');
    if (!btn) return;
    btn.textContent = speaking ? '⏹ 停止朗读' : '🔊 朗读小结';
    btn.classList.toggle('reading', speaking);
  }

  // 底层播放：不检查开关，由调用方决定是否要读
  function speakRaw(text, onEnd) {
    if (!('speechSynthesis' in window)) return false;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = db.settings.rate || 0.9;
    u.onend = () => { clearInterval(keepAliveTimer); keepAliveTimer = null; if (onEnd) onEnd(); };
    window.speechSynthesis.speak(u);
    // Chrome 对长文本约 15 秒会自行暂停，定时 pause/resume 兜底
    clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(() => {
      if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
        window.speechSynthesis.resume();
      }
    }, 10000);
    return true;
  }

  // 反馈语音（打卡成功、提醒等）：尊重语音开关
  function speak(text) {
    if (!voiceOn) return;
    if (speaking) stopSpeak();
    speakRaw(text, null);
  }

  // 用户主动朗读：自动开启语音 + 状态反馈（再点一次可停止）
  function speakUser(text, owner, btnEl) {
    if (!('speechSynthesis' in window)) { toast('当前浏览器不支持语音朗读', 'error'); return; }
    if (!text) { toast('这里暂时没有可朗读的内容', 'info'); return; }
    if (!voiceOn) {
      voiceOn = true;
      db.settings.voice = true;
      saveDB(); applySettings(); renderSettings();
      toast('已为您开启语音朗读');
    }
    speaking = true;
    speakOwner = owner || 'page';
    updateReadBtn();
    $$('.speak-btn.playing').forEach(b => b.classList.remove('playing'));
    if (btnEl) btnEl.classList.add('playing');
    speakRaw(text, () => {
      speaking = false; speakOwner = null;
      updateReadBtn();
      if (btnEl) btnEl.classList.remove('playing');
    });
  }

  function stopSpeak() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    clearInterval(keepAliveTimer); keepAliveTimer = null;
    speaking = false; speakOwner = null;
    updateReadBtn();
    $$('.speak-btn.playing').forEach(b => b.classList.remove('playing'));
  }

  // 文本清洗：去 emoji / 装饰符号 / 多余空白
  function cleanSpeak(text) {
    return String(text == null ? '' : text)
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2190}-\u{21FF}]/gu, ' ')
      .replace(/[✅❌✨⭐⚙]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function medicineSpeech(m) {
    return cleanSpeak(m.name) + '，' + (m.time || '时间未定') + '服用 ' +
      (m.dose || '剂量请遵医嘱') + '，' + (m.note ? m.note : '没有特别备注') + '。';
  }

  // 只读重点：标题 + 结论 + 关键摘要，不读按钮 / 跳转 / 表单标签
  // 全站统一：先读结论/关键指标小结，标题·问候·日期等介绍文字不再读
  function collectKeyText(view) {
    if (!view) return '';
    const parts = [];
    // 1) 结论置顶（首页 #home-conclusion、分析页 #analysis-summary）
    const conclusion = view.querySelector('.conclusion');
    const c = conclusion ? cleanSpeak(conclusion.textContent) : '';
    if (c) parts.push(c);

    if (view.id === 'view-home') {
      // 2) 关键指标：待服药 + 自测摘要 + 待办数（不读标题/问候/日期/四卡摘要）
      const med = $('#home-med-summary'), chk = $('#home-check-summary');
      if (med) parts.push('用药：' + cleanSpeak(med.textContent) + '。');
      if (chk) parts.push('自测：' + cleanSpeak(chk.textContent) + '。');
      const pending = db.medicines.filter(m => m.status === 'pending');
      if (pending.length) parts.push('今天还有 ' + pending.length + ' 种药要吃。');
    } else if (view.id === 'view-medicine') {
      const pending = db.medicines.filter(m => m.status === 'pending');
      if (pending.length) {
        parts.push('今天还有 ' + pending.length + ' 种药要吃。');
        pending.forEach(m => parts.push(medicineSpeech(m)));
      } else parts.push('今天的药都已经吃过了。');
    } else if (view.id === 'view-check') {
      // 重点小结：三张提醒卡的内容 + 警示，不读表单按钮
      const cards = $$('#view-check .check-card');
      if (cards.length) {
        cards.forEach(card => {
          const h = card.querySelector('.card-head'), b = card.querySelector('.card-body');
          if (h && b) parts.push(cleanSpeak(h.textContent + '。' + b.textContent));
        });
        parts.push('测量结果仅供参考，身体不适及时就医。');
      }
    } else if (view.id === 'view-analysis') {
      const sum = $('#analysis-summary');
      if (sum) parts.push(cleanSpeak(sum.textContent));
      const warns = $$('#analysis-chart .bar.warn');
      parts.push(warns.length
        ? '有 ' + warns.length + ' 次血压读数偏高，请留意。'
        : '近期血压未见明显异常，请继续保持。');
    } else if (view.id === 'view-records') {
      parts.push('目前共有 ' + (db.checkRecords.length + db.reports.length) + ' 条健康记录。');
    } else if (view.id === 'view-settings') {
      parts.push('这里有四大设置：适老化显示、语音与听觉辅助、安全与家属联动、基础信息与账号数据。');
      parts.push('页面最底部可以清空全部健康数据，请谨慎操作。');
    }
    return parts.filter(Boolean).join(' ');
  }

  function speakPage() {
    if (speaking) { stopSpeak(); toast('已停止朗读', 'info'); return; }
    speakUser(collectKeyText($('.view.active')), 'page', null);
    toast('正在朗读本页重点小结', 'info');
  }

  /* ---------------- 适老化设置 ---------------- */
  function applySettings() {
    // 字号：以正文字号(px)反推全局缩放比，1.05rem × 16px = 16.8px 为基准
    const px = Number(db.settings.fontPx) || 20;
    document.documentElement.style.setProperty('--scale', (px / 16.8).toFixed(3));
    document.documentElement.style.setProperty('--ink', db.settings.inkColor || '#1a1a1a');
    document.documentElement.setAttribute('data-font', db.settings.font || 'large');
    document.body.classList.toggle('high-contrast', !!db.settings.contrast);
    // 页面放大：整页临时放大，方便老人临时看清局部
    document.documentElement.style.zoom = db.settings.pageZoom ? '1.15' : '1';
    voiceOn = db.settings.voice;
  }

  /* ---------- 调整字体（字号 + 文字颜色）面板 ---------- */
  const INK_COLORS = [
    { c: '#1a1a1a', n: '深灰（默认）' },
    { c: '#000000', n: '纯黑' },
    { c: '#12305c', n: '深蓝' },
    { c: '#4a3210', n: '深棕' },
    { c: '#153d2a', n: '深绿' },
    { c: '#5c1f3a', n: '深红' }
  ];
  // 字号固定三档：普通 / 大字 / 超大字（不显示 px 数字）
  function fontTier(px) {
    if (px <= 18) return '普通';
    if (px <= 20) return '大字';
    return '超大字';
  }
  function openFontPanel() {
    const px = Number(db.settings.fontPx) || 20;
    const color = db.settings.inkColor || '#1a1a1a';
    const presets = [18, 20, 24];
    openModal(`
      <h3>🅰 调整字体和文字颜色</h3>
      <p class="card-body">在这里调整文字大小和颜色，全站立即生效，随时可以改回来。</p>
      <div class="fp-block">
        <div class="fp-label">一、字号大小 <span class="val" id="fpSizeVal">${fontTier(px)}</span></div>
        <p class="fp-help">请选择一个档位，三个档位够用，不用慢慢拖。</p>
        <div class="fp-presets fp-presets-lg" id="fpPresets">
          ${presets.map(p => `<button type="button" data-px="${p}" class="${px === p ? 'on' : ''}">${fontTier(p)}</button>`).join('')}
        </div>
      </div>
      <div class="fp-block">
        <div class="fp-label">二、文字颜色</div>
        <div class="fp-colors" id="fpColors">
          ${INK_COLORS.map(o => `<button type="button" data-color="${o.c}" title="${o.n}" aria-label="${o.n}" style="background:${o.c}" class="${color.toLowerCase() === o.c ? 'on' : ''}"></button>`).join('')}
        </div>
        <div class="fp-custom">
          <span>其他颜色：</span>
          <input type="color" id="fpColorCustom" value="${color}" aria-label="自定义文字颜色">
          <span>点色块可自选颜色</span>
        </div>
      </div>
      <div class="fp-preview" id="fpPreview">
        <div class="t">文字预览：今天也要好好照顾自己 ☀</div>
        <div class="s">血压 120/80 mmHg，服药时间 08:00，一切正常。</div>
      </div>
      <div class="modal-foot">
        <button class="btn ghost" id="fpReset">恢复默认</button>
        <button class="btn" data-close>完成</button>
      </div>
    `, box => {
      $$('#fpPresets button', box).forEach(b => b.onclick = () => setFontSize(Number(b.dataset.px), box));
      $$('#fpColors button', box).forEach(b => b.onclick = () => setInkColor(b.dataset.color, box));
      $('#fpColorCustom', box).oninput = e => setInkColor(e.target.value, box);
      $('#fpReset', box).onclick = () => {
        setFontSize(20, box); setInkColor('#1a1a1a', box);
        toast('已恢复默认字体设置');
      };
      applyPreview(box);
    });
  }
  function applyPreview(box) {
    if (!box) return;
    const px = Number(db.settings.fontPx) || 20;
    const color = db.settings.inkColor || '#1a1a1a';
    $('#fpSizeVal', box).textContent = fontTier(px);
    $$('#fpPresets button', box).forEach(b => b.classList.toggle('on', Number(b.dataset.px) === px));
    $$('#fpColors button', box).forEach(b => b.classList.toggle('on', b.dataset.color.toLowerCase() === color.toLowerCase()));
    $('#fpColorCustom', box).value = color;
    const pv = $('#fpPreview', box);
    pv.style.color = color;
    pv.style.setProperty('--muted', color);
  }
  function setFontSize(px, box) {
    const size = px <= 18 ? 18 : px <= 20 ? 20 : 24;
    db.settings.fontPx = size;
    db.settings.font = size === 18 ? 'standard' : size === 20 ? 'large' : 'xlarge';
    saveDB(); applySettings(); renderSettings(); applyPreview(box);
  }
  function setInkColor(color, box) {
    // 防止选到过浅颜色导致白底白字看不见：亮度过高则拒绝并提示
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
    if (m) {
      const r = parseInt(m[1],16), g = parseInt(m[2],16), b = parseInt(m[3],16);
      const lum = 0.299*r + 0.587*g + 0.114*b;
      if (lum > 190) { toast('这个颜色太浅，白底上看不清，请选深一点的颜色', 'error'); return; }
    }
    db.settings.inkColor = color;
    saveDB(); applySettings(); applyPreview(box);
  }

  /* ---------------- 路由 ---------------- */
  const VIEWS = ['home', 'medicine', 'check', 'analysis', 'records', 'settings'];
  function route() {
    let hash = location.hash.replace(/^#\/?/, '') || 'home';
    if (!VIEWS.includes(hash)) hash = 'home';
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + hash));
    $$('.bottom-nav a').forEach(a => a.classList.toggle('on', a.dataset.go === hash));
    // 进入自测页时回到卡片列表并刷新今日数据
    if (hash === 'check' && $('#check-form')) {
      $('#check-form').style.display = 'none';
      $('#check-list').style.display = '';
      renderCheckCards();
    }
    // 切页时停止朗读，避免继续念上一页的内容
    stopSpeak();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // 自动语音播报：进页面后自动读本页重点小结（需语音开关也打开）
    if (db.settings.autoRead && voiceOn) {
      const txt = collectKeyText($('.view.active'));
      if (txt) setTimeout(() => speakUser(txt, 'page', null), 400);
    }
  }
  function go(view) { location.hash = '#/' + view; }

  /* ================= 首页 ================= */
  function renderHome() {
    renderClock(); // 刷新实时日期与问候
    const pending = db.medicines.filter(m => m.status === 'pending');
    const nextMed = pending.slice().sort((a,b) => a.time.localeCompare(b.time))[0];
    // 今日已填报的自测项目（按真实记录统计，不再写死"2项"）
    const todayTypes = db.checkRecords
      .filter(r => parseRecDate(r.date) >= Date.now() - 24 * 60 * 60 * 1000)
      .map(r => r.type);
    const allTypes = ['血压', '血糖', '体重'];
    const remaining = allTypes.filter(t => !todayTypes.includes(t));
    renderCareSuggestion(pending, remaining);
    const lastBp = db.checkRecords.filter(r => r.type === '血压').slice(-1)[0];
    const lastGlu = db.checkRecords.filter(r => r.type === '血糖').slice(-1)[0];
    const lastWt = db.checkRecords.filter(r => r.type === '体重').slice(-1)[0];
    $('#home-med-summary').innerHTML =
      '<div class="home-stat"><span class="stat-num">' + pending.length + '</span>' +
      '<span class="stat-unit">种药待服用</span>' +
      (!db.medicines.length
        ? '<span class="stat-pill">未添加</span>'
        : pending.length === 0 ? '<span class="stat-pill ok">已完成</span>' : '') +
      '</div><div class="stat-detail">' +
      (nextMed
        ? '下次服用 <b>' + esc(nextMed.time) + '</b> · ' + esc(nextMed.name)
        : db.medicines.length
          ? '今天要吃的药都已打卡，做得很好'
          : '还没有添加药品，点下方按钮去添加') +
      '</div>';
    $('#home-check-summary').innerHTML =
      '<div class="home-stat"><span class="stat-num">' + remaining.length + '</span>' +
      '<span class="stat-unit">项自测待完成</span>' +
      (remaining.length === 0 ? '<span class="stat-pill ok">已完成</span>' : '') +
      '</div><div class="stat-detail">' +
      (remaining.length
        ? '待测：' + remaining.join('、') + ' · 已测 ' + todayTypes.length + ' 项'
        : '今天 3 项自测都已填报，做得很好') +
      '</div>';
    const vitalTile = (label, value, unit) =>
      '<div class="vital"><span class="vital-label">' + label + '</span><span class="vital-value">' +
      (value ? esc(value) + (unit ? '<small>' + unit + '</small>' : '') : '—') +
      '</span></div>';
    $('#home-vitals-summary').innerHTML =
      '<div class="vitals-row">' +
      vitalTile('血压', lastBp ? lastBp.sys + '/' + lastBp.dia : '', 'mmHg') +
      vitalTile('血糖', lastGlu ? lastGlu.glu : '', 'mmol/L') +
      vitalTile('体重', lastWt ? lastWt.weight : '', 'kg') +
      '</div><div class="stat-detail">' +
      (lastBp || lastGlu || lastWt
        ? '最近一次自测结果，点下方按钮查看趋势'
        : '完成一次自测后，这里会自动显示') +
      '</div>';
    // 健康结论基于真实数据，不再写死"血糖略偏高"
    let conclusion = '暂无自测数据，建议先完成一次居家自测。';
    if (lastBp && lastGlu) {
      conclusion = '最近血压 ' + lastBp.sys + '/' + lastBp.dia + '，血糖 ' + lastGlu.glu + ' mmol/L，请继续按医嘱监测。';
    } else if (lastBp) {
      conclusion = '最近血压 ' + lastBp.sys + '/' + lastBp.dia + '，整体平稳；建议再测一次血糖。';
    } else if (lastGlu) {
      conclusion = '最近血糖 ' + lastGlu.glu + ' mmol/L；建议再测一次血压。';
    }
    $('#home-conclusion').textContent = conclusion;
    // 首填提示按状态显示：未填才提示"去填写"，已填则显示完成态
    const tipFirst = $('#home-tip-first'), tipDone = $('#home-tip-done');
    if (tipFirst && tipDone) {
      tipFirst.style.display = db.profile ? 'none' : '';
      tipDone.style.display = db.profile ? '' : 'none';
    }
    renderTip();
  }

  function renderCareSuggestion(pending, remaining) {
    const message = $('#careMessage'), reason = $('#careReason'), feedback = $('#careFeedback'), actions = $('#careActions');
    if (!message) return;
    const today = new Date().toISOString().slice(0, 10);
    const skipped = localStorage.getItem('lumin_care_skip') === today;
    const snoozedUntil = Number(localStorage.getItem('lumin_care_snooze') || 0);
    const openTypes = remaining || ['血压', '血糖', '体重'];
    let suggestion = { text: '今天还没有自测记录。要不要选一项居家自测，循小伴会陪您一步步填写？', why: '通用建议 · 目前没有读取到自测记录。', go: 'check' };
    if (pending && pending.length) {
      const next = pending.slice().sort((a,b) => String(a.time || '').localeCompare(String(b.time || '')))[0];
      suggestion = { text: '您有 ' + pending.length + ' 项用药待办' + (next.time ? '，下一项是 ' + next.time : '') + '。需要现在查看用药清单吗？', why: '根据您在本机添加的用药安排生成；请继续遵循药盒和医生医嘱。', go: 'medicine' };
    } else if (openTypes.length) {
      suggestion = { text: '今天还有 ' + openTypes.join('、') + ' 未记录。您可以选一项现在填写，也可以稍后再做。', why: '根据本机今天的自测记录生成；这是记录提示，不代表医疗判断。', go: 'check' };
    } else {
      suggestion = { text: '今天的用药和自测记录都已完成，做得很好！要看看最近的记录趋势吗？', why: '根据本机今天已保存的记录生成。', go: 'analysis' };
    }
    message.textContent = suggestion.text;
    reason.textContent = suggestion.why;
    actions.dataset.go = suggestion.go;
    feedback.hidden = true;
    const snoozed = snoozedUntil > Date.now();
    if (skipped) {
      actions.hidden = true; feedback.hidden = false; feedback.textContent = '好的，今天不再提醒。您随时可以继续使用下方功能。';
    } else if (snoozed) {
      actions.hidden = true; feedback.hidden = false;
      feedback.textContent = '已安排稍后提醒：' + new Date(snoozedUntil).toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit'}) + '。';
    } else actions.hidden = false;
  }

  /* ================= 用药模块 ================= */
  let medTab = 'todo';
  function renderMedicine() {
    $$('#view-medicine .segment button').forEach(b => b.classList.toggle('on', b.dataset.tab === medTab));
    const box = $('#med-todo-box');
    const hist = $('#med-hist-box');
    if (medTab === 'todo') {
      box.style.display = ''; hist.style.display = 'none';
      if (!db.medicines.length) {
        box.innerHTML = '<div class="empty"><span class="ic">💊</span>暂无待办药品，点击上方「拍照添加」录入</div>';
        return;
      }
      box.innerHTML = '<div class="list">' + db.medicines.map(m => `
        <div class="row ${m.status === 'done' ? 'taken' : ''}">
          <div class="main">
            <div class="name">💊 ${esc(m.name)}
              <button class="speak-btn" type="button" data-speak="med" data-id="${m.id}" title="朗读这条药品信息" aria-label="朗读这条药品信息">🔊</button>
            </div>
            <div class="meta">服用时间 <b>${esc(m.time)}</b> ｜ 剂量 <b>${esc(m.dose)}</b> ｜ 备注：${esc(m.note)}</div>
          </div>
          <div class="row-actions">
            ${m.status === 'done'
              ? '<span class="chip done">✓ 已服用</span>'
              : `<button class="btn sm primary" data-act="taken" data-id="${m.id}">✓ 已服用</button>
                 <button class="btn sm" data-act="later" data-id="${m.id}">稍后提醒</button>
                 <button class="btn sm ghost" data-act="miss" data-id="${m.id}">漏服备注</button>`}
            <button class="btn sm red" data-act="del" data-type="medicine" data-id="${m.id}" title="删除这条药品">🗑 删除</button>
          </div>
        </div>`).join('') + '</div>';
    } else {
      box.style.display = 'none'; hist.style.display = '';
      renderMedHistory();
    }
  }
  function renderMedHistory() {
    const box = $('#med-hist-box');
    if (!db.medRecords.length) { box.innerHTML = '<div class="empty"><span class="ic">🕘</span>暂无用药记录</div>'; return; }
    box.innerHTML = '<div class="list">' + db.medRecords.map(r => `
      <div class="row">
        <div class="main"><div class="name">${esc(r.date)} · ${esc(r.name)}
          <button class="speak-btn" type="button" data-speak="medhist" data-id="${r.id}" title="朗读这条用药记录" aria-label="朗读这条用药记录">🔊</button>
        </div>
          <div class="meta">${esc(r.time)} · ${r.status === 'done' ? '已服用' : '漏服'}</div></div>
        <div class="row-actions">
          <span class="chip ${r.status === 'done' ? 'done' : 'miss'}">${r.status === 'done' ? '✓ 已服用' : '漏服'}</span>
          <button class="btn sm red" data-act="del" data-type="medhistory" data-id="${r.id}" title="删除这条用药记录">🗑 删除</button>
        </div>
      </div>`).join('') + '</div>';
  }
  function markTaken(id) {
    const m = db.medicines.find(x => x.id === id); if (!m) return;
    m.status = 'done';
    db.medRecords.unshift({ id: uid('mr'), date: todayStr(), name: m.name, time: m.time, status: 'done' });
    saveDB(); renderMedicine(); renderHome();
    speak(m.name + ' 已记录服用'); toast('已记录：' + m.name + ' 已服用');
  }
  // 稍后提醒：真实倒计时（默认 10 分钟，页面内可见；测试时可用 URL 参数 ?snooze=5 设成 5 秒）
  const SNOOZE_MIN = (function () {
    const v = new URLSearchParams(location.search).get('snooze');
    const n = v ? Number(v) : NaN;
    return !isNaN(n) && n > 0 && n <= 60 ? n : 10;
  })();
  const snoozeTimers = {};
  function markLater(id) {
    const m = db.medicines.find(x => x.id === id); if (!m) return;
    if (snoozeTimers[id]) clearTimeout(snoozeTimers[id]);
    const ms = SNOOZE_MIN * 60 * 1000;
    toast('已设置：' + SNOOZE_MIN + ' 分钟后再次提醒「' + m.name + '」', 'info');
    speak('好的，' + SNOOZE_MIN + '分钟后再提醒您吃' + m.name);
    snoozeTimers[id] = setTimeout(() => {
      delete snoozeTimers[id];
      if (m.status === 'done') return;
      openModal(`
        <div style="text-align:center"><div style="font-size:3rem">⏰</div>
          <h3>该吃药啦（稍后提醒）</h3><p>${esc(m.name)} · ${esc(m.time)} · ${esc(m.dose)}</p></div>
        <div class="modal-foot" style="justify-content:center">
          <button class="btn" data-close>关闭</button>
          <button class="btn primary" id="snoozeDone">✓ 已服用</button>
        </div>`, box => {
        $('#snoozeDone', box).onclick = () => { closeModal(); markTaken(m.id); };
      });
      speak('提醒您服用' + m.name); toast('⏰ 该吃药啦：' + m.name, 'info');
    }, ms);
  }
  function markMiss(id) {
    const m = db.medicines.find(x => x.id === id); if (!m) return;
    openModal(`
      <h3>📝 漏服备注</h3>
      <p>说明${esc(m.name)}这次漏服的原因，方便家属了解。</p>
      <div class="field"><label>漏服原因</label>
        <input type="text" id="missReason" placeholder="例如：外出忘记携带"></div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="missOk">保存备注</button>
      </div>`, (box) => {
      $('#missOk', box).onclick = () => {
        const reason = $('#missReason', box).value.trim() || '未说明';
        m.status = 'done';
        db.medRecords.unshift({ id: uid('mr'), date: todayStr(), name: m.name, time: m.time, status: 'miss', reason });
        saveDB(); closeModal(); renderMedicine(); renderHome();
        toast('已保存漏服备注');
      };
      $('#missReason', box).focus();
    });
  }
  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  }

  /* ---------- 实时日期 + 时段问候（每分钟自动刷新，跨天自动更新） ---------- */
  function renderClock() {
    const now = new Date();
    const week = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][now.getDay()];
    const dateEl = $('#home-date');
    if (dateEl) {
      dateEl.textContent = '今天 ' + (now.getMonth()+1) + '月' + now.getDate() + '日 · ' + week;
      dateEl.title = now.getFullYear() + ' 年 ' + (now.getMonth()+1) + ' 月 ' + now.getDate() + ' 日 · ' + week;
    }
    const greetEl = $('#home-greet');
    if (greetEl) {
      const h = now.getHours();
      const period = h < 6 ? '夜深了' : h < 12 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
      const name = db.profile && db.profile.name ? String(db.profile.name).trim() : '';
      greetEl.textContent = period + '，' + (name || '照顾好自己');
    }
  }

  /* 拍照识别药品：OCR 只提取包装文字，实际服用方式必须照医嘱填写并由用户确认。 */
  function addMedicineByPhoto(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    input.value = '';
    const supported = new Set(['image/jpeg','image/png','image/webp','image/gif','image/bmp','image/tiff']);
    if (!supported.has(file.type)) { toast('请选择 JPG、PNG、WebP、GIF、BMP 或 TIFF 图片', 'error'); return; }
    if (file.size > 3 * 1024 * 1024) { toast('照片请先压缩到 3 MB 以内再上传', 'error'); return; }
    openModal(`<h3>📷 上传药品照片进行识别</h3>
      <p>照片会发送到 DeepSeek OCR 服务提取包装文字，并返回药名和规格供您核对。</p>
      <p class="disclaimer">请只拍药盒或处方相关区域，避免拍入身份证等信息。识别结果可能出错；个人服用剂量和时间请按医生或药师的医嘱填写。</p>
      <div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="medicineOcrConsent">同意并识别</button></div>`, box => {
      $('#medicineOcrConsent', box).onclick = async () => {
        closeModal();
        openModal('<h3>🔍 正在识别药品包装</h3><p>请保持页面打开，正在上传并提取文字…</p><div style="text-align:center;font-size:2.4rem;padding:10px">⏳</div>', null);
        try {
          const imageData = await new Promise((resolve,reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('无法读取照片，请重新选择'));
            reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
            reader.readAsDataURL(file);
          });
          const response = await fetch(apiUrl('/api/medicine-ocr'), {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({image:{name:file.name,mimeType:file.type,data:imageData}})
          });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || '药品照片识别失败');
          showMedicineOcrReview(payload.medicine || {}, payload.rawText || '');
        } catch (error) {
          closeModal();
          openModal(`<h3>照片识别没有完成</h3><p>${esc(error.message || '请检查网络和 DeepSeek 配置后重试。')}</p><p class="form-hint">也可以手动填写药品信息。</p><div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="medicineManualFallback">手动添加</button></div>`, box => {
            $('#medicineManualFallback', box).onclick = () => { closeModal(); addMedicineManual(); };
          });
        }
      };
    });
  }
  function showMedicineOcrReview(medicine, rawText) {
    openModal(`<h3>✅ 包装文字已识别，请核对</h3>
      <p>系统只提取药名和规格。请对照药盒/处方填写个人每次用量和服用时间，再确认加入清单。</p>
      <div class="form-grid">
        <div class="field"><label>药名 <span class="req">必填，需核对</span></label><input type="text" id="oName" value="${esc(medicine.name || '')}" placeholder="对照药盒确认"></div>
        <div class="field"><label>规格（包装标注）</label><input type="text" id="oStrength" value="${esc(medicine.strength || '')}" placeholder="如 0.25 g"></div>
        <div class="field"><label>服用时间 <span class="req">按医嘱填写</span></label><input type="time" id="oTime"></div>
        <div class="field"><label>每次用量 <span class="req">按医嘱填写</span></label><input type="text" id="oDose" placeholder="如 1 片；不确定时先问医生或药师"></div>
      </div>
      <details style="margin-top:12px"><summary>查看照片识别原文</summary><pre style="white-space:pre-wrap;max-height:180px;overflow:auto">${esc(rawText || '未读到文字')}</pre></details>
      <p class="disclaimer" style="margin-top:10px">⚠ OCR 可能认错药名或规格，包装通用说明不等于个人医嘱。请核对后再保存。</p>
      <div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="oOk">核对后添加</button></div>`, box => {
      $('#oOk', box).onclick = () => {
        const name = $('#oName', box).value.trim();
        const time = $('#oTime', box).value;
        const dose = $('#oDose', box).value.trim();
        if (!name) { toast('请核对并填写药名', 'error'); $('#oName', box).focus(); return; }
        if (!time || !dose) { toast('请按处方或医生/药师交代填写服用时间和每次用量', 'error'); (!time ? $('#oTime', box) : $('#oDose', box)).focus(); return; }
        db.medicines.push({
          id: uid('m'), name, time, dose,
          note: $('#oStrength', box).value.trim() ? '包装规格：' + $('#oStrength', box).value.trim() : '已由用户核对包装与医嘱',
          status: 'pending'
        });
        saveDB(); medTab = 'todo'; closeModal(); renderMedicine(); renderHome();
        toast('已添加到今日待办'); speak('药品已添加');
      };
    });
  }

  /* 手动添加药品（拍照识别失败时的兜底，字段留空让老人自己填） */
  function addMedicineManual() {
    openModal(`
      <h3>✏️ 手动添加药品</h3>
      <p>请照着药盒填写，填好后加入今日待办。</p>
      <p class="form-hint">带「必填」的项目一定要填，其他可以不填。</p>
      <div class="form-grid">
        <div class="field"><label>药名 <span class="req">必填</span></label><input type="text" id="mName" placeholder="例如：降压药"></div>
        <div class="field"><label>服用时间 <span class="req">必填</span></label><input type="time" id="mTime" value="08:00"></div>
        <div class="field"><label>剂量 <span class="optional">选填，不填默认 1 片</span></label><input type="text" id="mDose" placeholder="例如：1 片"></div>
        <div class="field"><label>备注 <span class="optional">选填</span></label><input type="text" id="mNote" placeholder="例如：饭后服用"></div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="mOk">确认添加</button>
      </div>`, box => {
      $('#mOk', box).onclick = () => {
        const name = $('#mName', box).value.trim();
        const time = $('#mTime', box).value;
        if (!name) { toast('请填写药名', 'error'); $('#mName', box).focus(); return; }
        if (!time) { toast('请选择服用时间', 'error'); $('#mTime', box).focus(); return; }
        db.medicines.push({
          id: uid('m'), name,
          time,
          dose: $('#mDose', box).value.trim() || '1 片',
          note: $('#mNote', box).value.trim() || '无',
          status: 'pending'
        });
        saveDB(); medTab = 'todo'; closeModal(); renderMedicine(); renderHome();
        toast('已添加到今日待办'); speak('药品已添加');
      };
    });
  }

  /* 定时弹窗提醒（演示：进入用药页时若有待办则提示一次） */
  let remindShown = false;
  function maybeRemind() {
    if (remindShown) return;
    // 只在"服用时间已到（或已过）且仍未服用"时弹提醒，不再一进页面就打断操作
    const now = new Date();
    const curMin = now.getHours() * 60 + now.getMinutes();
    const due = db.medicines.filter(m => {
      if (m.status !== 'pending') return false;
      const p = String(m.time || '').match(/^(\d{1,2}):(\d{2})$/);
      if (!p) return false;
      const medMin = (+p[1]) * 60 + (+p[2]);
      return curMin >= medMin; // 时间已到
    });
    if (!due.length) return;
    remindShown = true;
    const m = due[0];
    setTimeout(() => {
      openModal(`
        <div style="text-align:center">
          <div style="font-size:3rem">⏰</div>
          <h3>该吃药啦！</h3>
          <p>${esc(m.name)} · ${esc(m.time)} · ${esc(m.dose)}</p>
        </div>
        <div class="modal-foot" style="justify-content:center">
          <button class="btn" data-close>关闭</button>
          <button class="btn" id="rLater">稍后提醒</button>
          <button class="btn primary" id="rDone">✓ 已服用</button>
        </div>`, (box) => {
        $('#rDone', box).onclick = () => { closeModal(); markTaken(m.id); };
        $('#rLater', box).onclick = () => { closeModal(); markLater(m.id); };
      });
      speak('该吃药啦，' + m.name + '，' + m.dose);
    }, 600);
  }

  /* ================= 居家检查模块 ================= */
  let checkType = '血压';
  // 今日各项目的记录（按当天日期过滤）
  function todayRecords(type) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return db.checkRecords.filter(r => r.type === type && parseRecDate(r.date) >= start.getTime());
  }
  // 渲染三张卡片上的「今日数据」
  function renderCheckCards() {
    ['血压', '血糖', '体重'].forEach(type => {
      const el = $('#check-today-' + type);
      if (!el) return;
      const recs = todayRecords(type);
      if (!recs.length) {
        el.className = 'check-today no-data';
        el.textContent = '今日还没测';
      } else {
        el.className = 'check-today has-data';
        el.textContent = '今日已测：' + recs.map(r => r.label).join('、');
      }
    });
  }
  // 进入填写页：点哪张卡就填哪项
  function openCheckForm(type) {
    checkType = type;
    const titles = { '血压': '填写血压结果', '血糖': '填写血糖结果', '体重': '填写体重结果' };
    $('#check-form-title').textContent = titles[type] || '填写结果';
    $('#check-feel').value = '正常';
    renderCheckForm();
    $('#check-list').style.display = 'none';
    $('#check-form').style.display = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  // 返回卡片列表
  function closeCheckForm() {
    $('#check-form').style.display = 'none';
    $('#check-list').style.display = '';
    renderCheckCards();
  }
  function renderCheckForm() {
    const wrap = $('#check-values');
    // 关键：不再预填默认值！预填会让老人误以为是真实读数，直接提交则写入假数据
    // 用词只用大白话：高压（上压）/ 低压（下压），不写收缩压等专业术语
    if (checkType === '血压') {
      wrap.innerHTML = `
        <div class="field"><label>高压（上压） <span class="req">必填</span></label><input type="number" id="vSys" placeholder="如 120" inputmode="numeric" aria-required="true"></div>
        <div class="field"><label>低压（下压） <span class="req">必填</span></label><input type="number" id="vDia" placeholder="如 80" inputmode="numeric" aria-required="true"></div>`;
    } else if (checkType === '血糖') {
      wrap.innerHTML = `<div class="field"><label>血糖值 <span class="req">必填</span></label><input type="number" id="vGlu" placeholder="如 6.1" inputmode="decimal" aria-required="true"></div>`;
    } else {
      wrap.innerHTML = `<div class="field"><label>体重 <span class="req">必填</span></label><input type="number" id="vWeight" placeholder="如 62" inputmode="decimal" aria-required="true"></div>`;
    }
  }
  function submitCheck() {
    let rec = { id: uid('c'), date: todayLabel(), type: checkType, feel: $('#check-feel').value };
    if (checkType === '血压') {
      rec.sys = Number($('#vSys').value) || 0; rec.dia = Number($('#vDia').value) || 0;
      if (!rec.sys || !rec.dia || rec.sys < 50 || rec.sys > 260 || rec.dia < 30 || rec.dia > 160 || rec.dia >= rec.sys) {
        toast('请先填写本次实测的高压和低压（高压应大于低压）', 'error'); speak('请填写本次实测的血压数值'); return;
      }
      rec.label = rec.sys + '/' + rec.dia;
    } else if (checkType === '血糖') {
      rec.glu = Number($('#vGlu').value) || 0;
      if (!rec.glu || rec.glu < 1 || rec.glu > 40) { toast('请先填写本次实测的血糖值', 'error'); speak('请填写本次实测的血糖值'); return; }
      rec.label = rec.glu + ' mmol/L';
    } else {
      rec.weight = Number($('#vWeight').value) || 0;
      if (!rec.weight || rec.weight < 10 || rec.weight > 300) { toast('请先填写本次实测的体重', 'error'); speak('请填写本次实测的体重'); return; }
      rec.label = rec.weight + ' kg';
    }
    db.checkRecords.push(rec); saveDB(); renderAnalysis(); renderRecords(); renderHome();
    closeCheckForm(); // 回到卡片列表，卡片上立即显示今日数据
    openModal(`
      <div style="text-align:center">
        <div style="font-size:3rem">✨</div><h3>填报成功！</h3>
        <p>${esc(rec.type)}：${esc(rec.label)} 已自动保存</p>
      </div>
      <div class="note">📁 已存入「检查结果历史记录」<br>📊 已同步至「身体指标数据分析」</div>
      <div class="modal-foot" style="justify-content:center"><button class="btn primary" data-close>好的</button></div>`, null);
    speak('填报成功，数据已保存并同步到分析');
  }
  /* 居家检查照片导入：图片先经 DeepSeek OCR，再提取多组读数供用户核对 */
  function importHomeCheckPhoto(input) {
    const files = Array.from(input.files || []);
    input.value = '';
    if (!files.length) return;
    const supported = new Set(['image/jpeg','image/png','image/webp','image/gif','image/bmp','image/tiff']);
    if (files.length > 5) { toast('一次最多选择 5 张照片', 'error'); return; }
    if (files.some(f => !supported.has(f.type))) { toast('请使用 JPG、PNG、WebP、GIF、BMP 或 TIFF 格式照片', 'error'); return; }
    if (files.some(f => f.size > 5 * 1024 * 1024) || files.reduce((sum,f) => sum + f.size,0) > 12 * 1024 * 1024) {
      toast('照片过大，请压缩后再试（单张不超过 5 MB，总计不超过 12 MB）', 'error'); return;
    }
    openModal(`
      <h3>📷 导入居家检查照片</h3>
      <p>已选择 ${files.length} 张照片。图片和识别出的文字将发送给 DeepSeek 进行文字识别与整理。</p>
      <p class="disclaimer">照片可能包含健康隐私。请勿上传带有身份证号等无关敏感信息的照片。识别会消耗 API 额度；继续前请确认同意。</p>
      <p class="form-hint">系统会尽量拆出照片里的每一组血压、血糖或体重记录，完成后仍需您核对再保存。</p>
      <div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="hcConsent">同意并开始识别</button></div>`, box => {
      $('#hcConsent', box).onclick = async () => {
        closeModal();
        openModal('<h3>正在识别居家检查数据…</h3><p>正在读取 ' + files.length + ' 张照片并整理其中的多组测量记录，请稍候。</p><div class="note">请保持页面打开。识别结果仍需您核对，不会自动作为诊断。</div>', null);
        try {
          const images = await Promise.all(files.map(file => new Promise((resolve,reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('无法读取照片：' + file.name));
            reader.onload = () => resolve({ name:file.name, mimeType:file.type, data:String(reader.result).split(',')[1] || '' });
            reader.readAsDataURL(file);
          })));
          const response = await fetch(apiUrl('/api/home-check-ocr'), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({images}) });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || '图片识别失败');
          closeModal(); showHomeCheckReview(payload.records || [], payload.rawText || '');
        } catch (error) {
          closeModal();
          openModal('<h3>识别没有完成</h3><p>' + esc(error.message || '请检查网络和 DeepSeek API 配置后重试。') + '</p><p class="form-hint">图片不会被保存到本机健康档案；您也可以返回自测页面手动填写。</p><div class="modal-foot"><button class="btn primary" data-close>知道了</button></div>', null);
        }
      };
    });
  }
  function showHomeCheckReview(parsedRecords, rawText) {
    let rows = (Array.isArray(parsedRecords) ? parsedRecords : []).slice(0,50).map(r => ({
      type:['血压','血糖','体重'].includes(r.type) ? r.type : '血压',
      date:typeof r.date === 'string' ? r.date : '', time:typeof r.time === 'string' ? r.time : '',
      sys:r.sys ?? '', dia:r.dia ?? '', glu:r.glu ?? '', weight:r.weight ?? '', feel:typeof r.feel === 'string' ? r.feel : ''
    }));
    const renderRows = box => {
      $('#hcRows', box).innerHTML = rows.length ? rows.map((r,i) => `
        <article class="panel home-ocr-row" data-i="${i}">
          <div class="home-ocr-row-head"><strong>第 ${i+1} 组</strong><button class="btn sm" type="button" data-remove="${i}">移除</button></div>
          <div class="form-grid">
            <div class="field"><label>项目</label><select data-f="type"><option value="血压"${r.type==='血压'?' selected':''}>血压</option><option value="血糖"${r.type==='血糖'?' selected':''}>血糖</option><option value="体重"${r.type==='体重'?' selected':''}>体重</option></select></div>
            <div class="field"><label>日期（请核对）</label><input data-f="date" type="text" value="${esc(r.date)}" placeholder="如 2026-12-10 或 12/10"></div>
            <div class="field"><label>时段 / 时间 <span class="optional">选填</span></label><input data-f="time" type="text" value="${esc(r.time)}" placeholder="如 早晨、08:30"></div>
            ${r.type==='血压' ? `<div class="field"><label>高压（mmHg）</label><input data-f="sys" type="number" min="50" max="260" value="${esc(r.sys)}" placeholder="如 120"></div><div class="field"><label>低压（mmHg）</label><input data-f="dia" type="number" min="30" max="160" value="${esc(r.dia)}" placeholder="如 80"></div>` : ''}
            ${r.type==='血糖' ? `<div class="field"><label>血糖（mmol/L）</label><input data-f="glu" type="number" min="1" max="40" step="0.1" value="${esc(r.glu)}" placeholder="如 6.1"></div>` : ''}
            ${r.type==='体重' ? `<div class="field"><label>体重（kg）</label><input data-f="weight" type="number" min="10" max="300" step="0.1" value="${esc(r.weight)}" placeholder="如 62"></div>` : ''}
          </div>
        </article>`).join('') : '<div class="empty">没有识别出测量记录。您可以手动添加一组并核对填写。</div>';
      $('#hcRowCount', box).textContent = '当前 ' + rows.length + ' 组记录';
    };
    openModal(`
      <h3>✅ 识别完成，请核对 ${rows.length} 组数据</h3>
      <p>同一张照片中的多行读数会拆成多组。请逐项核实项目、日期和数值；识别错误或缺失的内容可以直接修改。</p>
      <div class="note" id="hcRowCount"></div>
      <div id="hcRows" class="home-ocr-rows"></div>
      <button class="btn" type="button" id="hcAddRow">＋ 手动添加一组</button>
      <details class="home-ocr-text"><summary>查看识别出的原文</summary><pre>${esc(rawText.slice(0,12000))}</pre></details>
      <p class="disclaimer">保存前请核对每一组数据。识别结果仅作为档案记录，不是医疗判断。</p>
      <div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="hcSaveAll">核对无误，保存全部</button></div>`, box => {
      renderRows(box);
      $('#hcRows', box).addEventListener('input', e => {
        const field=e.target.dataset.f, index=Number(e.target.closest('.home-ocr-row')?.dataset.i);
        if (field && rows[index]) rows[index][field]=e.target.value;
      });
      $('#hcRows', box).addEventListener('change', e => {
        const field=e.target.dataset.f, index=Number(e.target.closest('.home-ocr-row')?.dataset.i);
        if (!field || !rows[index]) return;
        rows[index][field]=e.target.value;
        if(field==='type') { rows[index].sys=''; rows[index].dia=''; rows[index].glu=''; rows[index].weight=''; renderRows(box); }
      });
      $('#hcRows', box).addEventListener('click', e => {
        const b=e.target.closest('[data-remove]'); if(!b) return;
        rows.splice(Number(b.dataset.remove),1); renderRows(box);
      });
      $('#hcAddRow', box).onclick=()=>{ rows.push({type:'血压',date:'',time:'',sys:'',dia:'',glu:'',weight:'',feel:''}); renderRows(box); };
      $('#hcSaveAll', box).onclick=()=>{
        if(!rows.length){ toast('请先添加至少一组记录','error'); return; }
        const records=[];
        for(let i=0;i<rows.length;i++){
          const r=rows[i], date=String(r.date||'').trim();
          if(!date || !/^((\d{4}[-/]\d{1,2}[-/]\d{1,2})|(\d{1,2}[-/]\d{1,2}))$/.test(date)){ toast('第 '+(i+1)+' 组请填写有效日期（如 2026-12-10 或 12/10）','error'); return; }
          const rec={id:uid('c'),date,type:r.type,time:String(r.time||'').trim(),feel:'',source:'居家照片 OCR'};
          if(r.type==='血压'){
            rec.sys=Number(r.sys)||0; rec.dia=Number(r.dia)||0;
            if(!rec.sys||!rec.dia||rec.sys<50||rec.sys>260||rec.dia<30||rec.dia>160||rec.dia>=rec.sys){toast('第 '+(i+1)+' 组请核对高压、低压','error');return;}
            rec.label=rec.sys+'/'+rec.dia+(rec.time?' · '+rec.time:'');
          }else if(r.type==='血糖'){
            rec.glu=Number(r.glu)||0;if(!rec.glu||rec.glu<1||rec.glu>40){toast('第 '+(i+1)+' 组请核对血糖值','error');return;}
            rec.label=rec.glu+' mmol/L'+(rec.time?' · '+rec.time:'');
          }else{
            rec.weight=Number(r.weight)||0;if(!rec.weight||rec.weight<10||rec.weight>300){toast('第 '+(i+1)+' 组请核对体重','error');return;}
            rec.label=rec.weight+' kg'+(rec.time?' · '+rec.time:'');
          }
          records.push(rec);
        }
        db.checkRecords.push(...records); saveDB(); closeModal(); renderCheckCards(); renderAnalysis(); renderRecords(); renderHome();
        toast('已保存 '+records.length+' 组居家检查记录'); speak('已保存'+records.length+'组居家检查记录');
      };
    });
  }
  function todayLabel() {
    const d = new Date();
    return String(d.getMonth()+1).padStart(2,'0') + '/' + String(d.getDate()).padStart(2,'0');
  }

  /* ================= 数据分析模块 ================= */
  let chartRange = '7';
  function renderAnalysis() {
    // 大字总结
    const bp = db.checkRecords.filter(r => r.type === '血压' && r.sys);
    const glu = db.checkRecords.filter(r => r.type === '血糖' && r.glu);
    if (bp.length) {
      const avg = Math.round(bp.reduce((s,r) => s + r.sys, 0) / bp.length);
      const bpPart = '最近 ' + bp.length + ' 次血压平均 ' + avg;
      const gluPart = glu.length
        ? '；最近血糖 ' + glu[glu.length - 1].glu + ' mmol/L'
        : '；暂无血糖记录，建议到「居家检查」测一次';
      $('#analysis-summary').textContent = bpPart + gluPart + '。';
    } else if (glu.length) {
      $('#analysis-summary').textContent = '最近血糖 ' + glu[glu.length - 1].glu + ' mmol/L；暂无血压记录，建议到「居家检查」测一次。';
    } else {
      $('#analysis-summary').textContent = '暂无自测数据，请先到「居家检查」填报，系统会为您自动分析。';
    }
    // 图表
    $$('#analysis-range button').forEach(b => b.classList.toggle('on', b.dataset.range === chartRange));
    // 按真实日期过滤：近7天 / 近1月（原来只是取最后7/30条，导致切换无区别）
    const days = chartRange === '7' ? 7 : 30;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const data = db.checkRecords
      .filter(r => r.type === '血压' && r.sys)
      .filter(r => parseRecDate(r.date) >= cutoff);
    const chart = $('#analysis-chart');
    if (!data.length) { chart.innerHTML = '<div class="empty">暂无血压数据，请先到「居家检查」填报</div>'; return; }
    const max = Math.max(...data.map(d => d.sys), 140);
    const min = Math.min(...data.map(d => d.sys), 70);
    const span = max - min || 1;
    chart.innerHTML = data.map(d => {
      const h = 20 + ((d.sys - min) / span) * 75;
      const warn = d.sys >= 130 ? ' warn' : '';
      return `<div class="bar${warn}" style="height:${h}%" data-v="${d.sys}"></div>`;
    }).join('');
    $('#chart-labels').innerHTML = data.map(d => `<div class="bar-label">${esc(d.date)}</div>`).join('');
    // 预警
    const high = bp.filter(r => r.sys >= 130).slice(-1)[0];
    $('#analysis-warn').innerHTML = high
      ? `⚠ 异常预警：${esc(high.date)} 血压 ${high.sys} 偏高，建议复测并关注。`
      : '✓ 近期血压未见明显异常，请继续保持。';
  }
  /* 报告上传模拟 OCR */
  function uploadReport(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    input.value = '';
    toast('报告已上传，正在进行 OCR 识别…', 'info');
    setTimeout(() => {
      openModal(`
        <h3>✅ 报告识别完成</h3>
        <p>系统已生成通俗总结，请核对后归档。</p>
        <p class="form-hint">报告名称和检查日期已自动填好，核对无误即可归档。</p>
        <div class="form-grid">
          <div class="field"><label>报告名称 <span class="req">必填</span></label><input type="text" id="rpName" value="血常规检查报告"></div>
          <div class="field"><label>检查日期 <span class="req">必填</span></label><input type="date" id="rpDate" value="${todayStr()}"></div>
        </div>
        <div class="field" style="margin-top:12px"><label>通俗总结</label>
          <input type="text" id="rpSummary" value="各项指标基本正常，血红蛋白略低，建议补充铁质"></div>
        <p class="disclaimer" style="margin-top:10px">⚠ 仅供参考，不能替代医生诊断</p>
        <div class="modal-foot">
          <button class="btn" id="rpFail">识别失败，找家属</button>
          <button class="btn" data-close>取消</button>
          <button class="btn primary" id="rpOk">确认归档</button>
        </div>`, (box) => {
        $('#rpOk', box).onclick = () => {
          db.reports.unshift({
            id: uid('r'),
            name: $('#rpName', box).value.trim() || '检查报告',
            date: $('#rpDate', box).value.trim() || todayStr(),
            summary: $('#rpSummary', box).value.trim(), source: '报告上传'
          });
          saveDB(); closeModal(); renderRecords(); renderHome();
          toast('报告已归档至历史记录'); speak('报告识别完成并已归档');
        };
        $('#rpFail', box).onclick = () => { closeModal(); toast('已通知家属协助识别', 'info'); };
      });
    }, 1500);
  }

  /* ================= 历史记录模块 ================= */
  let recFilter = { range: '全部', type: '全部项目' };
  // 统一把 "11/16" / "2026-11-16" / "2026/11/16" 解析成时间戳
  function parseRecDate(s) {
    if (!s) return 0;
    const m = String(s).match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    let y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      const p = String(s).match(/(\d{1,2})[-/](\d{1,2})/);
      if (!p) return 0;
      y = new Date().getFullYear(); mo = +p[1]; d = +p[2];
    }
    return new Date(y, mo - 1, d).getTime();
  }
  function renderRecords() {
    $$('#rec-range button').forEach(b => b.classList.toggle('on', b.dataset.range === recFilter.range));
    $$('#rec-type button').forEach(b => b.classList.toggle('on', b.dataset.type === recFilter.type));
    const checks = db.checkRecords.map(r => ({
      id: r.id, date: /^\d{4}/.test(r.date) ? r.date : (new Date().getFullYear() + '-' + r.date).replace(/\//g,'-'),
      ts: parseRecDate(r.date),
      name: (r.type || '自测') + '自测',
      meta: (r.label || (r.sys + '/' + r.dia)) + ' ｜ 来源：居家自测', source: r.type, kind: 'check'
    }));
    const reps = db.reports.map(r => ({
      id: r.id, date: r.date, ts: parseRecDate(r.date), name: r.name,
      meta: r.summary + ' ｜ 来源：报告上传', source: '医院报告', kind: 'report'
    }));
    let all = checks.concat(reps);
    if (recFilter.type !== '全部项目') all = all.filter(x => x.source === recFilter.type);
    // 真实时间筛选：本周=最近7天，本月=最近30天
    if (recFilter.range !== '全部') {
      const days = recFilter.range === '本周' ? 7 : 30;
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
      all = all.filter(x => x.ts >= cutoff);
    }
    all.sort((a, b) => b.ts - a.ts);
    const list = $('#rec-list');
    if (!all.length) {
      list.innerHTML = '<div class="empty"><span class="ic">🗂</span>这个时间段暂无匹配的记录，试试切换到「全部」</div>';
      return;
    }
    list.innerHTML = '<div class="list">' + all.map(r => `
      <div class="row">
        <div class="main"><div class="name">${esc(r.date)} · ${esc(r.name)}
          <button class="speak-btn" type="button" data-speak="rec" data-id="${r.id}" title="朗读这条健康记录" aria-label="朗读这条健康记录">🔊</button>
        </div>
          <div class="meta">${esc(r.meta)}</div></div>
        <div class="row-actions">
          <button class="btn sm" data-act="view" data-id="${r.id}">👁 回看原始数据</button>
          <button class="btn sm" data-act="print">🖨 导出/打印</button>
          <button class="btn sm ghost" data-act="edit" data-id="${r.id}">✎ 修改记录</button>
          <button class="btn sm red" data-act="del" data-type="${r.kind}" data-id="${r.id}" title="删除这条记录">🗑 删除</button>
        </div>
      </div>`).join('') + '</div>';
  }
  function viewRecord(id) {
    const rec = db.checkRecords.find(r => r.id === id) || db.reports.find(r => r.id === id);
    if (!rec) return;
    // 改成大字排版卡片，不再把裸 JSON 丢给老人看
    let rows = '';
    const add = (label, value) => {
      if (value !== undefined && value !== null && value !== '') {
        rows += `<div class="view-row"><span class="vk">${esc(label)}</span><span class="vv">${esc(value)}</span></div>`;
      }
    };
    add('日期', rec.date);
    add('项目', rec.type || rec.name);
    add('高压 / 低压', rec.sys ? (rec.sys + ' / ' + rec.dia) : undefined);
    add('血糖', rec.glu ? (rec.glu + ' mmol/L') : undefined);
    add('体重', rec.weight ? (rec.weight + ' kg') : undefined);
    add('身体感受', rec.feel);
    add('报告总结', rec.summary);
    add('来源', rec.source || (rec.type ? '居家自测' : '报告上传'));
    openModal(`<h3>👁 记录详情</h3>
      <div class="view-card">${rows}</div>
      <div class="modal-foot"><button class="btn primary" data-close>关闭</button></div>`, null);
  }
  function editRecord(id) {
    const rec = db.checkRecords.find(r => r.id === id) || db.reports.find(r => r.id === id);
    if (!rec) { toast('找不到这条记录', 'error'); return; }
    const isReport = !!rec.summary;
    let valueFields = '';
    if (rec.sys) {
      valueFields = `<div class="form-grid" style="margin-top:12px">
        <div class="field"><label>高压</label><input type="number" id="edSys" value="${rec.sys}"></div>
        <div class="field"><label>低压</label><input type="number" id="edDia" value="${rec.dia}"></div></div>`;
    } else if (rec.glu) {
      valueFields = `<div class="field" style="margin-top:12px"><label>血糖值（mmol/L）</label><input type="number" id="edGlu" value="${rec.glu}"></div>`;
    } else if (rec.weight) {
      valueFields = `<div class="field" style="margin-top:12px"><label>体重（kg）</label><input type="number" id="edWeight" value="${rec.weight}"></div>`;
    }
    openModal(`
      <h3>✎ 修改记录</h3>
      <div class="form-grid">
        <div class="field"><label>日期</label><input type="text" id="edDate" value="${esc(rec.date)}"></div>
        ${isReport
          ? `<div class="field"><label>报告名称</label><input type="text" id="edName" value="${esc(rec.name||'')}"></div>`
          : `<div class="field"><label>身体感受</label>
             <select id="edFeel"><option ${rec.feel==='正常'?'selected':''}>正常</option><option ${rec.feel==='头晕'?'selected':''}>头晕</option><option ${rec.feel==='乏力'?'selected':''}>乏力</option><option ${rec.feel==='其他'?'selected':''}>其他</option></select></div>`}
      </div>
      ${isReport
        ? `<div class="field" style="margin-top:12px"><label>通俗总结</label><input type="text" id="edSummary" value="${esc(rec.summary)}"></div>`
        : valueFields}
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn primary" id="edOk">保存修改</button>
      </div>`, (box) => {
      $('#edOk', box).onclick = () => {
        rec.date = $('#edDate', box).value.trim() || rec.date;
        if (isReport) {
          rec.name = $('#edName', box).value.trim() || rec.name;
          rec.summary = $('#edSummary', box).value.trim() || rec.summary;
        } else {
          rec.feel = $('#edFeel', box).value;
          if (rec.sys) {
            const s = Number($('#edSys', box).value), d = Number($('#edDia', box).value);
            if (s && d && s > d) { rec.sys = s; rec.dia = d; rec.label = s + '/' + d; }
            else { toast('高压应大于低压，请检查', 'error'); return; }
          } else if (rec.glu) {
            const g = Number($('#edGlu', box).value);
            if (g > 0) { rec.glu = g; rec.label = g + ' mmol/L'; }
          } else if (rec.weight) {
            const w = Number($('#edWeight', box).value);
            if (w > 0) { rec.weight = w; rec.label = w + ' kg'; }
          }
        }
        saveDB(); closeModal(); renderRecords(); renderAnalysis(); renderHome(); toast('记录已更新');
      };
    });
  }

  async function analyzeSavedHealthRecords() {
    const reports = db.reports.map(r=>({date:r.date,name:r.name,summary:r.summary}));
    const measurements = db.checkRecords.slice(-30).map(r=>({date:r.date,type:r.type,sys:r.sys,dia:r.dia,glu:r.glu,weight:r.weight,feel:r.feel}));
    if (!reports.length && !measurements.length) { toast('目前没有可分析的报告或自测记录','info'); return; }
    openModal(`<h3>发送档案给 AI 分析？</h3><p>将发送以下已保存的健康资料至 DeepSeek：${reports.length} 份报告摘要、${measurements.length} 条近期自测记录。</p><p>不要继续分析你不愿发送的内容。DeepSeek 会收到这些资料并生成说明与风险提示。</p><div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="confirmRecordAi">同意并分析</button></div>`, box=>{
      $('#confirmRecordAi',box).onclick=async()=>{
        closeModal(); const out=$('#recordAiResult'),btn=$('#btnRecordAi');
        btn.disabled=true; out.innerHTML='<div class="record-ai-result">正在分析档案…</div>';
        try {
          const response=await fetch(apiUrl('/api/health-analysis'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reports,measurements})});
          const data=await response.json(); if(!response.ok)throw new Error(data.error||'分析服务暂不可用');
          const a=data.analysis||{};
          out.innerHTML=`<div class="record-ai-result"><b>档案分析（供参考）</b><p>${esc(a.summary||'暂时无法生成总结')}</p><h3>风险提示：<span class="risk-badge">${esc(a.riskLevel||'无法判断')}</span></h3><p>${esc(a.riskReason||'现有档案不足以判断风险。')}</p><h3>检索到的档案依据</h3><ul>${(a.evidence||[]).map(x=>`<li>${esc(x)}</li>`).join('')||'<li>没有可引用的档案依据</li>'}</ul><h3>建议向医生确认</h3><ul>${(a.questions||[]).map(x=>`<li>${esc(x)}</li>`).join('')||'<li>如有不适，请咨询医生</li>'}</ul><p>本结果只整理所提供的档案，不是诊断；不适或紧急症状请及时就医。</p></div>`;
        } catch(error) { out.innerHTML=`<div class="record-ai-result">分析失败：${esc(error.message)}。请检查本地服务和 DeepSeek API 配置。</div>`; }
        finally { btn.disabled=false; }
      };
    });
  }

  /* ================= 设置模块 ================= */
  function renderSettings() {
    // 字号（以 px 为准）
    const px = Number(db.settings.fontPx) || 20;
    $$('#set-font button').forEach(b => b.classList.toggle('on', Number(b.dataset.px) === px));
    $('#set-font-cur').textContent = '当前：' + fontTier(px);
    // 对比度
    $$('#set-contrast button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === !!db.settings.contrast));
    // 语音
    $$('#set-voice button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === !!db.settings.voice));
    $$('#set-rate button').forEach(b => b.classList.toggle('on', b.dataset.rate === String(db.settings.rate)));
    // 页面放大
    $$('#set-zoom button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === !!db.settings.pageZoom));
    // 自动语音播报 / 点击音效
    $$('#set-autoread button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === !!db.settings.autoRead));
    $$('#set-clicksound button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === !!db.settings.clickSound));
    // 家属联动
    $$('#set-family button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === !!db.settings.familyNotify));
    // 个人信息摘要
    const p = db.profile;
    $('#set-profile').innerHTML = p
      ? `<b>${esc(p.name||'—')}</b> ｜ ${p.age||'—'} 岁 ｜ 紧急联系人：${esc(p.contactName||'—')}（${esc(p.relation||'—')}）`
      : '尚未填写，点右侧「去填写 / 修改」开始';
    // 紧急联系人电话回填（可直接修改）
    const cp = $('#setContactPhone'); if (cp) cp.value = (p && p.contactPhone) ? p.contactPhone : '';
  }

  /* ================= 注册引导（3步） ================= */
  let guideStep = 1;
  let guideDraft = {};
  function openGuide() {
    guideStep = 1; guideDraft = {};
    updateGuide();
    $('#guideMask').classList.add('show');
  }
  function closeGuide() { $('#guideMask').classList.remove('show'); }
  function updateGuide() {
    $$('#guideBox .gstep').forEach(s => s.style.display = 'none');
    const cur = $('#guide-step-' + guideStep); cur.style.display = 'block';
    $$('#guideBox .steps .s').forEach((s, i) => s.classList.toggle('on', i < guideStep));
    const titles = { 1: '第 1 步 · 快速注册（必填）', 2: '第 2 步 · 健康与安全（可跳过）', 3: '第 3 步 · 使用偏好（可稍后设置）' };
    $('#guide-title').textContent = titles[guideStep];
    // 上一步按钮：第1步隐藏；下一步按钮：第3步显示"完成"
    $$('#guideBox .guide-back').forEach(b => b.style.display = guideStep > 1 ? '' : 'none');
    $$('#guideBox .guide-next').forEach(b => b.textContent = guideStep === 3 ? '✅ 完成' : '下一步 →');
    if (guideStep === 3) {
      // 回填偏好默认值
      $$('#guideBox [data-font]').forEach(b => b.classList.toggle('sel', b.dataset.font === db.settings.font));
    }
  }
  function guideNext() {
    // 每步离开时立即采集"当前这一步"的字段，避免读隐藏步骤导致数据丢失
    if (guideStep === 1) {
      const name = $('#gName').value.trim();
      const cn = $('#gContactName').value.trim();
      if (!name || !cn) { toast('请填写姓名和紧急联系人姓名', 'error'); speak('还有必填项没填，请检查'); return; }
      // 电话：11 位数字校验，第一个错误项红字+toast+语音+焦点回框
      let firstBad = null, firstMsg = '';
      PHONE_FIELDS.forEach(([inp, err, label]) => {
        const el = $(inp);
        if (!el) return;
        const msg = phoneError(el.value);
        setFieldErr(inp, err, msg);
        if (msg && !firstBad) { firstBad = el; firstMsg = label + '：' + msg; }
      });
      if (firstBad) { toast(firstMsg, 'error'); speak(firstMsg); firstBad.focus(); return; }
      Object.assign(guideDraft, {
        name, phone: $('#gPhone').value.trim(), contactName: cn,
        relation: $('#gRelation').value,
        contactPhone: $('#gContactPhone').value.trim()
      });
    }
    if (guideStep === 2) {
      // 第2步：健康信息在这里读取；疾病收敛「无」与具体病不共存
      const sel = $$('#guideBox [data-disease].sel').map(b => b.dataset.disease);
      Object.assign(guideDraft, {
        diseases: sel.includes('无') ? ['无'] : sel,
        allergy: $('#gAllergy').value.trim(),
        blood: $('#gBlood').value
      });
    }
    if (guideStep === 3) {
      // 第3步：偏好在这里读取（原来错放在第2步读默认值）
      const fontSel = $('#guideBox [data-font].sel');
      Object.assign(guideDraft, {
        font: fontSel ? fontSel.dataset.font : 'large',
        voice: $('#gVoice').checked
      });
    }
    if (guideStep < 3) { guideStep++; updateGuide(); }
    else finishGuide();
  }
  function guideSkip() {
    if (guideStep < 3) { guideStep++; updateGuide(); }
    else finishGuide();
  }
  function finishGuide() {
    if (guideDraft.name) {
      db.profile = Object.assign({}, db.profile, guideDraft);
      if (guideDraft.relation) db.settings.familyContact = guideDraft.contactName + '（' + guideDraft.relation + '）';
      if (guideDraft.font) {
        db.settings.font = guideDraft.font;
        // 档位 → 真实 px，必须同步 fontPx，否则 applySettings 的内联 --scale 会覆盖档位
        const FONT_PX = { standard: 18, large: 20, xlarge: 24 };
        db.settings.fontPx = FONT_PX[guideDraft.font] || 20;
      }
      if (guideDraft.voice != null) db.settings.voice = guideDraft.voice;
      saveDB(); applySettings(); renderSettings(); renderTopbar();
    }
    closeGuide();
    toast('设置完成，欢迎使用 Lumin·循小伴');
    speak('设置完成，欢迎使用 Lumin·循小伴');
  }
  function renderTopbar() {
    const p = db.profile;
    const btn = $('#btnFamily');
    if (btn && p && p.contactName) btn.setAttribute('title', '紧急联系人：' + p.contactName + ' ' + p.contactPhone);
  }
  function openHelpModal() {
    openModal(`<h3>📖 图文使用帮助</h3>
      <p><b>1. 看今日安排</b>：打开首页，四张卡片分别是用药、自测、分析、健康贴士。</p>
      <p><b>2. 吃药打卡</b>：进入「用药」，点药卡上的「✓ 已服用」即可。</p>
      <p><b>3. 居家自测</b>：进入「自测」，选择项目、填入本次实测数值后提交。</p>
      <p><b>4. 听内容</b>：点顶部「🔊 朗读小结」或文字旁的 🔊 小喇叭。</p>
      <p><b>5. 字太小</b>：点顶部「🅰 调整字体」，可选普通、大字、超大字三档。</p>
      <p><b>6. 回到首页</b>：点页面左上角「← 返回首页」，或点底部导航「首页」。随时点顶部「❓ 帮助」都能再看这份说明。</p>
      <div class="modal-foot"><button class="btn primary" data-close>我知道了</button></div>`, null);
  }
  function callFamily() {
    const p = db.profile;
    if (p && p.contactPhone) {
      openModal(`<h3>📞 紧急联系家属</h3>
        <p>紧急联系人：<b>${esc(p.contactName)}</b>（${esc(p.relation||'家属')}）</p>
        <p>电话：<b>${esc(p.contactPhone)}</b></p>
        <div class="note">如情况紧急，请直接拨打上方电话；或点击下方按钮通知家属。</div>
        <div class="modal-foot">
          <button class="btn" data-close>取消</button>
          <a class="btn red" href="tel:${esc(p.contactPhone)}">📞 立即拨打</a>
          <button class="btn primary" id="notifyFam">🔔 通知家属</button>
        </div>`, box => {
        $('#notifyFam', box).onclick = () => {
          closeModal();
          // 纯前端演示版没有推送服务，如实说明，避免"假通知"误导
          toast('演示版暂未开通消息推送，请点「立即拨打」联系家属', 'info');
          speak('演示版暂未开通消息推送，请直接拨打电话');
        };
      });
    } else {
      openModal(`<h3>📞 紧急联系家属</h3>
        <p>尚未设置紧急联系人。</p>
        <div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="goSet">去填写</button></div>`, box => {
        $('#goSet', box).onclick = () => { closeModal(); openGuide(); };
      });
    }
  }

  /* ================= 事件绑定 ================= */
  function bindEvents() {
    if ($('#btnRecordAi')) $('#btnRecordAi').onclick = analyzeSavedHealthRecords;
    const joyAnswer = $('#joyAnswer'), joyPrompt = $('#joyPrompt');
    if ($('#joyRiddle')) $('#joyRiddle').onclick = () => { joyPrompt.textContent = '谜语时间：什么东西有头、没有脖子？'; joyAnswer.hidden = false; joyAnswer.innerHTML = '想一想再看答案：<button class="btn sm" id="joyReveal" type="button">揭晓答案</button>'; $('#joyReveal').onclick = () => { joyAnswer.textContent = '答案：蒜。您猜对了吗？'; }; };
    if ($('#joyStory')) $('#joyStory').onclick = () => { joyPrompt.textContent = '小故事：老街口的桂花树每年秋天都会开花。阿婆把桂花晒干，泡一壶香茶，邻居们围坐聊天，笑声从傍晚一直飘到月亮升起。'; joyAnswer.hidden = false; joyAnswer.textContent = '如果愿意，也可以和家人分享一段您记得的老街故事。'; };
    if ($('#btnPlanAssist')) $('#btnPlanAssist').onclick = openPlanAssist;
    $('#careActions').addEventListener('click', e => {
      const button = e.target.closest('[data-care]'); if (!button) return;
      const action = button.dataset.care;
      if (action === 'now') { go($('#careActions').dataset.go || 'check'); return; }
      if (action === 'later') {
        localStorage.setItem('lumin_care_snooze', String(Date.now() + 60 * 60 * 1000));
        renderHome(); toast('已安排一小时后提醒您'); return;
      }
      if (action === 'skip') {
        localStorage.setItem('lumin_care_skip', new Date().toISOString().slice(0,10));
        renderHome(); toast('好的，今天不再提醒');
      }
    });
    // 顶部工具
    $('#btnRead').onclick = speakPage;
    $('#btnFont').onclick = openFontPanel;
    $('#btnFamily').onclick = callFamily;

    // 底部导航
    $$('.bottom-nav a').forEach(a => a.onclick = (e) => { e.preventDefault(); go(a.dataset.go); });

    // 弹窗遮罩点击关闭
    $('#modalMask').addEventListener('click', e => { if (e.target === $('#modalMask')) closeModal(); });
    $$('[data-close]').forEach(b => { /* 动态弹窗内单独绑定 */ });
    document.addEventListener('click', e => {
      const c = e.target.closest('[data-close]');
      if (c) closeModal();
    });

    // 点读：关键数据旁小喇叭（再点一次停止）
    document.addEventListener('click', e => {
      const b = e.target.closest('.speak-btn');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const kind = b.dataset.speak;
      let text = '';
      if (kind === 'med') {
        const m = db.medicines.find(x => x.id === b.dataset.id);
        text = m ? medicineSpeech(m) : '';
      } else if (kind === 'medhist') {
        const r = db.medRecords.find(x => x.id === b.dataset.id);
        text = r ? cleanSpeak(r.date + '，' + r.name + '，' + r.time + '，' + (r.status === 'done' ? '已服用' : '漏服')) : '';
      } else if (kind === 'rec') {
        const row = b.closest('.row');
        const main = row ? row.querySelector('.main') : null;
        text = main ? cleanSpeak(main.innerText) : '';
      } else if (kind === 'local') {
        const line = b.closest('.speak-line');
        let target = b.dataset.target ? $(b.dataset.target) : null;
        if (!target && line) target = line.querySelector('.conclusion') || line.querySelector('.card-body') || line.querySelector('.home-card-body');
        text = target ? cleanSpeak(target.textContent) : '';
      } else if (kind === 'tip') {
        const t = TIPS[tipIdx];
        text = t ? cleanSpeak(t.title + '。' + t.text + '。依据：' + t.source) : '';
      } else if (kind === 'checkcard') {
        const card = b.closest('.check-card');
        const h = card ? card.querySelector('.card-head') : null;
        const body = card ? card.querySelector('.card-body') : null;
        text = h && body ? cleanSpeak(h.textContent + '。' + body.textContent) : '';
      }
      if (!text) { toast('这里暂时没有可朗读的内容', 'info'); return; }
      if (speaking && speakOwner === b) { stopSpeak(); toast('已停止朗读', 'info'); return; }
      speakUser(text, b, b);
    });

    // 首页卡片跳转
    $$('[data-go]').forEach(el => {
      if (el.closest('.bottom-nav')) return;
      el.onclick = () => go(el.dataset.go);
    });

    // 用药分段
    $$('#view-medicine .segment button').forEach(b => b.onclick = () => { medTab = b.dataset.tab; renderMedicine(); });
    // 用药操作（事件委托）
    $('#med-todo-box').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      if (b.dataset.act === 'taken') markTaken(b.dataset.id);
      else if (b.dataset.act === 'later') markLater(b.dataset.id);
      else if (b.dataset.act === 'miss') markMiss(b.dataset.id);
      else if (b.dataset.act === 'del') deleteRecord(b.dataset.type, b.dataset.id);
    });
    // 用药历史：删除记录（taken/later/miss 只存在于待办区，这里只处理 del）
    $('#med-hist-box').addEventListener('click', e => {
      const b = e.target.closest('button[data-act="del"]'); if (!b) return;
      deleteRecord(b.dataset.type, b.dataset.id);
    });
    // 拍照添加
    $$('.photo-input').forEach(inp => inp.addEventListener('change', () => addMedicineByPhoto(inp)));

    // 居家检查：点卡片进入填写页（朗喇叭不触发卡片点击）
    $$('#view-check .check-card').forEach(card => {
      card.onclick = e => {
        if (e.target.closest('.speak-btn')) return;
        openCheckForm(card.dataset.checkType);
      };
      card.onkeydown = e => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCheckForm(card.dataset.checkType); }
      };
    });
    if ($('#check-form-back')) $('#check-form-back').onclick = closeCheckForm;
    $('#check-submit').onclick = submitCheck;
    $$('.home-check-input').forEach(inp => inp.addEventListener('change', () => importHomeCheckPhoto(inp)));

    // 分析：范围切换 + 报告上传
    $$('#analysis-range button').forEach(b => b.onclick = () => { chartRange = b.dataset.range; renderAnalysis(); });
    $$('.report-input').forEach(inp => inp.addEventListener('change', () => uploadReport(inp)));

    // 历史：筛选
    $$('#rec-range button').forEach(b => b.onclick = () => { recFilter.range = b.dataset.range; renderRecords(); });
    $$('#rec-type button').forEach(b => b.onclick = () => { recFilter.type = b.dataset.type; renderRecords(); });
    $('#rec-list').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      if (b.dataset.act === 'view') viewRecord(b.dataset.id);
      else if (b.dataset.act === 'edit') editRecord(b.dataset.id);
      else if (b.dataset.act === 'del') deleteRecord(b.dataset.type, b.dataset.id);
      else if (b.dataset.act === 'print') { toast('正在打开打印预览', 'info'); setTimeout(() => window.print(), 300); }
    });

    // 清空全部健康数据（二次确认）
    if ($('#btnClearAll')) $('#btnClearAll').onclick = () => {
      confirmDelete('将删除：全部用药、用药记录、自测记录、医院报告和基础信息。', () => {
        db.medicines = []; db.medRecords = []; db.checkRecords = []; db.reports = []; db.profile = null;
        saveDB(); refreshAllViews();
        sessionStorage.removeItem('lumin_guide_seen');
        toast('已清空全部健康数据');
      }, {
        title: '清空全部数据？',
        confirmText: '确认清空',
        note: '清空后无法恢复。字体大小、语音等设置会保留。'
      });
    };
    // 设置
    $$('#set-font button').forEach(b => b.onclick = () => { setFontSize(Number(b.dataset.px)); toast('字体已调整为' + fontTier(Number(b.dataset.px))); });
    if ($('#setFontMore')) $('#setFontMore').onclick = openFontPanel;
    $$('#set-contrast button').forEach(b => b.onclick = () => { db.settings.contrast = b.dataset.v === 'on'; saveDB(); applySettings(); renderSettings(); });
    $$('#set-zoom button').forEach(b => b.onclick = () => { db.settings.pageZoom = b.dataset.v === 'on'; saveDB(); applySettings(); renderSettings(); toast(db.settings.pageZoom ? '页面已放大' : '页面已恢复正常大小'); });
    $$('#set-autoread button').forEach(b => b.onclick = () => { db.settings.autoRead = b.dataset.v === 'on'; saveDB(); renderSettings(); toast(db.settings.autoRead ? '已开启自动播报，进页面会自动读重点' : '已关闭自动播报'); });
    $$('#set-voice button').forEach(b => b.onclick = () => { db.settings.voice = b.dataset.v === 'on'; saveDB(); applySettings(); renderSettings(); if (db.settings.voice) speak('语音朗读已开启'); });
    $$('#set-clicksound button').forEach(b => b.onclick = () => { db.settings.clickSound = b.dataset.v === 'on'; saveDB(); renderSettings(); if (db.settings.clickSound) playClickSound(); toast(db.settings.clickSound ? '点击音效已开启' : '点击音效已关闭'); });
    $$('#set-rate button').forEach(b => b.onclick = () => { db.settings.rate = Number(b.dataset.rate); saveDB(); renderSettings(); speak('这是当前的朗读语速'); });
    $$('#set-family button').forEach(b => b.onclick = () => { db.settings.familyNotify = b.dataset.v === 'on'; saveDB(); renderSettings(); toast(db.settings.familyNotify ? '通知家属已开启：异常或漏服时会提醒' : '已关闭家属通知'); });

    // 一键紧急呼叫：直接修改紧急联系人电话（11 位校验）
    if ($('#btnSaveContact')) $('#btnSaveContact').onclick = () => {
      const inp = $('#setContactPhone'), v = inp.value.trim();
      const msg = phoneError(v);
      setFieldErr('#setContactPhone', '#setContactPhoneErr', msg);
      if (msg) { toast(msg, 'error'); speak(msg); inp.focus(); return; }
      if (!db.profile) db.profile = {};
      db.profile.contactPhone = v;
      saveDB(); renderSettings(); renderTopbar();
      toast('紧急联系人电话已保存'); speak('紧急联系人电话已保存');
    };
    if ($('#setContactPhone')) {
      $('#setContactPhone').addEventListener('input', e => setFieldErr('#setContactPhone', '#setContactPhoneErr', ''));
    }
    if ($('#btnCallFamily')) $('#btnCallFamily').onclick = callFamily;

    // 子女代管：纯前端版本没有远程同步，诚实说明可用方式
    if ($('#btnCareGuide')) $('#btnCareGuide').onclick = () => {
      openModal(`<h3>👨‍👩‍👧 怎么让子女帮忙</h3>
        <p>本站的数据只保存在这台设备的浏览器里，暂时不能远程查看或修改。</p>
        <div class="note">可以让子女在旁边帮您操作：① 用「紧急联系家属」打电话请他们到场；② 让他们照着药盒帮您录入药品；③ 需要改电话时，用上面的「一键紧急呼叫」直接修改。</div>
        <div class="modal-foot"><button class="btn primary" data-close>我知道了</button></div>`, null);
    };

    // 退出使用 / 换人使用：回到首页并重新走引导（数据不会被删除）
    if ($('#btnExit')) $('#btnExit').onclick = () => {
      openModal(`<h3>🚪 退出使用 / 换人使用</h3>
        <p>退出后需要重新登录。每个账号在这台设备上的记录会分开保存。</p>
        <div class="note">目前健康资料保存在本机浏览器，尚未同步到云端。退出登录不会删除本机资料。</div>
        <div class="modal-foot">
          <button class="btn" data-close>取消</button>
          <button class="btn primary" id="doExit">退出登录</button>
        </div>`, box => {
        $('#doExit', box).onclick = async () => {
          const button = $('#doExit', box); button.disabled = true;
          const { error } = await cloudAuth.signOut();
          if (error) { button.disabled = false; toast(error.message || '退出失败，请重试', 'error'); return; }
          closeModal();
          window.location.reload();
        };
      });
    };

    // 注册引导
    $('#btnGuideOpen').onclick = openGuide;
    if ($('#btnGuideOpen2')) $('#btnGuideOpen2').onclick = openGuide;
    if ($('#btnFamilyHelp')) $('#btnFamilyHelp').onclick = callFamily;
    if ($('#btnMedManual')) $('#btnMedManual').onclick = () => addMedicineManual();
    if ($('#btnHelp')) $('#btnHelp').onclick = openHelpModal;
    if ($('#btnHelpTop')) $('#btnHelpTop').onclick = openHelpModal;
    if ($('#btnSos')) $('#btnSos').onclick = callFamily;
    $$('#guideBox .guide-next').forEach(b => b.onclick = guideNext);
    $$('#guideBox .guide-skip').forEach(b => b.onclick = guideSkip);
    $$('#guideBox .guide-back').forEach(b => b.onclick = () => { if (guideStep > 1) { guideStep--; updateGuide(); } });
    $('#guideClose').onclick = closeGuide;
    $('#guideMask').addEventListener('click', e => { if (e.target === $('#guideMask')) closeGuide(); });
    // 疾病多选：「都没有」与具体病互斥，可多选具体病
    $$('#guideBox [data-disease]').forEach(b => b.onclick = () => {
      const val = b.dataset.disease;
      const noneBtn = $('#guideBox [data-disease="无"]');
      const all = $$('#guideBox [data-disease]');
      if (val === '无') {
        const willSelect = !b.classList.contains('sel');
        all.forEach(x => x.classList.remove('sel'));
        if (willSelect) b.classList.add('sel');
        return;
      }
      b.classList.toggle('sel');
      const anySpecific = all.some(x => x.dataset.disease !== '无' && x.classList.contains('sel'));
      if (anySpecific && noneBtn) noneBtn.classList.remove('sel');
    });
    // 电话输入：输入时清错误态，失焦时对非空值校验
    PHONE_FIELDS.forEach(([inp, err]) => {
      const el = $(inp);
      if (!el) return;
      el.addEventListener('input', () => setFieldErr(inp, err, ''));
      el.addEventListener('blur', () => { if (el.value.trim()) setFieldErr(inp, err, phoneError(el.value)); });
    });
    // 循证健康贴士：整卡展开/收起 + 换一条
    const tipCard = $('#tipCard');
    if (tipCard) {
      tipCard.addEventListener('click', e => {
        if (e.target.closest('button')) return; // 朗读、换一条等按钮不触发展开
        const more = $('#tipMore');
        more.hidden = !more.hidden;
        tipCard.classList.toggle('expanded', !more.hidden);
      });
      tipCard.addEventListener('keydown', e => {
        if (e.target !== tipCard) return; // 内部按钮的键盘事件不触发卡片展开
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tipCard.click(); }
      });
    }
    if ($('#tipNext')) $('#tipNext').onclick = e => { e.stopPropagation(); nextTip(); };
    $$('#guideBox [data-font]').forEach(b => b.onclick = () => {
      $$('#guideBox [data-font]').forEach(x => x.classList.remove('sel')); b.classList.add('sel');
    });
    // 字段旁的语音说明按钮：点一下朗读这个字段是填什么的
    $$('[data-say]').forEach(b => b.onclick = (e) => { e.preventDefault(); speakUser(b.dataset.say); });
    if ($('#guideFamilyMode')) $('#guideFamilyMode').onclick = () => {
      openModal(`<h3>👨‍👩‍👧 帮父母填写</h3>
        <p>请子女代填下面几步，<b>填完后让父母本人核对再确认</b>，避免填错影响用药提醒。</p>
        <div class="note">代填内容：基本信息、健康档案、紧急联系人。父母的常用药请照药盒如实填写。</div>
        <div class="modal-foot"><button class="btn primary" data-close>我知道了，我来代填</button></div>`, null);
    };

    // 全站按钮点击音效：事件委托，覆盖所有按钮（含弹窗内按钮）
    document.addEventListener('click', e => {
      if (e.target.closest('button, .btn, .help-row, .bottom-nav a')) playClickSound();
    });

    // 路由变化
    window.addEventListener('hashchange', () => { route(); if (location.hash.includes('medicine')) maybeRemind(); });
  }

  function parsePlanText(text) {
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (/后天/.test(text)) date.setDate(date.getDate() + 2);
    else if (/明天/.test(text)) date.setDate(date.getDate() + 1);
    else if (/今天|今日/.test(text)) date.setDate(date.getDate());
    else return { needsDate: true, raw: text };
    const dateText = (date.getMonth()+1) + '月' + date.getDate() + '日';
    const timeMatch = text.match(/(上午|中午|下午|晚上)?\s*(\d{1,2})\s*点(?:\s*(半|\d{1,2}分))?/);
    let timeText = '';
    if (timeMatch) {
      let hour = Number(timeMatch[2]);
      if (/下午|晚上/.test(timeMatch[1] || '') && hour < 12) hour += 12;
      if (/上午/.test(timeMatch[1] || '') && hour === 12) hour = 0;
      timeText = String(hour).padStart(2,'0') + ':' + (timeMatch[3] === '半' ? '30' : timeMatch[3] ? timeMatch[3].replace('分','').padStart(2,'0') : '00');
    } else if (/上午|早上/.test(text)) timeText = '上午';
    else if (/下午/.test(text)) timeText = '下午';
    const title = /复查|检查报告|医院|看医生/.test(text) ? '医院复查' : /买菜|购物/.test(text) ? '买菜' : /散步|锻炼/.test(text) ? '散步/活动' : '待办事项';
    const bring = /报告/.test(text) ? '检查报告' : /药/.test(text) ? '药盒/用药清单' : '';
    return { date: dateText, time: timeText || '时间待确认', title, bring, raw: text, needsTime: !timeText };
  }

  async function audioBlobToWavBase64(blob) {
    const AudioCtx=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtx||!window.OfflineAudioContext) throw new Error('浏览器不支持音频转换，请使用新版 Edge 或 Chrome。');
    const audioContext=new AudioCtx();
    try{
      const decoded=await audioContext.decodeAudioData(await blob.arrayBuffer());
      const sampleRate=16000, frameCount=Math.ceil(decoded.duration*sampleRate);
      const offline=new OfflineAudioContext(1,frameCount,sampleRate);
      const source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start(0);
      const rendered=await offline.startRendering(), samples=rendered.getChannelData(0);
      const buffer=new ArrayBuffer(44+samples.length*2), view=new DataView(buffer);
      const write=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
      write(0,'RIFF');view.setUint32(4,36+samples.length*2,true);write(8,'WAVE');write(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);write(36,'data');view.setUint32(40,samples.length*2,true);
      for(let i=0,offset=44;i<samples.length;i++,offset+=2){const s=Math.max(-1,Math.min(1,samples[i]));view.setInt16(offset,s<0?s*0x8000:s*0x7fff,true);}
      const bytes=new Uint8Array(buffer);let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
      return btoa(binary);
    }finally{await audioContext.close();}
  }

  function openPlanAssist() {
    openModal(`<h3>🗓️ 一句话安排</h3>
      <p>说说要做什么、哪一天。循小伴会先整理成草稿，您确认后才保存。</p>
      <textarea id="planText" class="plan-input" placeholder="例如：明天下午去医院复查，提醒我带检查报告。" aria-label="描述要安排的事情"></textarea>
      <div class="plan-voice-row"><button class="btn" id="planVoiceBtn" type="button" aria-pressed="false">🎙️ 开始语音输入</button><span id="planVoiceStatus" role="status" aria-live="polite">可一次说出多项安排</span></div>
      <p class="plan-voice-hint">点击开始即表示同意将本次录音发送给 DeepSeek 转成文字；录音最长 90 秒。识别文字会先放入输入框，只有点击“整理并核对”才会提交安排。</p>
      <p class="care-reason">描述内容会发送给 DeepSeek 以整理事项；请勿输入身份证号、病历等敏感信息。所有安排须由您确认。</p>
      <div id="planReview"></div>
      <div class="modal-foot"><button class="btn" data-close>取消</button><button class="btn primary" id="planParse">整理并核对</button></div>`, box => {
      const textarea=$('#planText',box), voiceButton=$('#planVoiceBtn',box), voiceStatus=$('#planVoiceStatus',box);
      let recorder=null, stream=null, chunks=[], listening=false, baseText='', finishResolve=null;
      const finishRecording=()=>new Promise(resolve=>{
        if(!recorder||recorder.state==='inactive'){resolve();return;}
        finishResolve=resolve;voiceButton.disabled=true;voiceStatus.textContent='正在准备语音识别…';recorder.stop();
      });
      voiceButton.onclick=async()=>{
        if(listening){ await finishRecording(); return; }
        if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){ voiceStatus.textContent='当前浏览器不支持录音，请更新 Edge/Chrome，或手动输入。'; return; }
        try{
          stream=await navigator.mediaDevices.getUserMedia({audio:true}); chunks=[]; baseText=textarea.value.trim();
          const preferred=MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')?'audio/ogg;codecs=opus':(MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?'audio/webm;codecs=opus':'');
          recorder=new MediaRecorder(stream,preferred?{mimeType:preferred}:undefined);
          recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
          recorder.onerror=()=>{voiceStatus.textContent='录音失败，请检查麦克风后重试。';};
          recorder.onstop=async()=>{
            listening=false; stream?.getTracks().forEach(track=>track.stop()); stream=null;
            voiceButton.classList.remove('recording');voiceButton.setAttribute('aria-pressed','false');voiceButton.textContent='🎙️ 再说一段';
            const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});chunks=[];
            if(!blob.size){voiceButton.disabled=false;voiceStatus.textContent='没有录到声音，请重试。';return;}
            if(blob.size>8*1024*1024){voiceButton.disabled=false;voiceStatus.textContent='录音文件过大，请缩短后再试。';return;}
            voiceStatus.textContent='正在发送录音并转成文字…';
            try{
              const transcript=await audioBlobToWavBase64(blob);
              const response=await fetch(apiUrl('/api/asr'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({audio:transcript})});
              const result=await response.json();if(!response.ok)throw new Error(result.error||'语音识别服务暂不可用');
              textarea.value=[baseText,result.text||''].filter(Boolean).join(baseText&&result.text?'，':'');
              voiceStatus.textContent=result.text?'识别完成，请检查文字；可继续录入，或点击“整理并核对”。':'没有识别到清晰语音，请重试或手动输入。';
            }catch(error){voiceStatus.textContent=(error.message||'语音识别失败')+'；您仍可手动输入。';}
            voiceButton.disabled=false;if(finishResolve){finishResolve();finishResolve=null;}
          };
          recorder.start();listening=true;voiceButton.disabled=false;voiceButton.textContent='⏹️ 停止并识别';voiceButton.classList.add('recording');voiceButton.setAttribute('aria-pressed','true');voiceStatus.textContent='正在录音，请说出安排；最多 90 秒。';
          window.setTimeout(()=>{if(listening)finishRecording();},90000);
        }catch(error){stream?.getTracks().forEach(track=>track.stop());stream=null;listening=false;voiceButton.textContent='🎙️ 开始语音输入';voiceButton.setAttribute('aria-pressed','false');voiceStatus.textContent=error.name==='NotAllowedError'?'麦克风权限未开启，请在浏览器地址栏允许麦克风。':'无法启动麦克风，请检查设备后重试。';}
      };
      box.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>{ if(listening)finishRecording(); }));
      $('#planParse',box).onclick = async () => {
        if(listening) await finishRecording();
        const raw = textarea.value.trim();
        if (!raw) { toast('请先说说要安排什么','error'); $('#planText',box).focus(); return; }
        const review = $('#planReview',box);
        review.textContent = '正在请 AI 整理…';
        let plan;
        try {
          const response = await fetch(apiUrl('/api/plan'), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({text:raw}) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'AI 服务暂不可用');
          plan = result.plan;
        } catch (err) {
          review.innerHTML = `<p class="field-error">${esc(err.message)}。请确认本机服务已配置 DeepSeek API Key，或稍后重试。</p>`;
          return;
        }
        if (!Array.isArray(plan.events)) plan.events = plan.title ? [plan] : [];
        plan.events = plan.events.map(ev => Object.assign({durationMinutes:60,remindMinutes:30,bring:'',needsDate:false,needsTime:false},ev));
        const conflicts = [];
        plan.events.forEach((a,i) => plan.events.slice(i+1).forEach(b => {
          if (a.date !== b.date || !a.time || !b.time) return;
          const minutes = t => { const [h,m] = t.split(':').map(Number); return h*60+m; };
          const as=minutes(a.time), bs=minutes(b.time);
          if (as < bs+Number(b.durationMinutes||60) && bs < as+Number(a.durationMinutes||60)) conflicts.push(`${a.title} 与 ${b.title} 时间重叠`);
        }));
        box.dataset.plan = JSON.stringify(plan);
        review.innerHTML = `<div class="plan-result"><b>AI 整理结果，请您核对</b><ul><li>事项：${esc(plan.title || '待办事项')}</li><li>日期：${esc(plan.date || '需要您补充')}</li><li>时间：${esc(plan.time || '需要您补充')}</li>${plan.bring ? `<li>出门提醒：${esc(plan.bring)}</li>` : ''}</ul>${plan.needsDate || plan.needsTime ? '<p>信息不完整，请编辑下方文字补全后重新整理。</p>' : ''}</div><button class="btn primary" id="planConfirm" ${plan.needsDate || plan.needsTime ? 'disabled' : ''}>确认保存</button>`;
        const incomplete = plan.events.some(ev=>ev.needsDate||ev.needsTime||!ev.date||!ev.time);
        review.innerHTML = `<div class="plan-result"><b>AI 整理结果，共 ${plan.events.length} 项，请核对</b><ol>${plan.events.map(ev=>`<li><b>${esc(ev.title||'待办事项')}</b> · ${esc(ev.date||'日期待补')} ${esc(ev.time||'时间待补')}<br>预计${Number(ev.durationMinutes)||60}分钟；提前${Number(ev.remindMinutes)||30}分钟提醒</li>`).join('')}</ol>${conflicts.length?`<p>⚠ 时间冲突：${conflicts.map(esc).join('；')}</p>`:'<p>未发现时间冲突</p>'}${incomplete?'<p>有安排缺少明确日期或时间</p>':''}</div><button class="btn primary" id="planConfirm" ${!plan.events.length||incomplete||conflicts.length?'disabled':''}>确认保存全部安排</button>`;
        $('#planConfirm',box)?.addEventListener('click', () => {
          const plans = JSON.parse(localStorage.getItem(accountStorageKey('lumin_plans')) || '[]');
          plan.events.forEach(ev=>plans.push(Object.assign({},ev,{id:uid('p'),createdAt:Date.now(),reminded:false})));
          localStorage.setItem(accountStorageKey('lumin_plans'),JSON.stringify(plans));
          closeModal(); toast('已保存 ' + plan.events.length + ' 项安排');
          schedulePlanReminders();
          openModal(`<h3>✅ 已安排好</h3><div class="plan-result">${esc(plan.date)} ${esc(plan.time)} · ${esc(plan.title)}${plan.bring ? `<br>出门前提醒：带上${esc(plan.bring)}` : ''}</div><p>家属通知草稿（尚未发送）：我已安排${esc(plan.date)}${esc(plan.time)}去${esc(plan.title)}。</p><p class="care-reason">通知只生成草稿；如需告知家人，请自行复制或拨打电话。</p><div class="modal-foot"><button class="btn primary" data-close>知道了</button></div>`);
        });
      };
    });
  }

  function schedulePlanReminders() {
    const now=Date.now(), plans=JSON.parse(localStorage.getItem(accountStorageKey('lumin_plans'))||'[]');
    const due=plans.filter(p=>!p.reminded&&p.date&&p.time).map(p=>({p,at:new Date(`${p.date}T${p.time}:00`).getTime()-Number(p.remindMinutes||30)*60000})).filter(x=>x.at<=now);
    if(!due.length)return;
    due.forEach(({p})=>{p.reminded=true;toast(`提醒：${p.title}${p.bring?'，记得带上'+p.bring:''}`,'info');});
    localStorage.setItem(accountStorageKey('lumin_plans'),JSON.stringify(plans));
  }

  /* ================= 初始化 ================= */
  function init() {
    applySettings();
    bindEvents();
    route();
    renderClock();
    // 每分钟校准一次时钟，跨天/跨时段自动更新首页日期与问候
    setInterval(renderClock, 60 * 1000);
    schedulePlanReminders();
    setInterval(schedulePlanReminders, 30 * 1000);
    renderHome();
    renderMedicine();
    renderCheckForm();
    renderCheckCards();
    renderAnalysis();
    renderRecords();
    renderSettings();
    renderTopbar();
    // 首次访问自动弹出注册引导
    if (!db.profile && !sessionStorage.getItem('lumin_guide_seen')) {
      sessionStorage.setItem('lumin_guide_seen', '1');
      setTimeout(openGuide, 500);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startWithAuth);
  else startWithAuth();
})();

