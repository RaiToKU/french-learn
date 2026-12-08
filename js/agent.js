/* 学习教练：一个纯前端的小 agent —— 观察 → 决策 → 执行 → 记忆

   重点在**上下文管理**：喂给决策器（规则 or 模型）的东西全部经 buildContext()
   按槽位预算拼装与裁剪。预算用字符数卡死，超了按「先删明细、再删摘要」的顺序裁，
   规则决策与模型决策共用同一份上下文 —— 所以预算和裁剪都能被测试钉住。

   有 key 才走模型；没 key / 请求失败 / 输出不合法 → 回退规则决策，行为等价于没接模型。
*/
window.APP = window.APP || {};
(function () {
  var U = APP.util;

  /* ---------- 上下文预算（字符数，硬上限） ---------- */
  var BUDGET = {state: 700, memory: 500, retrieval: 900};
  var FACTS_MAX = 20;      /* 长期事实条数上限 */
  var TRACE_MAX = 30;      /* 轨迹条数上限（旧的滚掉） */
  var CAND_MAX = 6;        /* 检索候选条数 */
  var KEY_SLOT = 'frlearn.agent.key';   /* 只存 sessionStorage：关页面就没了 */

  /* ---------- 记忆（跟 store 一起存/一起备份） ---------- */
  function mem() {
    var d = APP.store.data;
    if (!d.agent) d.agent = {facts: [], trace: []};
    if (!d.agent.facts) d.agent.facts = [];
    if (!d.agent.trace) d.agent.trace = [];
    return d.agent;
  }

  function remember(k, v) {
    var m = mem(), hit = null;
    for (var i = 0; i < m.facts.length; i++) { if (m.facts[i].k === k) { hit = m.facts[i]; break; } }
    if (hit) { hit.n = (hit.n || 1) + 1; hit.last = Date.now(); if (v !== undefined) hit.v = v; }
    else m.facts.unshift({k: k, v: v || '', n: 1, last: Date.now()});
    if (m.facts.length > FACTS_MAX) m.facts.length = FACTS_MAX;
    APP.store.persist();
  }

  function pushTrace(entry) {
    var m = mem();
    m.trace.unshift(entry);
    if (m.trace.length > TRACE_MAX) m.trace.length = TRACE_MAX;
    APP.store.persist();
  }

  /* ---------- 观察：把学习状态压成摘要 ---------- */
  function levelStats() {
    var out = {}, cards = APP.store.data.cards, byId = APP.catalog.byId || {};
    Object.keys(cards).forEach(function (id) {
      var it = byId[id];
      if (!it || !it.lv) return;
      var s = out[it.lv] || (out[it.lv] = {total: 0, learned: 0});
      s.total++;
      if (cards[id].box >= 3) s.learned++;
    });
    return out;
  }

  function recentDays(n) {
    var days = APP.store.data.days || {}, out = [];
    var d = new Date();
    for (var i = 0; i < n; i++) {
      var k = U.dayKey(d), v = days[k];
      out.push({k: k.slice(5), r: (v && v.r) || 0, c: (v && v.c) || 0});
      d.setDate(d.getDate() - 1);
    }
    return out;
  }

  /* 摘要分「必留」与「明细」两段：预算不够先丢明细 */
  function stateSummary() {
    var st = APP.store.stats(), lv = levelStats();
    var lvText = Object.keys(lv).sort().map(function (k) {
      var s = lv[k];
      return k + ' ' + s.learned + '/' + s.total;
    }).join('，');
    var core = '到期 ' + st.due + ' 张，已掌握 ' + st.learned + '/' + st.total +
      '，连续 ' + st.streak + ' 天，今日复习 ' + st.today + ' 次答对 ' + st.todayCorrect +
      ' 题，等级 Lv.' + st.level.index + '（' + st.level.title + '），XP ' + st.xp;
    var detail = '；各级掌握：' + (lvText || '尚无卡片');
    return {core: core, detail: detail};
  }

  /* ---------- 记忆投影：长期事实 + 最近轨迹 ---------- */
  function memoryText() {
    var m = mem(), facts = m.facts.slice(0, 8).map(function (f) {
      return f.k + (f.v ? '=' + f.v : '') + '×' + f.n;
    });
    var trace = m.trace.slice(0, 3).map(function (t) { return t.act; });
    return {
      core: '关注点：' + (facts.join('，') || '（暂无）'),
      detail: '最近动作：' + (trace.join(' → ') || '（无）')
    };
  }

  /* ---------- 检索：本地索引先筛，绝不把词表塞进上下文 ---------- */
  function retrieve(q) {
    if (!q) return [];
    var nq = U.norm(q);
    if (!nq) return [];
    var out = [], all = (APP.catalog && APP.catalog.all) || [];
    for (var i = 0; i < all.length && out.length < CAND_MAX; i++) {
      var it = all[i];
      if (it.type !== 'lexicon') continue;
      if (U.norm(it.w).indexOf(nq) >= 0 || String(it.cn || '').indexOf(q) >= 0) {
        out.push(it.w + ' ' + (it.p || '') + ' ' + String(it.cn || '').slice(0, 24));
      }
    }
    return out;
  }

  /* 语法点也做一次本地匹配（71 条，成本可忽略） */
  function retrieveGrammar(q) {
    if (!q) return [];
    var out = [];
    (FR.GRAMMAR || []).forEach(function (g) {
      if (out.length >= 3) return;
      if (String(g.title || '').indexOf(q) >= 0 || String(g.zh || g.desc || '').indexOf(q) >= 0) {
        out.push('语法：' + g.title + '（' + g.lv + '）');
      }
    });
    return out;
  }

  /* ---------- 组装上下文：按预算裁剪 ---------- */
  function clip(s, max) { return s.length <= max ? s : s.slice(0, max - 1) + '…'; }

  function buildContext(goal) {
    var st = stateSummary(), mm = memoryText();
    var parts = {state: '', memory: '', retrieval: ''};

    /* state：先「必留」，放得下再加明细 */
    parts.state = st.core;
    if (parts.state.length + st.detail.length <= BUDGET.state) parts.state += st.detail;
    parts.state = clip(parts.state, BUDGET.state);

    /* memory：同样先核心后明细 */
    parts.memory = mm.core;
    if (parts.memory.length + mm.detail.length <= BUDGET.memory) parts.memory += '；' + mm.detail;
    parts.memory = clip(parts.memory, BUDGET.memory);

    /* retrieval：只在目标里带了关键词时才检索，且按预算从后往前砍 */
    var hits = retrieve(goal).concat(retrieveGrammar(goal));
    var lines = [];
    for (var i = 0; i < hits.length; i++) {
      var next = lines.concat(hits[i]);
      if (next.join('；').length > BUDGET.retrieval) break;
      lines = next;
    }
    parts.retrieval = clip(lines.join('；'), BUDGET.retrieval);

    var text = '状态：' + parts.state + '\n记忆：' + parts.memory +
      (parts.retrieval ? '\n相关：' + parts.retrieval : '');
    return {text: text, parts: parts, chars: text.length, budget: BUDGET};
  }

  /* ---------- 决策器 A：规则（默认，不联网） ---------- */
  var RULES = [
    {id: 'review', test: function (s) { return s.due >= 8; },
      plan: function () { return {act: 'review.start', args: {}, why: '到期卡片 ' + APP.store.stats().due + ' 张，先清队列'}; }},
    {id: 'focus', test: function (s) { return s.fact && s.fact.n >= 2; },
      plan: function (s) { return {act: s.fact.v ? 'word.show' : 'grammar.show', args: {q: s.fact.v || s.fact.k.replace(/^[^:]+:/, '')}, why: '你反复在看「' + (s.fact.v || s.fact.k) + '」，再练一次'}; }},
    {id: 'drill', test: function (s) { return s.todayCorrect < 10; },
      plan: function () { return {act: 'drill.start', args: {kind: 'mix'}, why: '今天答对 ' + APP.store.stats().todayCorrect + ' 题，综合挑战补一补'}; }},
    {id: 'quiz', test: function () { return true; },
      plan: function () { return {act: 'drill.start', args: {kind: 'quiz'}, why: '换个花样：语法小测'}; }}
  ];

  function rulePlan(ctx, offset) {
    var st = APP.store.stats(), m = mem();
    var s = {due: st.due, todayCorrect: st.todayCorrect, fact: m.facts[0] || null};
    var usable = RULES.filter(function (r) { return r.test(s); });
    var pick = usable[(offset || 0) % usable.length] || RULES[RULES.length - 1];
    var plan = pick.plan(s);
    plan.src = 'rule:' + pick.id;
    return plan;
  }

  /* ---------- 决策器 B：模型（可选，BYO key） ---------- */
  function getKey() {
    try { return sessionStorage.getItem(KEY_SLOT) || ''; } catch (e) { return ''; }
  }
  function setKey(k) {
    try { k ? sessionStorage.setItem(KEY_SLOT, k) : sessionStorage.removeItem(KEY_SLOT); } catch (e) {}
  }

  var SYSTEM = '你是法语学习教练。根据状态与记忆，从下列动作里挑一个最该做的：\n' +
    'review.start（清复习队列）\n drill.start {"kind":"mix"|"quiz"|"conj"}（做题）\n' +
    'word.show {"q":"词"}（看词条）\n grammar.show {"q":"语法点"}（看语法）\n' +
    '只输出 JSON：{"act":"...","args":{},"why":"一句话理由"}，不要任何解释文字。';

  function llmPlan(ctx) {
    var key = getKey();
    if (!key) return Promise.resolve(null);
    var body = {
      model: 'deepseek-chat',
      temperature: 0,
      max_tokens: 200,
      messages: [
        {role: 'system', content: SYSTEM},
        {role: 'user', content: ctx.text}
      ]
    };
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    return fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {'content-type': 'application/json', authorization: 'Bearer ' + key},
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      var m = String(txt || '').match(/\{[\s\S]*\}/);
      if (!m) throw new Error('输出不是 JSON');
      var p = JSON.parse(m[0]);
      p.src = 'llm';
      return p;
    }).catch(function () { return null; }).then(function (p) {
      clearTimeout(timer);
      return p;
    });
  }

  /* ---------- 动作校验：模型只能通过这张白名单 ---------- */
  var ACTIONS = {
    'review.start': function () { return APP.actions.startReview(); },
    'drill.start': function (a) {
      var k = a && a.kind;
      if (k === 'quiz') return APP.actions.startQuiz();
      if (k === 'conj') return APP.actions.startConj();
      return APP.actions.startMix();
    },
    'word.show': function (a) {
      var q = String((a && a.q) || '').trim();
      if (!q) throw new Error('缺 q');
      location.hash = '#/lib/lexicon';
      APP.ui.lexQuery = q;
      APP.ui.lexLevel = 'ALL';
      return true;
    },
    'grammar.show': function (a) {
      var q = String((a && a.q) || '').trim();
      if (!q) throw new Error('缺 q');
      location.hash = '#/lib/grammar';
      APP.ui.gramQuery = q;
      APP.ui.gramLevel = 'ALL';
      APP.ui.gramCat = 'ALL';
      return true;
    }
  };

  function validate(p) {
    if (!p || typeof p.act !== 'string') return null;
    if (!ACTIONS[p.act]) return null;
    if (p.args && typeof p.args !== 'object') return null;
    return {act: p.act, args: p.args || {}, why: String(p.why || '').slice(0, 80), src: p.src || 'rule'};
  }

  /* ---------- 执行 ---------- */
  function exec(p) {
    pushTrace({t: Date.now(), act: p.act, why: p.why, src: p.src});
    /* 只有「看了具体某个词 / 语法点」才算关注点；复习、做题这类动作只进轨迹，
       否则 20 条 facts 名额会被 act:* 占满，规则里的「反复在看 X」就失效了 */
    if (p.act === 'word.show' || p.act === 'grammar.show') {
      remember('focus:' + String((p.args && p.args.q) || p.act));
    }
    try {
      ACTIONS[p.act](p.args);
      return {ok: true};
    } catch (e) {
      return {ok: false, err: String(e.message || e)};
    }
  }

  /* ---------- 问答：key 池 + 免 key 公共池 ----------
     候选顺序：用户手填的 key → 部署时注入的池（data/agent-keys.js）→ 免 key 公共层（Pollinations）。
     每家都用 OpenAI 兼容端点，所以只差 baseURL 与 model。全部失败才报错。 */
  var PROVIDERS = {
    groq:        {base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile'},
    gemini:      {base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash'},
    openrouter:  {base: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free'},
    deepseek:    {base: 'https://api.deepseek.com', model: 'deepseek-chat'},
    siliconflow: {base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct'},
    pollinations:{base: 'https://text.pollinations.ai/openai', model: 'openai-fast', noKey: true, noSuffix: true}
  };
  var QA_COOL = 45000;      /* 公共层实测：每 IP 每 45 秒 1 次 */
  var KEY_COOL = 30000;     /* 池里的 key 被限流后先歇 30 秒 */
  var QA_KEEP = 30;         /* 本地缓存的问答条数 */

  function qaState() {
    var m = mem();
    if (!m.qa) m.qa = {};
    if (!m.coolMap) m.coolMap = {};
    if (typeof m.cool !== 'number') m.cool = 0;
    return m;
  }

  function qkey(q) {
    var h = 0;
    for (var i = 0; i < q.length; i++) { h = (h * 31 + q.charCodeAt(i)) | 0; }
    return 'q' + h + ':' + q.length;
  }

  function fpOf(entry) { return entry.p + ':' + (entry.k ? entry.k.slice(-6) : 'public'); }

  function trimQa(m) {
    var ks = Object.keys(m.qa);
    if (ks.length <= QA_KEEP) return;
    ks.sort(function (a, b) { return (m.qa[a].t || 0) - (m.qa[b].t || 0); });
    ks.slice(0, ks.length - ks.length + (ks.length - QA_KEEP)).forEach(function (k) { delete m.qa[k]; });
  }

  /* 这个 key 还要等多久（0 = 可用） */
  function fpCool(entry) {
    var m = qaState();
    return Math.max(0, (m.coolMap[fpOf(entry)] || 0) - Date.now());
  }
  function fpSetCool(entry, ms) { qaState().coolMap[fpOf(entry)] = Date.now() + ms; APP.store.persist(); }

  /* 治理：记录每个候选的健康度（成功/失败次数、最后错误、最后使用时间） */
  function health() {
    var m = qaState();
    if (!m.health) m.health = {};
    return m.health;
  }
  function markHealth(entry, ok, err) {
    var h = health(), fp = fpOf(entry), rec = h[fp] || (h[fp] = {ok: 0, fail: 0});
    if (ok) { rec.ok++; rec.lastOk = Date.now(); rec.err = ''; }
    else { rec.fail++; rec.lastFail = Date.now(); rec.err = String(err || '').slice(0, 40); }
    rec.p = entry.p; rec.src = entry.src;
    APP.store.persist();
  }

  /* 池子快照：界面「治理」面板读这个 */
  function poolStatus() {
    var out = candidates().map(function (e) {
      var fp = fpOf(e), rec = health()[fp] || {ok: 0, fail: 0};
      return {
        p: e.p, src: e.src,
        masked: e.k ? ('…' + e.k.slice(-4)) : '（免 key）',
        cool: fpCool(e),
        ok: rec.ok || 0, fail: rec.fail || 0,
        err: rec.err || '', lastOk: rec.lastOk || 0
      };
    });
    return out;
  }

  /* 冷却剩余：取所有候选里最快的那个 */
  function coolLeft() {
    var list = candidates(), best = Infinity;
    if (!list.length) return 0;
    for (var i = 0; i < list.length; i++) {
      var left = fpCool(list[i]);
      if (left === 0) return 0;             /* 还有能用的 */
      if (left < best) best = left;
    }
    return best === Infinity ? 0 : best;
  }

  /* ---------- key 池：只存在你自己的浏览器里 ----------
     存 localStorage 的独立键（不进 store、不进备份导出、不进仓库）。
     不加解密、不联网拉：仓库里运维零痕迹，换设备靠「导出/导入」搬运。 */
  var POOL_SLOT = 'frlearn.agent.pool';
  var poolCache = null;

  function readPool() {
    if (poolCache) return poolCache;
    try {
      var raw = localStorage.getItem(POOL_SLOT);
      var list = raw ? JSON.parse(raw) : [];
      poolCache = Array.isArray(list) ? list.filter(function (e) {
        return e && typeof e.p === 'string' && typeof e.k === 'string' && e.k;
      }) : [];
    } catch (e) { poolCache = []; }
    return poolCache;
  }

  function writePool(list) {
    var clean = (Array.isArray(list) ? list : []).filter(function (e) {
      return e && typeof e.p === 'string' && typeof e.k === 'string' && e.k.trim();
    }).map(function (e) {
      return {p: String(e.p).trim().toLowerCase(), k: String(e.k).trim()};
    });
    poolCache = clean;
    try { localStorage.setItem(POOL_SLOT, JSON.stringify(clean)); }
    catch (e) { return {ok: false, err: '浏览器存不下（隐私模式？）'}; }
    return {ok: true, n: clean.length};
  }

  /* 解析粘贴内容：支持 JSON 数组，也支持每行一个 "provider:key" / "provider key" */
  function parsePoolText(text) {
    var t = String(text || '').trim();
    if (!t) return {list: [], bad: []};
    if (t.charAt(0) === '[' || t.charAt(0) === '{') {
      try {
        var j = JSON.parse(t);
        var arr = Array.isArray(j) ? j : (j.pool || j.keys || []);
        return {list: arr.filter(function (e) { return e && e.p && e.k; }), bad: []};
      } catch (e) {
        return {list: [], bad: ['JSON 格式错误: ' + e.message]};
      }
    }
    var list = [], bad = [];
    t.split(/\r?\n/).forEach(function (line, i) {
      var ln = line.trim();
      if (!ln || ln.charAt(0) === '#') return;
      var m = ln.match(/^([A-Za-z]+)\s*[:=,\s]\s*(\S+)$/);
      if (!m) { bad.push('第 ' + (i + 1) + ' 行看不出格式'); return; }
      list.push({p: m[1].toLowerCase(), k: m[2]});
    });
    return {list: list, bad: bad};
  }

  /* 导出成文本（给用户自己存文件/换设备用） */
  function poolText() {
    return readPool().map(function (e) { return e.p + ':' + e.k; }).join('\n');
  }

  /* 候选顺序：手填 key → 注入池 → 公共层 */
  function candidates() {
    var out = [], k = getKey();
    if (k) out.push({p: 'deepseek', k: k, src: 'user'});
    var pool = readPool();
    for (var i = 0; i < pool.length; i++) {
      var e = pool[i];
      if (e && e.k) out.push({p: e.p || 'groq', k: e.k, src: 'pool'});
    }
    out.push({p: 'pollinations', k: '', src: 'public'});
    return out;
  }

  function callOnce(entry, messages) {
    var cfg = PROVIDERS[entry.p];
    if (!cfg) return Promise.reject(new Error('未知 provider: ' + entry.p));
    var headers = {'content-type': 'application/json'};
    if (entry.k) headers.authorization = 'Bearer ' + entry.k;
    var url = cfg.noSuffix ? cfg.base : cfg.base + '/chat/completions';
    return fetch(url, {
      method: 'POST', headers: headers,
      body: JSON.stringify({model: cfg.model, messages: messages})
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) { var e1 = new Error('key 无效'); e1.dead = true; throw e1; }
      if (r.status === 429 || r.status === 402) { var e2 = new Error('被限流'); e2.cool = true; throw e2; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var a = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!a) throw new Error('空回答');
      return String(a);
    });
  }

  function ask(question) {
    return doAsk(question);
  }

  function doAsk(question) {
    var q = String(question || '').trim();
    if (!q) return Promise.resolve({err: 'empty'});
    var m = qaState(), k = qkey(q);
    if (m.qa[k] && m.qa[k].a) return Promise.resolve({a: m.qa[k].a, cached: true});

    var ctx = buildContext(q);
    var messages = [
      {role: 'system', content: '你是法语学习助手。用中文解释，给法语例句（带中文翻译）。' +
        '学习者已提供状态与相关词条，回答要贴合其水平；控制在 220 字以内，不要复述题目。'},
      {role: 'user', content: '状态：' + ctx.parts.state +
        (ctx.parts.retrieval ? '\n相关：' + ctx.parts.retrieval : '') +
        '\n问题：' + q}
    ];

    /* 依次试候选：冷却中的跳过，失败的记冷却，全挂才报错 */
    var list = candidates(), i = 0, tried = [];
    function next() {
      if (i >= list.length) {
        return Promise.resolve({err: 'all-failed', tried: tried,
          wait: coolLeft() || KEY_COOL});
      }
      var entry = list[i++];
      if (fpCool(entry) > 0) return next();
      return callOnce(entry, messages).then(function (a) {
        markHealth(entry, true);
        m.qa[k] = {a: a, t: Date.now()};
        trimQa(m);
        APP.store.persist();
        return {a: a, ctxChars: ctx.chars, via: entry.src + ':' + entry.p};
      }).catch(function (e) {
        markHealth(entry, false, e.message || e);
        tried.push(entry.src + ':' + entry.p + '=' + (e.message || e));
        fpSetCool(entry, e.dead ? 600000 : (e.cool ? KEY_COOL : 15000));
        return next();
      });
    }
    return next();
  }

  /* ================= Agent Chat：会话 / 检索 / 流式 / 参数 =================
     会话只存本机 localStorage 独立键，不进 store、不进备份、不进仓库。 */

  /* ---------- 会话存储 ---------- */
  var CHAT_SLOT = 'frlearn.agent.chat';
  var MSG_MAX = 4000;        /* 单条消息字符上限 */
  var MSG_PER_SESSION = 80;  /* 单会话消息条数上限 */
  var SESSION_MAX = 20;      /* 会话数上限 */
  var CHAT_BYTES = 900 * 1024;

  function chatDB() {
    try {
      var raw = localStorage.getItem(CHAT_SLOT);
      var db = raw ? JSON.parse(raw) : null;
      if (db && db.v === 1 && Array.isArray(db.sessions)) return db;
    } catch (e) {}
    return {v: 1, activeId: '', sessions: []};
  }

  function chatSave(db) {
    try {
      /* 从最旧的会话开始丢，直到体积达标 */
      var guard = 0;
      while (JSON.stringify(db).length > CHAT_BYTES && db.sessions.length > 1 && guard++ < 50) {
        db.sessions.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        db.sessions.pop();
      }
      while (db.sessions.length > SESSION_MAX) {
        db.sessions.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        db.sessions.pop();
      }
      localStorage.setItem(CHAT_SLOT, JSON.stringify(db));
      return {ok: true};
    } catch (e) {
      return {ok: false, err: '浏览器存不下（隐私模式或已满）'};
    }
  }

  function newId() {
    return 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function chatNew(title) {
    var db = chatDB();
    var s = {id: newId(), title: title || '新会话', createdAt: Date.now(), updatedAt: Date.now(), messages: []};
    db.sessions.unshift(s);
    db.activeId = s.id;
    chatSave(db);
    return s;
  }

  function chatActive() {
    var db = chatDB();
    var s = null;
    for (var i = 0; i < db.sessions.length; i++) if (db.sessions[i].id === db.activeId) { s = db.sessions[i]; break; }
    if (!s) { s = db.sessions[0] || null; if (s) { db.activeId = s.id; } }
    return s;
  }

  function chatSelect(id) {
    var db = chatDB();
    for (var i = 0; i < db.sessions.length; i++) {
      if (db.sessions[i].id === id) { db.activeId = id; chatSave(db); return db.sessions[i]; }
    }
    return null;
  }

  function chatRename(id, title) {
    var db = chatDB();
    for (var i = 0; i < db.sessions.length; i++) {
      if (db.sessions[i].id === id) {
        db.sessions[i].title = (title || '未命名').slice(0, 60);
        db.sessions[i].updatedAt = Date.now();
        chatSave(db);
        return true;
      }
    }
    return false;
  }

  function chatDelete(id) {
    var db = chatDB();
    db.sessions = db.sessions.filter(function (s) { return s.id !== id; });
    if (db.activeId === id) db.activeId = db.sessions[0] ? db.sessions[0].id : '';
    chatSave(db);
    return true;
  }

  function chatClearAll() {
    try { localStorage.removeItem(CHAT_SLOT); } catch (e) {}
    return true;
  }

  function chatAppend(id, msg) {
    var db = chatDB(), s = null;
    for (var i = 0; i < db.sessions.length; i++) if (db.sessions[i].id === id) { s = db.sessions[i]; break; }
    if (!s) return null;
    if (msg.c && msg.c.length > MSG_MAX) { msg.c = msg.c.slice(0, MSG_MAX) + '…'; msg.trunc = true; }
    s.messages.push(msg);
    if (s.messages.length > MSG_PER_SESSION) s.messages = s.messages.slice(-MSG_PER_SESSION);
    s.updatedAt = Date.now();
    /* 首条提问自动做标题 */
    if (s.title === '新会话' && msg.r === 'u' && msg.c) {
      s.title = msg.c.replace(/\s+/g, ' ').slice(0, 36) + (msg.c.length > 36 ? '…' : '');
    }
    chatSave(db);
    return s;
  }

  /* ---------- 设置（含上下文 / 思考深度） ---------- */
  var CFG_SLOT = 'frlearn.agent.cfg';
  var CFG_DEFAULT = {
    provider: '',            /* 空 = 自动（池子顺序） */
    model: '',
    base: '',
    history: 12,             /* 历史消息条数：6 / 12 / 24 */
    kb: 8,                   /* 知识库注入条数：0 / 5 / 8 / 12 */
    profile: true,           /* 带上学习者画像 */
    depth: 'std',            /* fast / std / deep */
    stream: true
  };

  function chatCfg() {
    try {
      var raw = localStorage.getItem(CFG_SLOT);
      var c = raw ? JSON.parse(raw) : {};
      var out = {};
      Object.keys(CFG_DEFAULT).forEach(function (k) {
        out[k] = (c && c[k] !== undefined) ? c[k] : CFG_DEFAULT[k];
      });
      return out;
    } catch (e) { return Object.assign({}, CFG_DEFAULT); }
  }

  function chatSetCfg(patch) {
    var c = chatCfg();
    Object.keys(patch || {}).forEach(function (k) { if (k in CFG_DEFAULT) c[k] = patch[k]; });
    try { localStorage.setItem(CFG_SLOT, JSON.stringify(c)); } catch (e) {}
    return c;
  }

  /* ---------- 系统提示词（硬约束，界面可见） ---------- */
  function systemPrompt(cfg) {
    var depth = cfg.depth === 'fast' ? '直接给结论，不展开分析，不超过 120 字。'
      : cfg.depth === 'deep' ? '先在内部推理再给结论；必要时分点说明理由与例外。'
      : '先给结论，再补一句必要的说明。';
    return [
      '你是「法语学习教练」，服务于一个 A1–C1 法语学习应用的学习者。',
      '',
      '【范围】只处理法语语言学习：语法、词汇、发音、动词变位、用法区别、翻译、例句。',
      '超出范围（编程、时事、闲聊、其他语言、与法语无关的常识）——只回一句：',
      '「我只回答法语学习相关的问题。」然后可以提示他能问什么。',
      '',
      '【知识】下面「参考资料」是本地词库检索出的真实条目，优先生效：',
      '- 用到时说明来自资料，不要凭空改写条目里的词性或释义；',
      '- 资料里没有的内容，可以按通用法语知识回答，但要加一句「（此条不在当前词库中）」；',
      '- 不确定就说不确定，不要编造单词、变位或用法。',
      '',
      '【格式】中文解释；给法语例句并附中文翻译；法语词句用「」括起；',
      depth,
      '不要复述问题，不要输出与回答无关的客套。'
    ].join('\n');
  }

  /* ---------- 结构化检索（给「依据 N 条」用） ---------- */
  /* 从整句问题里抽候选关键词：法语词按词切，中文按语法点/词条释义反查 */
  /* 问句里的虚词不该参与检索（「有什么区别」「怎么选」这类是提问模板，不是内容） */
  var STOP_FR = {les:1, des:1, une:1, est:1, que:1, qui:1, pour:1, avec:1, dans:1,
    comment:1, quoi:1, plus:1, sans:1, sur:1, par:1, pas:1, lui:1, elle:1, nous:1, vous:1, ils:1, elles:1,
    difference:1, différence:1, quelle:1, quel:1, quand:1, peut:1, dire:1, fait:1, faire:1, sais:1, veut:1};
  var KW_STOP = ['有什么区别', '什么区别', '怎么选', '怎么变位', '怎么说', '怎么用', '是什么',
    '用法语', '如何', '为什么', '能不能', '可不可以', '请问', '一下', '这个', '那个'];

  function keywords(q) {
    var raw = String(q || '');
    var out = [];
    /* 法语词：连续字母（含重音符），长度 ≥ 3 —— 太短的（de/à/la）会命中一堆无关词条 */
    var frs = raw.match(/[A-Za-z\u00C0-\u017F][A-Za-z\u00C0-\u017F'’-]{2,}/g) || [];
    frs.forEach(function (w) {
      var nw = U.norm(w);
      if (nw.length >= 3 && !STOP_FR[nw] && out.indexOf(w) < 0) out.push(w);
    });
    /* 中文：先按「和/与/跟/、/，/还是/vs」切开，避免「虚拟式和直陈式」粘成一串 */
    var parts = raw.replace(/[和与跟、，,\/]|还是|或者|vs\.?/g, '|').split('|');
    parts.forEach(function (seg) {
      var cns = String(seg).match(/[\u4e00-\u9fff]{2,6}/g) || [];
      cns.forEach(function (w) {
        if (KW_STOP.indexOf(w) >= 0) return;
        if (out.indexOf(w) < 0) out.push(w);
      });
    });
    /* 长中文串再兜一次：拿前 4 字做前缀（「虚拟式」来自「虚拟式现在时」这类标题） */
    var longCns = raw.match(/[\u4e00-\u9fff]{7,}/g) || [];
    longCns.forEach(function (w) {
      var head = w.slice(0, 4);
      if (KW_STOP.indexOf(head) < 0 && out.indexOf(head) < 0) out.push(head);
    });
    return out.slice(0, 10);
  }

  function retrieveItems(q, max) {
    var out = [], limit = max || 12, seen = {};
    var all = (APP.catalog && APP.catalog.all) || [];
    var kws = keywords(q);
    if (!kws.length) return out;
    function push(item) {
      if (!item || seen[item.id] || out.length >= limit) return;
      seen[item.id] = 1;
      out.push(item);
    }
    /* 语法点优先（短、命中率高）：中文关键词匹配标题/说明 */
    (FR.GRAMMAR || []).forEach(function (g) {
      if (out.length >= limit) return;
      var body = String(g.point || g.zh || g.desc || '');
      var hay = String(g.title || '') + ' ' + body + ' ' + String(g.fr || '');
      for (var i = 0; i < kws.length; i++) {
        if (hay.indexOf(kws[i]) >= 0) {
          push({id: 'g:' + (g.id || g.title), kind: 'gram', w: g.title,
            text: g.title + '（' + g.lv + '）：' + body.slice(0, 70)});
          return;
        }
      }
    });
    /* 词条：法语词形精确/前缀优先，其次中文释义反查 */
    for (var i = 0; i < all.length && out.length < limit; i++) {
      var it = all[i];
      if (it.type !== 'lexicon') continue;
      var nw = U.norm(it.w), cn = String(it.cn || '');
      for (var j = 0; j < kws.length; j++) {
        var k = kws[j], nk = U.norm(k);
        var hit = (nk && (nw === nk || (nk.length >= 3 && nw.indexOf(nk) === 0) || nw.indexOf(nk) >= 0))
          || (k.length >= 2 && cn.indexOf(k) >= 0);
        if (hit) {
          var line = it.w + ' ' + (it.p || '') + ' ' + cn.slice(0, 40);
          var pres = APP.part && APP.part.verbPres ? APP.part.verbPres(it.w) : null;
          if (pres && pres.forms) line += ' | ' + pres.forms.join('/');
          push({id: it.id, kind: 'lex', w: it.w, lv: it.lv, text: line});
          break;
        }
      }
    }
    return out;
  }

  /* ---------- 组装发给模型的消息 ---------- */
  function buildMessages(session, question, cfg) {
    var refs = cfg.kb > 0 ? retrieveItems(question, cfg.kb) : [];
    var sys = systemPrompt(cfg);
    if (cfg.profile) {
      var st = stateSummary();
      sys += '\n\n【学习者画像】' + st.core;
    }
    if (refs.length) {
      sys += '\n\n【参考资料】\n' + refs.map(function (r, i) { return (i + 1) + '. ' + r.text; }).join('\n');
    }
    var msgs = [{role: 'system', content: sys}];
    /* 历史：只取最近 N 条，用户/助手交替 */
    var hist = (session && session.messages ? session.messages : [])
      .filter(function (m) { return m.r === 'u' || m.r === 'a'; })
      .slice(-cfg.history);
    hist.forEach(function (m) {
      msgs.push({role: m.r === 'u' ? 'user' : 'assistant', content: String(m.c || '')});
    });
    msgs.push({role: 'user', content: question});
    return {messages: msgs, refs: refs, sysChars: sys.length};
  }

  /* ---------- 各家参数适配（思考深度） ---------- */
  function reqBody(provider, model, messages, cfg) {
    var body = {model: model, messages: messages, temperature: 0.3};
    if (cfg.depth === 'fast') body.max_tokens = 300;
    else if (cfg.depth === 'std') body.max_tokens = 800;
    else body.max_tokens = 1600;
    if (cfg.depth === 'deep') {
      if (provider === 'openai' || provider === 'openrouter') body.reasoning_effort = 'high';
      if (provider === 'deepseek') body.model = 'deepseek-reasoner';
      if (provider === 'groq') body.reasoning_effort = 'high';
    }
    if (cfg.stream) body.stream = true;
    return body;
  }

  /* ---------- 流式调用 ---------- */
  function callStreamOnce(entry, body, onDelta) {
    var cfg = PROVIDERS[entry.p];
    if (!cfg && !entry.base) return Promise.reject(new Error('未知 provider: ' + entry.p));
    var base = entry.base || cfg.base;
    var headers = {'content-type': 'application/json'};
    if (entry.k) headers.authorization = 'Bearer ' + entry.k;
    var url = (entry.base || cfg.noSuffix) ? base : base + '/chat/completions';
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 45000);
    return fetch(url, {
      signal: ctrl ? ctrl.signal : undefined,
      method: 'POST', headers: headers, body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) { var e1 = new Error('key 无效'); e1.dead = true; throw e1; }
      if (r.status === 429 || r.status === 402) { var e2 = new Error('被限流'); e2.cool = true; throw e2; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (!body.stream || !r.body || !r.body.getReader) {
        return r.json().then(function (j) {
          clearTimeout(timer);
          var a = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
          if (!a) throw new Error('空回答');
          if (onDelta) onDelta(String(a));
          return String(a);
        });
      }
      var reader = r.body.getReader(), dec = new TextDecoder(), buf = '', out = '';
      function pump() {
        return reader.read().then(function (res) {
          if (res.done) return out;
          buf += dec.decode(res.value, {stream: true});
          var lines = buf.split('\n');
          buf = lines.pop();
          lines.forEach(function (ln) {
            var t = ln.trim();
            if (t.indexOf('data:') !== 0) return;
            var payload = t.slice(5).trim();
            if (!payload || payload === '[DONE]') return;
            try {
              var j = JSON.parse(payload);
              var d = j.choices && j.choices[0] && (j.choices[0].delta || j.choices[0].message);
              var piece = d && d.content;
              if (piece) { out += piece; if (onDelta) onDelta(piece); }
            } catch (e) {}
          });
          return pump();
        });
      }
      return pump().then(function (txt) {
        clearTimeout(timer);
        if (!txt) throw new Error('空回答');
        return txt;
      });
    });
  }

  /* 网络抖动（Failed to fetch / 超时）很常见，重试一次再换下一个候选 */
  function callStream(entry, body, onDelta) {
    return callStreamOnce(entry, body, onDelta).catch(function (e) {
      var transient = !e.dead && !e.cool && !/HTTP \d/.test(e.message || '');
      if (!transient) throw e;
      return new Promise(function (res) { setTimeout(res, 1200); })
        .then(function () { return callStreamOnce(entry, body, onDelta); });
    });
  }

  /* ---------- 发一条（自动轮询候选 + 失败降级） ---------- */
  function chatSend(session, question, cfg, handlers) {
    cfg = cfg || chatCfg();
    var built = buildMessages(session, question, cfg);
    var list = candidates();
    if (cfg.provider) {
      var want = list.filter(function (e) { return e.p === cfg.provider; });
      if (want.length) list = want;
    }
    var i = 0, tried = [];
    function next() {
      if (i >= list.length) return Promise.resolve({err: 'all-failed', tried: tried});
      var entry = list[i++];
      if (fpCool(entry) > 0) return next();
      var model = cfg.model || (PROVIDERS[entry.p] && PROVIDERS[entry.p].model) || 'gpt-4o-mini';
      var body = reqBody(entry.p, model, built.messages, cfg);
      return callStream(entry, body, handlers && handlers.onDelta).then(function (answer) {
        markHealth(entry, true);
        return {answer: answer, refs: built.refs, sysChars: built.sysChars,
          via: entry.src + ':' + entry.p + '/' + body.model};
      }).catch(function (e) {
        markHealth(entry, false, e.message || e);
        tried.push(entry.src + ':' + entry.p + '=' + (e.message || e));
        fpSetCool(entry, e.dead ? 600000 : (e.cool ? KEY_COOL : 15000));
        return next();
      });
    }
    return next();
  }

  /* ---------- 对外 API ---------- */
  APP.agent = {
    budget: BUDGET,
    context: function (goal) { return buildContext(goal); },
    rulePlan: rulePlan,
    llmPlan: llmPlan,
    validate: validate,
    exec: exec,
    /* 一步：算决策（有 key 先试模型，失败回退规则） */
    decide: function (goal, offset) {
      var ctx = buildContext(goal);
      return llmPlan(ctx).then(function (p) {
        var ok = validate(p);
        if (ok) { ok.ctxChars = ctx.chars; return ok; }
        var r = validate(rulePlan(ctx, offset));
        r.ctxChars = ctx.chars;
        r.fallback = !!getKey();
        return r;
      });
    },
    facts: function () { return mem().facts.slice(); },
    trace: function () { return mem().trace.slice(); },
    remember: remember,
    ask: ask,
    coolLeft: coolLeft,
    /* chat */
    chatNew: chatNew, chatActive: chatActive, chatSelect: chatSelect,
    chatRename: chatRename, chatDelete: chatDelete, chatClearAll: chatClearAll,
    chatAppend: chatAppend, chatList: function () { return chatDB().sessions.slice(); },
    chatCfg: chatCfg, chatSetCfg: chatSetCfg, chatSend: chatSend,
    retrieveItems: retrieveItems, systemPrompt: systemPrompt,
    providers: PROVIDERS,
    _chatDB: chatDB, _chatSave: chatSave,
    poolStatus: poolStatus,
    poolReady: function () { return readPool().length > 0; },
    readPool: readPool,
    writePool: writePool,
    parsePoolText: parsePoolText,
    poolText: poolText,
    /* 测试钩子 */
    _setPool: function (list) { writePool(list); },
    _resetPool: function () { poolCache = []; try { localStorage.removeItem(POOL_SLOT); } catch (e) {} },
    _getPool: readPool,
    health: health,
    qaCount: function () { return Object.keys(qaState().qa || {}).length; },
    getKey: getKey,
    setKey: setKey,
    reset: function () {
      var d = APP.store.data;
      d.agent = {facts: [], trace: []};
      APP.store.persist();
    },
    /* 有 key 时手上是模型 + 动作白名单；没有时是规则 —— 界面上要说清楚 */
    mode: function () { return getKey() ? 'llm' : 'rule'; }
  };

})();
