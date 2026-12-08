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
    var out = [], all = APP.catalog.all || [];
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
    pollinations:{base: 'https://text.pollinations.ai', model: 'openai-fast', noKey: true}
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
    return fetch(cfg.base + '/chat/completions', {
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

  /* ---------- 视图：#/coach ---------- */
  APP.views.coach = function () {
    var st = APP.store.stats();
    var s = APP.session.coach || (APP.session.coach = {plan: null, offset: 0, busy: false});
    var qa = s.qa || {};
    var poolMsg = s.poolMsg || '', poolErr = !!s.poolErr;
    var ctx = buildContext('');
    if (!s.plan) {
      s.plan = validate(rulePlan(ctx, 0));
      s.plan.ctxChars = ctx.chars;
    }
    var p = s.plan;
    var factText = (APP.agent.facts().slice(0, 4).map(function (f) {
      return f.k + '×' + f.n;
    }).join(' · ')) || '还没有记录';
    var bar = function (label, chars, max) {
      var pct = Math.min(100, Math.round(chars / max * 100));
      return '<div class="row between" style="margin-top:6px"><span class="small muted">' + label + '</span>' +
        '<span class="small muted">' + chars + ' / ' + max + ' 字</span></div>' +
        '<div class="bar"><i style="width:' + pct + '%"></i></div>';
    };
    return {
      html:
        '<div class="page-head"><div><h1>学习教练</h1>' +
        '<p class="muted">看你的状态 → 挑一件事让你做。决策前先把上下文按预算裁好，' +
        (readPool().length ? '当前：' + readPool().length + ' 个 key 轮流用（失败会降级）'
          : '当前：免 key 公共层（只在提问时联网）') +
        '</p></div></div>' +
        '<div class="card"><div class="row between" style="margin-bottom:6px">' +
        '<b style="font-size:13px">今天建议</b><span class="muted small">' + (p.src || '') + '</span></div>' +
        '<p style="font-size:15px;margin:4px 0 2px"><b>' + U.esc(p.why || '做点练习') + '</b></p>' +
        '<p class="small muted">动作：' + U.esc(p.act) + (p.args && p.args.kind ? ' · ' + U.esc(p.args.kind) : '') + '</p>' +
        '<div class="row wrap gap8" style="margin-top:10px">' +
        '<button class="btn primary" data-act="agentGo">就这个，开始</button>' +
        '<button class="btn" data-act="agentNext" ' + (s.busy ? 'disabled' : '') + '>换一个建议</button>' +
        '</div></div>' +
        '<div class="section"><div class="section-head"><h2>问一句</h2>' +
        '<span class="muted small">key 池优先 · 全挂回落到公共层</span></div>' +
        '<div class="card">' +
        '<p class="small muted">语法、词义、搭配都能问。回答会把你的学习状态和相关词条一起带上；' +
        '配了 key 池就轮询池子，没配（或全被限流）自动回落免 key 公共层，问过的题本地缓存不重复花额度。</p>' +
        '<div class="row gap8" style="margin-top:8px">' +
        '<input class="input" id="agentQ" placeholder="例：penser à 和 penser de 有什么区别？" ' +
        'value="' + U.esc(qa.q || '') + '" style="flex:1" autocomplete="off">' +
        '<button class="btn primary" data-act="agentAsk" ' + (qa.busy ? 'disabled' : '') + '>问</button>' +
        '</div>' +
        (qa.busy ? '<p class="small muted" style="margin-top:8px">正在想…</p>' : '') +
        (qa.err === 'cool' ? '<p class="small" id="qaCool" style="margin-top:8px;color:var(--accent)">冷却中：公共池每 IP 每 45 秒放一次，再等 ' +
          Math.ceil((qa.wait || 45000) / 1000) + ' 秒</p>' : '') +
        (qa.err && qa.err !== 'cool' ? '<p class="small" style="margin-top:8px;color:var(--red)">出错了：' + U.esc(qa.err) + '</p>' : '') +
        (qa.a ? '<div class="divider"></div>' +
          '<p class="small muted">' + (qa.cached ? '本地缓存' : '回答') + ' · 上下文 ' + (qa.ctxChars || 0) + ' 字</p>' +
          '<p style="white-space:pre-wrap;font-size:14px;line-height:1.6">' + U.esc(qa.a) + '</p>' : '') +
        '</div></div>' +

        '<div class="section"><div class="section-head"><h2>上下文用量</h2>' +
        '<span class="muted small">决策器看到的就是这三块，超预算就裁</span></div>' +
        '<div class="card">' +
        bar('状态摘要', ctx.parts.state.length, BUDGET.state) +
        bar('记忆（关注点 + 最近动作）', ctx.parts.memory.length, BUDGET.memory) +
        bar('本地检索（只喂命中的几条）', ctx.parts.retrieval.length, BUDGET.retrieval) +
        '<p class="small muted" style="margin-top:10px">合计 ' + ctx.chars + ' 字 · ' +
        '当前已载入 ' + APP.catalog.all.length + ' 条语料没有进上下文，只按关键词检索后取前 ' + CAND_MAX + ' 条</p>' +
        '</div></div>' +
        '<div class="section"><div class="section-head"><h2>它记住了什么</h2>' +
        '<span class="muted small">' + APP.agent.facts().length + ' 条</span></div>' +
        '<div class="card"><p class="small">' + U.esc(factText) + '</p>' +
        '<p class="small muted" style="margin-top:6px">最近动作：' +
        U.esc(APP.agent.trace().slice(0, 5).map(function (t) { return t.act; }).join(' → ') || '（无）') + '</p>' +
        '<div class="row wrap gap8" style="margin-top:10px">' +
        '<button class="btn btn-sm" data-act="agentForget">清空记忆</button></div></div></div>' +
        '<div class="section"><div class="section-head"><h2>Key 池（只存本机）</h2>' +
        '<span class="muted small">' + readPool().length + ' 个</span></div><div class="card">' +
        '<p class="small muted">粘贴你的 key，只存在这个浏览器里 —— 不上传、不进备份、不进仓库。' +
        '换设备时用下面的「导出」搬过去。轮询顺序：池子 → 免 key 公共层 → 规则决策。</p>' +
        '<textarea class="input" id="poolText" rows="3" ' +
        'placeholder="每行一个：groq:gsk_xxx&#10;或者直接粘贴 JSON：[{&quot;p&quot;:&quot;groq&quot;,&quot;k&quot;:&quot;gsk_xxx&quot;}]" ' +
        'style="margin-top:8px;font-family:var(--mono,monospace);font-size:12px"></textarea>' +
        (poolMsg ? '<p class="small" style="margin-top:6px;color:' + (poolErr ? 'var(--red)' : 'var(--accent)') + '">' +
          U.esc(poolMsg) + '</p>' : '') +
        '<div class="row wrap gap8" style="margin-top:8px">' +
        '<button class="btn btn-sm primary" data-act="poolSave">保存到本机</button>' +
        '<button class="btn btn-sm" data-act="poolImport">导入配置文件</button>' +
        '<button class="btn btn-sm" data-act="poolExport">导出</button>' +
        '<button class="btn btn-sm danger" data-act="poolClear">清空</button>' +
        '<input type="file" accept=".json,.txt,application/json,text/plain" data-input="poolFile" style="display:none">' +
        '</div>' +
        (poolStatus().length > 1 ? '<div class="divider"></div>' + poolStatus().map(function (x) {
          var tone = x.cool > 0 ? 'var(--accent)' : (x.fail > x.ok ? 'var(--red)' : 'var(--muted)');
          return '<div class="row between" style="margin-top:6px;font-size:12px">' +
            '<span><b>' + U.esc(x.p) + '</b> <span class="muted">' + U.esc(x.src) + ' ' + U.esc(x.masked) + '</span></span>' +
            '<span style="color:' + tone + '">' +
            (x.cool > 0 ? ('冷却 ' + Math.ceil(x.cool / 1000) + 's') : (x.err ? U.esc(x.err) : '可用')) +
            ' · ' + x.ok + '✓/' + x.fail + '✗</span></div>';
        }).join('') : '<p class="small muted" style="margin-top:8px">还没配 key，当前只用免 key 公共层。</p>') +
        '</div></div>' +

        '<p class="muted small center" style="margin-top:14px">状态：到期 ' + st.due + ' 张 · 掌握 ' +
        st.learned + ' · 连续 ' + st.streak + ' 天</p>',
      /* 检索只能看到「已载入」的级别：进页面就后台补齐，载完重渲染一次（与词汇页一致） */
      after: function () {
        if (!APP.loader.allLoaded()) {
          APP.loader.load().then(function () { APP.render(); }).catch(function () {});
        }
        /* 冷却倒计时：只改那一行字，不重渲染整页 */
        if (coolLeft() > 0) {
          var tick = setInterval(function () {
            var node = document.getElementById('qaCool');
            if (!node) { clearInterval(tick); return; }
            var left = coolLeft();
            if (left <= 0) { node.textContent = '可以再问了'; clearInterval(tick); return; }
            node.textContent = '冷却中：公共池每 IP 每 45 秒放一次，再等 ' + Math.ceil(left / 1000) + ' 秒';
          }, 1000);
        }
      }
    };
  };
})();
