/* 学习教练模块（视图层）
   —— 一个自包含的模块：建议 / 问一句 / 配置 / 记忆 都在这里，不依赖「我的」页。
   决策、检索、池子、记忆的实现都在 js/agent.js（引擎层）。 */
window.APP = window.APP || {};
(function () {
  var U = APP.util;
  /* 模块内部子页：用 ?t= 记住当前看哪一页（不需要额外路由） */
  function tabOf() {
    var m = /[?&]t=([a-z]+)/.exec(location.hash || '');
    var t = m && m[1];
    return (t === 'ask' || t === 'cfg' || t === 'mem') ? t : 'plan';
  }

  function bar(label, chars, max) {
    var pct = Math.min(100, Math.round(chars / max * 100));
    return '<div class="row between" style="margin-top:6px"><span class="small muted">' + label + '</span>' +
      '<span class="small muted">' + chars + ' / ' + max + ' 字</span></div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div>';
  }

  /* ---------- 建议 ---------- */
  function renderPlan(s) {
    var ctx = APP.agent.context('');
    if (!s.plan) {
      s.plan = APP.agent.validate(APP.agent.rulePlan(ctx, 0));
      s.plan.ctxChars = ctx.chars;
    }
    var p = s.plan;
    var mode = APP.agent.mode();
    var modeText = APP.agent.poolReady()
      ? APP.agent.readPool().length + ' 个 key 轮流用（失败会降级）'
      : '免 key 公共层（只在提问时联网）';
    return '<div class="card"><div class="row between" style="margin-bottom:6px">' +
      '<b style="font-size:13px">今天建议</b><span class="muted small">' + U.esc(p.src || '') + '</span></div>' +
      '<p style="font-size:15px;margin:4px 0 2px"><b>' + U.esc(p.why || '做点练习') + '</b></p>' +
      '<p class="small muted">动作：' + U.esc(p.act) + (p.args && p.args.kind ? ' · ' + U.esc(p.args.kind) : '') + '</p>' +
      '<div class="row wrap gap8" style="margin-top:10px">' +
      '<button class="btn primary" data-act="agentGo">就这个，开始</button>' +
      '<button class="btn" data-act="agentNext" ' + (s.busy ? 'disabled' : '') + '>换一个建议</button>' +
      '</div></div>' +
      '<div class="section"><div class="section-head"><h2>上下文用量</h2>' +
      '<span class="muted small">决策器看到的就是这三块</span></div><div class="card">' +
      bar('状态摘要', ctx.parts.state.length, APP.agent.budget.state) +
      bar('记忆（关注点 + 最近动作）', ctx.parts.memory.length, APP.agent.budget.memory) +
      bar('本地检索（只喂命中的几条）', ctx.parts.retrieval.length, APP.agent.budget.retrieval) +
      '<p class="small muted" style="margin-top:10px">合计 ' + ctx.chars + ' 字 · 已载入 ' +
      APP.catalog.all.length + ' 条语料没有进上下文，只按关键词取前几条 · 当前 ' + U.esc(modeText) + '</p>' +
      '</div></div>';
  }

  /* ---------- 问一句 ---------- */
  function renderAsk(s) {
    var qa = s.qa || {};
    return '<div class="card">' +
      '<p class="small muted">语法、词义、搭配都能问。回答会带上你的学习状态和相关词条；' +
      '问过的题本地缓存，不重复花额度。</p>' +
      '<div class="row gap8" style="margin-top:8px">' +
      '<input class="input" id="agentQ" placeholder="例：penser à 和 penser de 有什么区别？" ' +
      'value="' + U.esc(qa.q || '') + '" style="flex:1" autocomplete="off">' +
      '<button class="btn primary" data-act="agentAsk" ' + (qa.busy ? 'disabled' : '') + '>问</button>' +
      '</div>' +
      (qa.busy ? '<p class="small muted" style="margin-top:8px">正在想…</p>' : '') +
      (qa.err === 'cool' ? '<p class="small" id="qaCool" style="margin-top:8px;color:var(--accent)">冷却中：再等 ' +
        Math.ceil((qa.wait || 45000) / 1000) + ' 秒</p>' : '') +
      (qa.err && qa.err !== 'cool' ? '<p class="small" style="margin-top:8px;color:var(--red)">出错了：' + U.esc(qa.err) + '</p>' : '') +
      (qa.a ? '<div class="divider"></div>' +
        '<p class="small muted">' + (qa.cached ? '本地缓存' : '回答') + ' · 上下文 ' + (qa.ctxChars || 0) + ' 字</p>' +
        '<p style="white-space:pre-wrap;font-size:14px;line-height:1.6">' + U.esc(qa.a) + '</p>' : '') +
      '</div>';
  }

  /* ---------- 配置（模块自己的，不再借「我的」页） ---------- */
  function renderCfg() {
    var poolMsg = APP.ui.poolMsg || '', poolErr = !!APP.ui.poolErr;
    var n = APP.agent.readPool().length;
    return '<div class="card">' +
      '<p class="small muted">粘贴免费 key（每行 <code>groq:gsk_xxx</code>，或直接粘 JSON 数组）。' +
      '只存在这个浏览器里 —— 不上传、不进备份、不进仓库；换设备用「导出」搬过去。' +
      '轮询顺序：池子 → 免 key 公共层 → 规则决策。</p>' +
      '<textarea class="input" id="poolText" rows="3" placeholder="groq:gsk_xxx&#10;gemini:AIza_xxx" ' +
      'style="margin-top:8px;font-family:var(--mono,monospace);font-size:12px"></textarea>' +
      (poolMsg ? '<p class="small" style="margin-top:6px;color:' + (poolErr ? 'var(--red)' : 'var(--accent)') + '">' +
        U.esc(poolMsg) + '</p>' : '') +
      '<div class="row wrap gap8" style="margin-top:8px">' +
      '<button class="btn btn-sm primary" data-act="poolSave">保存到本机</button>' +
      '<button class="btn btn-sm" data-act="poolImport">导入文件</button>' +
      '<button class="btn btn-sm" data-act="poolExport">导出</button>' +
      '<button class="btn btn-sm danger" data-act="poolClear">清空</button>' +
      '<input type="file" accept=".json,.txt,application/json,text/plain" data-input="poolFile" style="display:none">' +
      '</div>' +
      (APP.agent.poolStatus().length > 1 ? '<div class="divider"></div>' + APP.agent.poolStatus().map(function (x) {
        var tone = x.cool > 0 ? 'var(--accent)' : (x.fail > x.ok ? 'var(--red)' : 'var(--muted)');
        return '<div class="row between" style="margin-top:6px;font-size:12px">' +
          '<span><b>' + U.esc(x.p) + '</b> <span class="muted">' + U.esc(x.src) + ' ' + U.esc(x.masked) + '</span></span>' +
          '<span style="color:' + tone + '">' +
          (x.cool > 0 ? ('冷却 ' + Math.ceil(x.cool / 1000) + 's') : (x.err ? U.esc(x.err) : '可用')) +
          ' · ' + x.ok + '✓/' + x.fail + '✗</span></div>';
      }).join('') : '<p class="small muted" style="margin-top:8px">还没配 key（' + n + ' 个），问答走免 key 公共层（每 IP 每 45 秒一次）。</p>') +
      '</div>' +
      '<div class="section"><div class="section-head"><h2>模块</h2></div><div class="card">' +
      '<label class="row between" style="cursor:pointer"><span class="small">在导航里显示「教练」</span>' +
      '<input type="checkbox" data-input="toggleCoach" ' + (APP.store.settings().coach !== false ? 'checked' : '') +
      ' style="width:18px;height:18px"></label>' +
      '<p class="small muted" style="margin-top:6px">关掉后底部导航不显示教练，但直接访问 #/coach 仍可用。</p>' +
      '</div></div>';
  }

  /* ---------- 记忆 ---------- */
  function renderMem() {
    var facts = APP.agent.facts(), trace = APP.agent.trace();
    var factText = facts.slice(0, 8).map(function (f) { return f.k + '×' + f.n; }).join(' · ');
    return '<div class="card">' +
      '<p class="small muted">关注点（最多 20 条）+ 最近动作（最多 30 条），随进度存本机、一起进备份。</p>' +
      '<div class="divider"></div>' +
      '<p class="small" style="margin-top:6px">' + (U.esc(factText) || '还没有记录') + '</p>' +
      '<p class="small muted" style="margin-top:8px">最近动作：' +
      U.esc(trace.slice(0, 8).map(function (t) { return t.act; }).join(' → ') || '（无）') + '</p>' +
      '<div class="row wrap gap8" style="margin-top:10px">' +
      '<button class="btn btn-sm" data-act="agentForget">清空记忆</button></div>' +
      '</div>';
  }

  APP.views.coach = function () {
    var s = APP.session.coach || (APP.session.coach = {plan: null, offset: 0, busy: false});
    var tab = tabOf();
    var body = tab === 'ask' ? renderAsk(s) : (tab === 'cfg' ? renderCfg() : (tab === 'mem' ? renderMem() : renderPlan(s)));
    var chips = [['plan', '建议'], ['ask', '问一句'], ['mem', '记忆'], ['cfg', '配置']].map(function (x) {
      return '<button class="chip' + (tab === x[0] ? ' on' : '') + '" data-act="coachTab" data-v="' + x[0] + '">' +
        x[1] + '</button>';
    }).join('');

    return {
      html:
        '<div class="page-head"><div><h1>学习教练</h1>' +
        '<p class="muted">一个独立的模块：看状态 → 给建议 → 能问答 → 自己带配置。' +
        '上下文按三块预算裁好，词表不进上下文。</p></div></div>' +
        '<div class="chips" style="margin-bottom:12px">' + chips + '</div>' +
        body,

      after: function () {
        if (!APP.loader.allLoaded()) {
          APP.loader.load().then(function () { APP.render(); }).catch(function () {});
        }
        if (APP.agent.coolLeft() > 0) {
          var tick = setInterval(function () {
            var node = document.getElementById('qaCool');
            if (!node) { clearInterval(tick); return; }
            var left = APP.agent.coolLeft();
            if (left <= 0) { node.textContent = '可以再问了'; clearInterval(tick); return; }
            node.textContent = '冷却中：再等 ' + Math.ceil(left / 1000) + ' 秒';
          }, 1000);
        }
      }
    };
  };
})();
