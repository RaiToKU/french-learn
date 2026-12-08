/* 学习教练 —— Agent Chat 界面层
   左：会话列表　中：对话　右：上下文/设置（可折叠）
   引擎（会话存储/检索/流式/参数）都在 js/agent.js */
window.APP = window.APP || {};
(function () {
  var U = APP.util;

  /* ---------- 轻量 markdown（只做三种，不引依赖） ---------- */
  function md(s) {
    var out = U.esc(String(s || ''));
    out = out.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    /* 列表：连续 - 开头 */
    out = out.replace(/(?:^|\n)((?:[-*] .*(?:\n|$))+)/g, function (m, block) {
      var items = block.trim().split('\n').map(function (l) {
        return '<li>' + l.replace(/^[-*]\s*/, '') + '</li>';
      }).join('');
      return '\n<ul class="md-ul">' + items + '</ul>';
    });
    return out.replace(/\n/g, '<br>');
  }

  function timeStr(t) {
    var d = new Date(t), now = Date.now();
    var M = d.getMonth() + 1, D = d.getDate(), h = d.getHours(), m = ('0' + d.getMinutes()).slice(-2);
    if (now - t < 86400000) return h + ':' + m;
    return M + '/' + D;
  }

  /* ---------- 消息气泡 ---------- */
  function renderMsg(m, idx, total) {
    var mine = m.r === 'u';
    if (m.pending) {
      return '<div class="msg ' + (mine ? 'me' : 'ai') + '">' +
        '<div class="msg-head"><span class="who">' + (mine ? '你' : '教练') + '</span></div>' +
        '<div class="msg-body"><span class="typing"><i></i><i></i><i></i></span></div></div>';
    }
    /* 依据只挂在教练的回答下面（提问不该有依据） */
    var refs = (!mine && m.k && m.k.length)
      ? '<div class="msg-refs">依据 ' + m.k.length + ' 条：' +
        m.k.slice(0, 6).map(function (r) {
          return '<code>' + U.esc(String(r).slice(0, 22)) + '</code>';
        }).join(' ') + '</div>'
      : '';
    return '<div class="msg ' + (mine ? 'me' : 'ai') + '"' + (idx === total - 1 ? ' id="msgLast"' : '') + '>' +
      '<div class="msg-head"><span class="who">' + (mine ? '你' : '教练') + '</span>' +
      '<span class="msg-t">' + timeStr(m.t || Date.now()) + '</span>' +
      (m.via ? '<span class="msg-via">' + U.esc(m.via) + '</span>' : '') +
      '</div>' +
      '<div class="msg-body">' + md(m.c) + refs + '</div></div>';
  }

  /* ---------- 会话列表 ---------- */
  function renderSidebar(list, active) {
    return '<aside class="chat-side">' +
      '<div class="chat-side-head">' +
      '<button class="btn btn-sm primary wide" data-act="chatNew">+ 新会话</button>' +
      '<div class="chat-side-n">' + list.length + ' / 20</div>' +
      '</div>' +
      '<div class="chat-side-list">' +
      (list.length ? list.map(function (s) {
        return '<div class="chat-item' + (active && s.id === active.id ? ' on' : '') + '" data-act="chatOpen" data-v="' + s.id + '">' +
          '<div class="chat-item-t">' + U.esc(s.title || '未命名') + '</div>' +
          '<div class="chat-item-m">' + s.messages.length + ' 条 · ' + timeStr(s.updatedAt || s.createdAt) + '</div>' +
          '<button class="chat-del" data-act="chatDel" data-v="' + s.id + '" title="删除" aria-label="删除">×</button>' +
          '</div>';
      }).join('') : '<p class="small muted" style="padding:10px 4px">还没有会话，点上面新建。</p>') +
      '</div>' +
      '<div class="chat-side-foot">' +
      '<button class="btn btn-sm wide" data-act="chatCfgOpen">⚙ 设置</button>' +
      '</div></aside>';
  }

  /* ---------- 右侧上下文面板 ---------- */
  function renderPanel(active, cfg) {
    var s = APP.session.coachChat || {};
    var refs = s.lastRefs || [];
    var pool = APP.agent.readPool();
    var used = refs.reduce(function (n, r) { return n + String(r.text || '').length; }, 0);
    return '<aside class="chat-panel">' +
      '<div class="panel-sec"><h3>本次依据 <span class="muted">' + refs.length + ' 条</span></h3>' +
      (refs.length ? '<div class="ref-list">' + refs.map(function (r) {
        return '<div class="ref-item"><b>' + U.esc(String(r.w || r.text).slice(0, 18)) + '</b>' +
          '<span>' + U.esc(String(r.text).slice(0, 60)) + '</span></div>';
      }).join('') + '</div>' : '<p class="small muted">提问后这里会列出用到的词条/语法点。</p>') +
      '</div>' +
      '<div class="panel-sec"><h3>上下文用量</h3>' +
      '<div class="kv"><span>知识库注入</span><b>' + used + ' 字</b></div>' +
      '<div class="kv"><span>历史条数</span><b>' + cfg.history + '</b></div>' +
      '<div class="kv"><span>思考深度</span><b>' + (cfg.depth === 'fast' ? '快' : cfg.depth === 'deep' ? '深入' : '标准') + '</b></div>' +
      '<div class="kv"><span>知识库</span><b>' + (cfg.kb > 0 ? cfg.kb + ' 条' : '关') + '</b></div>' +
      '</div>' +
      '<div class="panel-sec"><h3>接口</h3>' +
      '<div class="kv"><span>key 池</span><b>' + (pool.length ? pool.length + ' 个' : '免 key 公共层') + '</b></div>' +
      '<div class="kv"><span>流式</span><b>' + (cfg.stream ? '开' : '关') + '</b></div>' +
      '</div></aside>';
  }

  /* ---------- 设置抽屉 ---------- */
  function renderSettings(cfg) {
    var provs = [['', '自动（池子顺序）'], ['groq', 'Groq'], ['gemini', 'Gemini'],
      ['openrouter', 'OpenRouter'], ['deepseek', 'DeepSeek'],
      ['siliconflow', 'SiliconFlow'], ['pollinations', 'Pollinations（免 key）']];
    var dep = [['fast', '快（≤120 字）'], ['std', '标准'], ['deep', '深入（先推理）']];
    var hist = [[6, '短 6 条'], [12, '中 12 条'], [24, '长 24 条']];
    var kb = [[0, '关'], [5, '5 条'], [8, '8 条'], [12, '12 条']];
    function opts(arr, cur) {
      return arr.map(function (x) {
        return '<option value="' + x[0] + '"' + (String(cur) === String(x[0]) ? ' selected' : '') + '>' + x[1] + '</option>';
      }).join('');
    }
    return '<div class="drawer-mask" data-act="chatCfgClose"></div>' +
      '<div class="drawer">' +
      '<div class="drawer-head"><b>设置</b><button class="iconbtn" data-act="chatCfgClose">×</button></div>' +
      '<div class="drawer-body">' +
      '<div class="panel-sec"><h3>接口</h3>' +
      '<label class="small">供应商</label>' +
      '<select class="input" data-input="cfgProvider">' + opts(provs, cfg.provider) + '</select>' +
      '<label class="small" style="margin-top:8px;display:block">模型（留空用该供应商默认）</label>' +
      '<input class="input" data-input="cfgModel" value="' + U.esc(cfg.model) + '" placeholder="例：llama-3.3-70b-versatile">' +
      '<p class="small muted" style="margin-top:8px">key 在下面的「key 池」里维护，只存本机。</p>' +
      '</div>' +
      '<div class="panel-sec"><h3>上下文</h3>' +
      '<label class="small">历史条数</label>' +
      '<select class="input" data-input="cfgHistory">' + opts(hist, cfg.history) + '</select>' +
      '<label class="small" style="margin-top:8px;display:block">知识库注入</label>' +
      '<select class="input" data-input="cfgKb">' + opts(kb, cfg.kb) + '</select>' +
      '<label class="row between" style="cursor:pointer;margin-top:10px"><span class="small">带上学习者画像</span>' +
      '<input type="checkbox" data-input="cfgProfile"' + (cfg.profile ? ' checked' : '') + ' style="width:18px;height:18px"></label>' +
      '</div>' +
      '<div class="panel-sec"><h3>思考深度</h3>' +
      '<select class="input" data-input="cfgDepth">' + opts(dep, cfg.depth) + '</select>' +
      '<label class="row between" style="cursor:pointer;margin-top:10px"><span class="small">流式输出</span>' +
      '<input type="checkbox" data-input="cfgStream"' + (cfg.stream ? ' checked' : '') + ' style="width:18px;height:18px"></label>' +
      '</div>' +
      '<div class="panel-sec"><h3>key 池（只存本机）</h3>' +
      '<textarea class="input" id="poolText" rows="3" placeholder="groq:gsk_xxx&#10;gemini:AIza_xxx" ' +
      'style="font-family:var(--mono,monospace);font-size:12px"></textarea>' +
      (APP.ui.poolMsg ? '<p class="small" style="margin-top:6px;color:' + (APP.ui.poolErr ? 'var(--red)' : 'var(--accent)') + '">' +
        U.esc(APP.ui.poolMsg) + '</p>' : '') +
      '<div class="row wrap gap8" style="margin-top:8px">' +
      '<button class="btn btn-sm primary" data-act="poolSave">保存</button>' +
      '<button class="btn btn-sm" data-act="poolImport">导入</button>' +
      '<button class="btn btn-sm" data-act="poolExport">导出</button>' +
      '<button class="btn btn-sm danger" data-act="poolClear">清空</button>' +
      '<input type="file" accept=".json,.txt,application/json,text/plain" data-input="poolFile" style="display:none">' +
      '</div>' +
      (APP.agent.poolStatus().filter(function (x) { return x.src !== 'public'; }).map(function (x) {
        return '<div class="kv" style="margin-top:6px"><span>' + U.esc(x.p) + ' ' + U.esc(x.masked) + '</span>' +
          '<b style="color:' + (x.cool > 0 ? 'var(--accent)' : 'var(--muted)') + '">' +
          (x.cool > 0 ? '冷却 ' + Math.ceil(x.cool / 1000) + 's' : x.ok + '✓/' + x.fail + '✗') + '</b></div>';
      }).join('') || '<p class="small muted" style="margin-top:6px">还没配 key，走免 key 公共层。</p>') +
      '</div>' +
      '<div class="panel-sec"><h3>系统提示词（只读）</h3>' +
      '<details><summary class="small" style="cursor:pointer;color:var(--muted)">展开看模型收到的约束</summary>' +
      '<pre class="prompt-pre">' + U.esc(APP.agent.systemPrompt(cfg)) + '</pre></details>' +
      '</div>' +
      '<div class="panel-sec"><h3>危险操作</h3>' +
      '<button class="btn btn-sm danger wide" data-act="chatClearAll">清空全部会话</button>' +
      '</div>' +
      '</div></div>';
  }

  /* ---------- 主视图 ---------- */
  APP.views.coach = function () {
    var cfg = APP.agent.chatCfg();
    var list = APP.agent.chatList();
    var active = APP.agent.chatActive();
    var st = APP.session.coachChat || (APP.session.coachChat = {});
    var msgs = active ? active.messages.slice() : [];
    if (st.pending) msgs = msgs.concat([{r: 'a', p: 1, pending: true}]);

    var head = '<div class="chat-head">' +
      '<div class="chat-head-l"><b>' + U.esc(active ? active.title : '新会话') + '</b>' +
      '<span class="muted small">' + (active ? active.messages.length + ' 条' : '还没开始') + '</span></div>' +
      '<div class="chat-head-r">' +
      '<span class="chip mini">' + U.esc(cfg.provider || '自动') + '</span>' +
      '<button class="iconbtn" data-act="chatCfgOpen" title="设置">⚙</button>' +
      '</div></div>';

    var body = msgs.length ? msgs.map(function (m, i) {
      return renderMsg(m, i, msgs.length);
    }).join('') : '<div class="chat-empty">' +
      '<div class="chat-empty-ico">✦</div>' +
      '<h2>问点法语的事</h2>' +
      '<p class="muted">语法、词义、搭配、变位都能问。回答会从本地词库检索相关条目作为依据。</p>' +
      '<div class="chat-sugs">' +
      ['penser à 和 penser de 有什么区别？', '虚拟式和直陈式怎么选？',
        'aller 的现在时怎么变位？', '「虽然」用法语怎么说，有几种说法？'].map(function (q) {
        return '<button class="chip" data-act="chatSug" data-v="' + U.esc(q) + '">' + U.esc(q) + '</button>';
      }).join('') + '</div></div>';

    var composer = '<div class="composer">' +
      '<textarea class="input" id="chatInput" rows="1" placeholder="问点法语的事…（Enter 发送 / Shift+Enter 换行）"' +
      (st.pending ? ' disabled' : '') + '>' + U.esc(st.draft || '') + '</textarea>' +
      (st.pending
        ? '<button class="btn btn-sm" data-act="chatStop">停止</button>'
        : '<button class="btn primary" data-act="chatSend" title="发送">↑</button>') +
      '</div>' +
      (st.err ? '<p class="small" style="color:var(--red);margin-top:6px">' + U.esc(st.err) + '</p>' : '');

    return {
      html:
        '<div class="chat-wrap">' +
        renderSidebar(list, active) +
        '<main class="chat-main">' + head +
        '<div class="chat-body" id="chatBody">' + body + '</div>' +
        composer + '</main>' +
        (st.panel === false ? '' : renderPanel(active, cfg)) +
        (st.drawer ? renderSettings(cfg) : '') +
        '</div>',
      after: function () {
        /* 两帧后再落底：字体/图片尺寸确定前 scrollHeight 会偏小 */
        var el = document.getElementById('chatBody');
        if (el) {
          el.scrollTop = el.scrollHeight;
          requestAnimationFrame(function () { el.scrollTop = el.scrollHeight; });
        }
        if (!APP.loader.allLoaded()) {
          APP.loader.load().then(function () { APP.render(); }).catch(function () {});
        }
      }
    };
  };
})();
