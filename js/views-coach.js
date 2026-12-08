/* 学习教练视图 —— 只负责界面，决策/检索/记忆/池子都在 js/agent.js（引擎层）
   配置不在这里：key 池在「我的 → 设置」里维护。 */
window.APP = window.APP || {};
(function () {
  var U = APP.util;

  APP.views.coach = function () {
    var st = APP.store.stats();
    var s = APP.session.coach || (APP.session.coach = {plan: null, offset: 0, busy: false});
    var qa = s.qa || {};
    var ctx = APP.agent.context('');
    if (!s.plan) {
      s.plan = APP.agent.validate(APP.agent.rulePlan(ctx, 0));
      s.plan.ctxChars = ctx.chars;
    }
    var p = s.plan;
    var mode = APP.agent.mode();
    var modeText = mode === 'llm'
      ? (APP.agent.poolReady() ? APP.agent.readPool().length + ' 个 key 轮流用（失败会降级）' : '手填 key')
      : '免 key 公共层（只在提问时联网）';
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
        '<p class="muted">看你的状态 → 挑一件事让你做。决策前先把上下文按预算裁好，当前：' +
        U.esc(modeText) + '</p></div></div>' +

        '<div class="card"><div class="row between" style="margin-bottom:6px">' +
        '<b style="font-size:13px">今天建议</b><span class="muted small">' + U.esc(p.src || '') + '</span></div>' +
        '<p style="font-size:15px;margin:4px 0 2px"><b>' + U.esc(p.why || '做点练习') + '</b></p>' +
        '<p class="small muted">动作：' + U.esc(p.act) + (p.args && p.args.kind ? ' · ' + U.esc(p.args.kind) : '') + '</p>' +
        '<div class="row wrap gap8" style="margin-top:10px">' +
        '<button class="btn primary" data-act="agentGo">就这个，开始</button>' +
        '<button class="btn" data-act="agentNext" ' + (s.busy ? 'disabled' : '') + '>换一个建议</button>' +
        '</div></div>' +

        '<div class="section"><div class="section-head"><h2>问一句</h2>' +
        '<span class="muted small">语法 · 词义 · 搭配</span></div><div class="card">' +
        '<p class="small muted">回答会带上你的学习状态和相关词条；问过的题本地缓存，不重复花额度。</p>' +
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
        '</div></div>' +

        '<div class="section"><div class="section-head"><h2>上下文用量</h2>' +
        '<span class="muted small">决策器看到的就是这三块</span></div><div class="card">' +
        bar('状态摘要', ctx.parts.state.length, APP.agent.budget.state) +
        bar('记忆（关注点 + 最近动作）', ctx.parts.memory.length, APP.agent.budget.memory) +
        bar('本地检索（只喂命中的几条）', ctx.parts.retrieval.length, APP.agent.budget.retrieval) +
        '<p class="small muted" style="margin-top:10px">合计 ' + ctx.chars + ' 字 · 已载入 ' +
        APP.catalog.all.length + ' 条语料没有进上下文，只按关键词取前几条</p>' +
        '</div></div>' +

        '<div class="section"><div class="section-head"><h2>它记住了什么</h2>' +
        '<span class="muted small">' + APP.agent.facts().length + ' 条</span></div><div class="card">' +
        '<p class="small">' + U.esc(factText) + '</p>' +
        '<p class="small muted" style="margin-top:6px">最近动作：' +
        U.esc(APP.agent.trace().slice(0, 5).map(function (t) { return t.act; }).join(' → ') || '（无）') + '</p>' +
        '<div class="row wrap gap8" style="margin-top:10px">' +
        '<button class="btn btn-sm" data-act="agentForget">清空记忆</button></div></div></div>' +

        '<p class="muted small center" style="margin-top:14px">状态：到期 ' + st.due + ' 张 · 掌握 ' +
        st.learned + ' · 连续 ' + st.streak + ' 天 · ' +
        '<a href="#/me" style="color:inherit;text-decoration:underline">配置在「我的 → 设置」</a></p>',

      /* 检索只能看到「已载入」的级别：进页面后台补齐 */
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
