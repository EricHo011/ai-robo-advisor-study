/* AI 理財機器人 2 × 2 實驗網頁（單頁式）
 * 流程：重複填答檢查 → 知情同意 →（可選）投資經驗篩選 → 分組 → 共同情境 → 確認投入
 *       → 六回合逐月投資模擬（每回合鎖定 5 秒；v1.3.0 起為券商 App 外觀、市場快訊、AI 顧問推播）→ 半年度績效報告（10 秒閱讀鎖定）
 *       → 問卷第一至第五部分（v1.4.0：MC1＋信任 → 配置意願 → 歸因 → 操弄檢定 → 背景）→ 送出 → 實驗結束說明
 */
(function () {
  'use strict';
  var CFG = window.EXP_CONFIG;
  var T = window.THESIS;
  var APP_VERSION = '1.7.0';
  var NROUNDS = 6;
  var LS_DONE = 'aiexp_completed_v1';
  var LS_PENDING = 'aiexp_pending_submission_v1';
  var SS_STATE = 'aiexp_state_v1';

  var GROUPS = {
    1: { outcome: 'gain', transparency: 'high' },
    2: { outcome: 'gain', transparency: 'low' },
    3: { outcome: 'loss', transparency: 'high' },
    4: { outcome: 'loss', transparency: 'low' }
  };
  // v1.6.0：依 8 題 KYC 結果（保守／穩健／積極）給不同的基金組合；各組逐月盈虧路徑不受風險屬性影響
  var SLEEVES = ['股票型基金', '債券型基金', '貨幣市場基金'];
  function riskType() { return (state.kyc && state.kyc.type) || '穩健'; }
  function typedAlloc() {
    var rt = (T.game.risk_types || {})[riskType()] || { alloc: [55, 40, 5] };
    return SLEEVES.map(function (n, i) { return [n, rt.alloc[i]]; });
  }
  // 文案中「穩健型、55/40/5、8.2%」等為穩健型版本，依受試者風險屬性換成對應數字（四組換法相同）
  function P(text) {
    var t = riskType(), rt = (T.game.risk_types || {})[t];
    if (!rt || t === '穩健') return text;
    var a = rt.alloc;
    return String(text)
      .replace(/55\/40\/5/g, a.join('/'))
      .replace(/股票型基金 55%、債券型基金 40%、貨幣市場基金 5%/g, '股票型基金 ' + a[0] + '%、債券型基金 ' + a[1] + '%、貨幣市場基金 ' + a[2] + '%')
      .replace(/8\.2%/g, rt.vol)
      .replace(/穩健/g, t);
  }
  function roundAllocation(g, n) { return typedAlloc(); }
  function fundInfo(key) {
    var f = (T.game.funds || []).filter(function (x) { return x.key === key; })[0] || {};
    var live = state.fundLive && state.fundLive.funds && state.fundLive.funds[key];
    var o = {}; Object.keys(f).forEach(function (k) { o[k] = f[k]; });
    if (live && live.nav) { o.nav = Number(live.nav); o.nav_date = live.date || o.nav_date; o.live = true; }
    return o;
  }
  function portfolio() { return ((T.game.portfolios || {})[riskType()] || []).map(function (p) { var f = fundInfo(p[0]); f.weight = p[1]; return f; }); }
  function fmtNav(f) { return (f.nav != null ? Number(f.nav).toFixed(2) : '—') + ' ' + (f.ccy || '') + '（' + (f.nav_date || '') + '）'; }

  var PART_ORDER = ['第一部分', '第二部分', '第三部分', '第四部分', '第五部分'];
  var NPARTS = PART_ORDER.length;
  // 結果歸因題（7 點兩極量表）兩端標示，取自題目中（1）（7）前之描述
  var BIPOLAR_ENDS = { AR1: ['AI 系統本身的決策', '外部市場環境'], AR2: ['暫時的', '會持續存在'], AR3: ['AI 系統無法控制', '可以控制'] };
  var LIKERT_LABELS = ['非常不同意', '不同意', '普通', '同意', '非常同意'];

  var params = new URLSearchParams(location.search);
  var IS_TEST = params.get('test') === '1';
  var FORCE_GROUP = IS_TEST && /^[1-4]$/.test(params.get('group') || '') ? Number(params.get('group')) : null;
  var DEMO = !CFG.GAS_URL;

  var app = document.getElementById('app');
  var state = loadState() || newState();

  // ---------- 狀態 ----------
  function newState() {
    return { sid: uuid(), step: 'start', answers: {}, t: {}, hiddenMs: 0, gameHiddenMs: 0, partTimes: {}, roundTimes: {}, round: 0 };
  }
  function saveState() { try { sessionStorage.setItem(SS_STATE, JSON.stringify(state)); } catch (e) {} }
  function loadState() {
    try {
      var s = JSON.parse(sessionStorage.getItem(SS_STATE) || 'null');
      return s && s.sid ? s : null;
    } catch (e) { return null; }
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function now() { return Date.now(); }
  function iso(ms) { return ms ? new Date(ms).toISOString() : ''; }
  function secs(a, b) { return (a && b) ? Math.round((b - a) / 10) / 100 : ''; }

  // ---------- 小工具 ----------
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k.indexOf('on') === 0) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function render(nodes) {
    app.innerHTML = '';
    if (IS_TEST || DEMO) {
      app.appendChild(el('div', { class: 'badge' }, [
        (IS_TEST ? '測試模式（資料寫入測試工作表）' : '') + (IS_TEST && DEMO ? '｜' : '') +
        (DEMO ? '示範模式：尚未設定 Apps Script 網址，資料不會被儲存' : '') +
        (state.group ? '｜組別 ' + state.group : '')
      ]));
    }
    nodes.forEach(function (n) { app.appendChild(n); });
    window.scrollTo(0, 0);
  }
  function go(step) { state.step = step; saveState(); route(); }

  // ---------- 網路 ----------
  function withTimeout(p, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('timeout')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  function gasGet(q) {
    var url = CFG.GAS_URL + (CFG.GAS_URL.indexOf('?') >= 0 ? '&' : '?') + new URLSearchParams(q).toString();
    return withTimeout(fetch(url, { method: 'GET', redirect: 'follow' }), CFG.REQUEST_TIMEOUT_MS)
      .then(function (r) { return r.json(); });
  }
  function gasPost(obj) {
    // text/plain 可避免瀏覽器的 CORS 預檢，Apps Script 以 e.postData.contents 讀取
    return withTimeout(fetch(CFG.GAS_URL, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(obj)
    }), CFG.REQUEST_TIMEOUT_MS).then(function (r) { return r.json(); });
  }

  // ---------- 分組 ----------
  function randomGroup() {
    var b = new Uint32Array(1); crypto.getRandomValues(b); return (b[0] % 4) + 1;
  }
  function assignGroup() {
    if (FORCE_GROUP) return Promise.resolve({ group: FORCE_GROUP, method: 'test_forced' });
    if (DEMO) return Promise.resolve({ group: randomGroup(), method: 'demo_random' });
    var mode = CFG.ASSIGNMENT_MODE === 'random' ? 'random' : 'balanced';
    // v1.3.1：分組改走 POST（部分手機瀏覽器的 GET 呼叫到不了 Apps Script）
    return gasPost({ action: 'assign', sid: state.sid, mode: mode, test: IS_TEST ? '1' : '0' })
      .then(function (r) {
        if (r && r.ok && GROUPS[r.group_id]) return { group: r.group_id, method: r.method || mode };
        throw new Error('bad response');
      })
      .catch(function () { return { group: randomGroup(), method: 'client_random_fallback' }; });
  }

  // ---------- 路由 ----------
  function route() {
    switch (state.step) {
      case 'start': return pageStart();
      case 'dup': return pageDuplicate();
      case 'consent': return pageConsent();
      case 'screen': return pageScreen();
      case 'screen_out': return pageScreenOut();
      case 'assigning': return pageAssigning();
      case 'pretest': return pagePretest();
      case 'scenario': return pageScenario();
      case 'kyc': return pageKyc();
      case 'invest': return pageInvest();
      case 'round': return pageRound();
      case 'report': return pageReport();
      case 'q1': case 'q2': case 'q3': case 'q4': case 'q5': return pageQuestions(Number(state.step[1]));
      case 'submit': return pageSubmit();
      case 'debrief': return pageDebrief();
      default: state = newState(); return pageStart();
    }
  }

  function pageStart() {
    retryPendingSilently();
    var done = null;
    try { done = localStorage.getItem(LS_DONE); } catch (e) {}
    if (done && !IS_TEST && CFG.DUPLICATE_CHECK !== 'off') { state.priorFlag = 1; go('dup'); return; }
    go('consent');
  }

  function pageDuplicate() {
    var block = CFG.DUPLICATE_CHECK === 'block';
    render([el('section', { class: 'card' }, [
      el('h1', { text: '此裝置已完成過本研究' }),
      el('p', { text: block
        ? '系統偵測到此裝置先前已完成本研究的填答。為避免重複作答，同一裝置僅能填答一次，感謝您的參與！'
        : '系統偵測到此裝置先前已完成本研究的填答。每位參與者請只填答一次；若您是與他人共用此裝置、且尚未參與過本研究，可點選下方按鈕繼續。' }),
      block ? null : el('button', { class: 'btn', text: '我未參與過，繼續', onclick: function () { go('consent'); } })
    ])]);
  }

  function consentParagraph(text) {
    var html = esc(text);
    Object.keys(CFG.CONSENT_FILL || {}).forEach(function (k) {
      var v = CFG.CONSENT_FILL[k];
      var target = esc(k);
      if (v) html = html.split(target).join(esc(v));
    });
    html = html.replace(/【[^】]*請填入[^】]*】/g, function (m) { return '<mark class="todo">' + m + '</mark>'; });
    return el('p', { html: html });
  }

  function pageConsent() {
    var cb = el('input', { type: 'checkbox', id: 'agree' });
    var btn = el('button', { class: 'btn', text: '開始實驗', disabled: 'disabled' });
    cb.addEventListener('change', function () { btn.disabled = !cb.checked; });
    btn.addEventListener('click', function () {
      if (!cb.checked) return;
      state.t.consent = now();
      go(CFG.SCREEN_REQUIRE_INVESTMENT_EXPERIENCE ? 'screen' : 'assigning');
    });
    render([el('section', { class: 'card' }, [
      el('h1', { text: '研究說明與受試者知情同意書' })
    ].concat(T.consent.map(consentParagraph)).concat([
      el('label', { class: 'agree', for: 'agree' }, [cb, el('span', { text: '我已閱讀並同意參與' })]),
      btn
    ]))]);
  }

  function pageScreen() {
    var d3 = T.items.filter(function (i) { return i.id === 'D3'; })[0];
    var q = parseItem(d3);
    var block = questionBlock(q, 'screen_D3');
    var msg = el('p', { class: 'err', role: 'alert' });
    render([el('section', { class: 'card' }, [
      el('h1', { text: '開始前的一個問題' }), block, msg,
      el('button', { class: 'btn', text: '下一頁', onclick: function () {
        var v = state.answers.screen_D3;
        if (!v) { msg.textContent = '請先回答本題。'; block.classList.add('missing'); return; }
        state.screened = v === 1 ? 'out' : 'in';
        go(v === 1 ? 'screen_out' : 'assigning');
      } })
    ])]);
  }

  function pageScreenOut() {
    if (!state.screenSent) {
      state.screenSent = true; saveState();
      sendPayload(buildPayload('screened_out')).catch(function () {});
    }
    render([el('section', { class: 'card' }, [el('h1', { text: '謝謝您' }), el('p', { text: CFG.SCREEN_OUT_MESSAGE })])]);
  }

  function pageAssigning() {
    render([el('section', { class: 'card center' }, [el('p', { text: '系統準備中，請稍候…' }), el('div', { class: 'spinner' })])]);
    if (state.group) { go('pretest'); return; }
    assignGroup().then(function (r) {
      state.group = r.group; state.assignMethod = r.method; state.t.assigned = now();
      go('pretest');
    });
  }

  // v1.7.0：前測（AI 理財信任傾向 3 題，於看到任何情境前作答；四組相同）
  function pagePretest() {
    var P0 = T.pretest;
    if (!state.t.ptStart) { state.t.ptStart = now(); saveState(); }
    var qs = P0.items.map(parseItem);
    var msg = el('p', { class: 'err', role: 'alert' });
    render([el('section', { class: 'card' }, [el('h1', { text: P0.title }), el('p', { class: 'note', text: P0.intro })]
      .concat(qs.map(function (q) { return questionBlock(q); })).concat([msg,
      el('button', { class: 'btn', text: '下一頁', onclick: function () {
        var missing = qs.filter(function (q) { return state.answers[q.id] == null; });
        if (missing.length) {
          missing.forEach(function (q) { document.getElementById('q_' + q.id).classList.add('missing'); });
          msg.textContent = '尚有 ' + missing.length + ' 題未作答，請完成後再繼續。'; return;
        }
        state.t.ptEnd = now(); go('scenario');
      } })]))]);
  }

  function pageScenario() {
    render([el('section', { class: 'card' }, [
      el('h1', { text: '情境說明' }),
      el('p', { class: 'lead', text: T.scenario }),
      el('button', { class: 'btn', text: '開啟 App', onclick: function () { go('kyc'); } })
    ])]);
  }

  // ---------- 逐月投資模擬（六回合，v1.3.0 券商 App 外觀） ----------
  function fmtNT(n) { return 'NT$ ' + Math.abs(n).toLocaleString('en-US'); }
  function pct(x) { return (x > 0 ? '+' : x < 0 ? '-' : '') + Math.abs(x).toFixed(1) + '%'; }
  function reduceMotion() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  // 日期：以受試者按下「確認投入」當天為期初，第 n 個月 = 期初 + n 個月（時間快轉）
  function monthDate(n) {
    var d = new Date(state.t.investConfirm || now());
    var day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return d;
  }
  function fmtDate(d) { return d.getFullYear() + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + ('0' + d.getDate()).slice(-2); }
  function appShell(sub, rows, opts) {
    opts = opts || {};
    var G = T.game;
    var kids = [
      el('div', { class: 'status-bar', 'aria-hidden': 'true' }, [el('span', { text: '09:30' }), el('span', { class: 'sb-right' }, [
        el('span', { class: 'sb-sig' }, [el('i'), el('i'), el('i'), el('i')]), el('span', { text: '5G' }), el('span', { class: 'sb-bat' })])]),
      el('div', { class: 'app-bar' }, [el('div', { class: 'app-logo', text: '智' }), el('div', { class: 'app-title' }, [
        el('div', { class: 'app-name', text: opts.title || '智富 AI 理財機器人' }), el('div', { class: 'app-sub', text: sub })]),
        opts.date ? el('div', { class: 'app-date', text: opts.date }) : null]),
      opts.account === false ? null : el('div', { class: 'acct' }, [el('span', { text: P(G.account_name) }), el('span', { class: 'acct-no', text: G.account_no })])
    ];
    if (opts.push) kids.push(opts.push);
    kids.push(el('div', { class: 'app-body' }, rows));
    kids.push(el('div', { class: 'tab-bar', 'aria-hidden': 'true' }, ['首頁', '資產', '市場', 'AI 顧問', '我的'].map(function (t, i) {
      return el('span', { class: 'tab' + (i === (opts.tab == null ? 1 : opts.tab) ? ' on' : ''), text: t });
    })));
    return el('div', { class: 'phone' }, kids);
  }
  function lockedButton(startMs, lockSec, label, onGo) {
    var btn = el('button', { class: 'btn', disabled: 'disabled' });
    function tick() {
      var left = Math.ceil(lockSec - (now() - startMs) / 1000);
      if (left > 0) { btn.disabled = true; btn.textContent = label + '（' + left + ' 秒）'; }
      else { btn.disabled = false; btn.textContent = label; clearInterval(timerHandle); }
    }
    btn.addEventListener('click', function () { if (!btn.disabled) { clearInterval(timerHandle); onGo(); } });
    clearInterval(timerHandle); tick(); timerHandle = setInterval(tick, 250);
    return btn;
  }

  // ---------- v1.6.0：KYC 風險屬性評估（8 題，四組相同） ----------
  function fetchFunds() {
    if (DEMO || state.fundLive || fetchFunds.busy) return;
    fetchFunds.busy = true;
    gasPost({ action: 'funds' }).then(function (r) {
      if (r && r.ok && r.funds && Object.keys(r.funds).length) { state.fundLive = { funds: r.funds, updated_at: r.updated_at || '', source: r.source || '' }; saveState(); }
    }).catch(function () {}).then(function () { fetchFunds.busy = false; });
  }
  function pageKyc() {
    var K = T.kyc; fetchFunds();
    if (!state.t.kycStart) { state.t.kycStart = now(); saveState(); }
    var ans = (state.kyc && state.kyc.answers) || {};
    var msg = el('p', { class: 'err', role: 'alert' });
    var boxes = K.items.map(function (it, qi) {
      var list = el('div', { class: 'choices' });
      it.options.forEach(function (o, idx) {
        var v = idx + 1, id = it.id + '_' + v;
        var inp = el('input', { type: 'radio', name: it.id, id: id, value: v });
        if (ans[it.id] === v) inp.checked = true;
        var lab = el('label', { for: id, class: 'ch' + (ans[it.id] === v ? ' on' : '') }, [inp, el('span', { text: o })]);
        inp.addEventListener('change', function () {
          ans[it.id] = v; state.kyc = { answers: ans }; saveState();
          Array.prototype.forEach.call(list.querySelectorAll('label'), function (l) { l.classList.remove('on'); });
          lab.classList.add('on');
        });
        list.appendChild(lab);
      });
      return el('fieldset', { class: 'q', id: 'q_' + it.id }, [el('legend', { text: (qi + 1) + '. ' + it.text }), list]);
    });
    render([
      el('section', { class: 'card' }, [el('h1', { text: K.title }), el('p', { class: 'note', text: K.intro })].concat(boxes).concat([msg,
        el('button', { class: 'btn', text: '送出評估', onclick: function () {
          var missing = K.items.filter(function (it) { return !ans[it.id]; });
          boxes.forEach(function (b, i) { b.classList.toggle('missing', !ans[K.items[i].id]); });
          if (missing.length) { msg.textContent = '尚有 ' + missing.length + ' 題未作答，請完成後再繼續。'; return; }
          var score = K.items.reduce(function (sum, it) { return sum + ans[it.id]; }, 0), type = '穩健';
          Object.keys(K.cutoffs).forEach(function (k) { if (score >= K.cutoffs[k][0] && score <= K.cutoffs[k][1]) type = k; });
          state.kyc = { answers: ans, score: score, type: type }; state.t.kycEnd = now(); go('invest');
        } })]))
    ]);
  }

  // v1.5.0：參考國內銀行機器人理財常見流程，改為「3 步設定」畫面（四組完全相同；不顯示配置權重與費率，
  // 因為那兩項屬於高透明組的揭露內容）
  function setupStep(no, title, rows) {
    return el('div', { class: 'row step' }, [
      el('div', { class: 'step-head' }, [el('span', { class: 'step-no', text: String(no) }), el('span', { class: 'step-title', text: title }), el('span', { class: 'step-ok', text: '已完成' })])
    ].concat(rows));
  }
  function kv(k, v) { return el('div', { class: 'kv' }, [el('span', { class: 'kv-k', text: k }), el('span', { class: 'kv-v', text: v })]); }
  function pageInvest() {
    var S = T.game.setup || {};
    render([
      el('section', { class: 'card' }, [el('p', { class: 'note', text: '請確認下方 3 步設定內容後，按下「確認投入」。' })]),
      appShell('機器人理財｜簡單 3 步設定', [
        setupStep(1, '設定投資目標', [kv('投資目標', S.goal || '資產增值'), kv('投資期間', S.horizon || '中長期')]),
        setupStep(2, '確認風險屬性', [kv('風險屬性', riskType() + '型（' + ((state.kyc && state.kyc.score) || '') + ' 分）'), kv('評估依據', S.risk_basis || '風險屬性評估')]),
        setupStep(3, '確認投資方案', [kv('投資方案', P(S.plan || '智富 AI 穩健型組合')), kv('方案特色', S.feature || 'AI 每日監控，自動配置管理'),
          el('div', { class: 'row-label', text: 'AI 建議基金（' + portfolio().length + ' 檔）' }),
          el('ul', { class: 'fund-list' }, portfolio().map(function (f) {
            return el('li', {}, [el('div', { class: 'fund-name', text: f.name }), el('div', { class: 'fund-meta', text: f.category + '｜' + f.rr + '｜最新淨值 ' + fmtNav(f) })]);
          })),
          kv('投資方式', '單筆投入'), el('div', { class: 'big' }, [el('span', { class: 'amount', text: fmtNT(100000) })]),
          kv('交易日期', '今天 ' + fmtDate(new Date(now())))])
      ], { tab: 1 }),
      el('div', { class: 'report-foot' }, [el('button', { class: 'btn', text: '確認投入 NT$ 100,000', onclick: function () {
        state.t.investConfirm = now(); state.t.gameStart = state.t.investConfirm; state.round = 1; go('round');
      } })])
    ]);
  }

  function lineChart(bal, n, animate) {
    // 兩組使用相同座標軸（NT$ 86,000–114,000），僅畫到目前月份；每段依該月漲跌著色（台灣慣例：紅漲綠跌）
    var svgNS = 'http://www.w3.org/2000/svg', W = 320, H = 150, L = 8, R = 8, Tp = 14, B = 22;
    var lo = 86000, hi = 114000;
    function X(i) { return L + i * (W - L - R) / NROUNDS; }
    function Y(v) { return Tp + (hi - v) * (H - Tp - B) / (hi - lo); }
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'line-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '帳戶餘額走勢：' + bal.slice(0, n + 1).map(function (v, i) { return (i === 0 ? '期初 ' : '第 ' + i + ' 個月 ') + v.toLocaleString('en-US'); }).join('，'));
    function add(tag, attrs, text) {
      var e = document.createElementNS(svgNS, tag);
      Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
      if (text != null) e.textContent = text; svg.appendChild(e); return e;
    }
    add('line', { x1: L, x2: W - R, y1: Y(100000), y2: Y(100000), class: 'base' });
    add('text', { x: W - R, y: Y(100000) - 4, 'text-anchor': 'end', class: 'lc-lab' }, '期初 100,000');
    for (var i = 0; i <= NROUNDS; i++) {
      add('text', { x: X(i), y: H - 6, 'text-anchor': 'middle', class: 'lc-lab' + (i === n ? ' cur' : '') }, i === 0 ? '期初' : (monthDate(i).getMonth() + 1) + '月');
    }
    for (var k = 1; k <= n; k++) {
      var x1 = X(k - 1), y1 = Y(bal[k - 1]), x2 = X(k), y2 = Y(bal[k]);
      var dir = bal[k] >= bal[k - 1] ? 'up' : 'down';
      var seg = add('line', { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), class: 'lc-seg ' + dir + (k === n && animate ? ' grow' : '') });
      if (k === n && animate) {
        var len = Math.sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1)).toFixed(1);
        seg.setAttribute('style', 'stroke-dasharray:' + len + ';stroke-dashoffset:' + len);
      }
    }
    bal.slice(0, n + 1).forEach(function (v, j) {
      var dir = j === 0 ? 'flat' : (v >= bal[j - 1] ? 'up' : 'down');
      add('circle', { cx: X(j), cy: Y(v), r: j === n ? 4.5 : 3, class: 'lc-dot ' + dir + (j === n && animate ? ' pop' : '') });
    });
    return el('div', { class: 'lc-wrap' }, [svg]);
  }

  // 金額由上月數字跳動到本月數字
  function countTo(node, from, to, ms) {
    var raf = window.requestAnimationFrame;
    if (!raf || reduceMotion() || from === to) { node.textContent = fmtNT(to); return; }
    var t0 = null;
    node.textContent = fmtNT(from);
    function step(ts) {
      if (t0 == null) t0 = ts;
      var p = Math.min(1, (ts - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      node.textContent = fmtNT(Math.round(from + (to - from) * e));
      if (p < 1) raf(step); else node.textContent = fmtNT(to);
    }
    raf(step);
  }

  function pageRound() {
    var n = state.round || 1, g = state.group, info = GROUPS[g], G = T.game;
    var bal = G.balances[info.outcome];
    var rt = state.roundTimes || (state.roundTimes = {});
    var firstView = !rt['r' + n + '_start'];
    if (firstView) { rt['r' + n + '_start'] = now(); saveState(); }
    var animate = firstView && !reduceMotion();
    var delta = bal[n] - bal[n - 1], cum = bal[n] - 100000;
    var dUp = delta >= 0, cUp = cum >= 0;
    var high = info.transparency === 'high';
    var dateStr = fmtDate(monthDate(n));

    // 1) 我的投資組合總覽（v1.5.0 銀行 App 版面；資訊與 v1.4 相同：總資產、本月損益、累積報酬、期初投入）
    var amount = el('span', { class: 'amount', text: fmtNT(bal[n]) });
    var hero = el('div', { class: 'row hero' }, [
      el('div', { class: 'row-label', text: '投資組合目前總資產（參考市值）' }),
      el('div', { class: 'hero-line' }, [amount]),
      el('div', { class: 'sum-grid' }, [
        el('div', { class: 'sum' }, [el('span', { class: 'sum-k', text: '投入本金' }), el('b', { text: fmtNT(100000) })]),
        el('div', { class: 'sum' }, [el('span', { class: 'sum-k', text: '本月損益' }),
          el('b', { class: (dUp ? 'up' : 'down') + (animate ? ' fade' : ''), text: (dUp ? '▲ +' : '▼ -') + fmtNT(delta) + '（' + pct(delta / bal[n - 1] * 100) + '）' })]),
        el('div', { class: 'sum' }, [el('span', { class: 'sum-k', text: '累積損益' }),
          el('b', { class: cUp ? 'up' : 'down', text: (cUp ? '+' : '-') + fmtNT(cum) })]),
        el('div', { class: 'sum' }, [el('span', { class: 'sum-k', text: '累積報酬率' }),
          el('b', { class: cUp ? 'up' : 'down', text: (cUp ? '▲ ' : '▼ ') + pct(cum / 1000) })])
      ])
    ]);
    var rows = [hero, el('div', { class: 'row' }, [el('div', { class: 'row-label', text: '參考市值走勢' }), lineChart(bal, n, animate)])];

    // 2) 市場快訊（獲利組與虧損組句型相同、方向相反；是否給低透明組看由設定決定）
    var showNews = high || CFG.NEWS_FOR_LOW_TRANSPARENCY !== false;
    if (showNews && G.news) {
      rows.push(el('div', { class: 'row news' }, [
        el('div', { class: 'news-head' }, [el('span', { class: 'news-tag', text: G.news_source || '市場快訊' }), el('span', { class: 'news-date', text: dateStr })]),
        el('p', { class: 'news-title', text: G.news[info.outcome][n - 1] })]));
    }

    // 3) AI 顧問訊息（對話框）；內容與 v1.2.0 相同，只改呈現方式
    var msgs = high ? ['本月決策：' + G.decision[n - 1] + '。', P(G.notes[info.outcome][n - 1])] : [G.low_text.replace(/^系統運作說明：/, '')];
    var chat = el('div', { class: 'row chat', id: 'ai-chat' }, [
      el('div', { class: 'chat-head' }, [el('span', { class: 'chat-ava', text: 'AI' }), el('span', { text: 'AI 理財顧問' }), el('span', { class: 'news-date', text: dateStr })]),
      el('div', { class: 'row-label sr', text: high ? 'AI 本月決策' : '系統運作說明' })
    ].concat(msgs.map(function (m, i) { return el('div', { class: 'bubble' + (high && i === 0 ? ' decision' : '') + (animate ? ' fade d' + (i + 1) : ''), text: m }); })));
    rows.push(chat);

    var adjust = high && G.decision[n - 1] === '再平衡';
    if (adjust) {
      // v1.5.0：高透明組再平衡當月另以「投資組合調整通知」呈現（銀行機器人理財常見做法）；內容即本月 AI 說明與調整後權重
      rows.splice(rows.length - 1, 0, el('div', { class: 'row notice' }, [
        el('div', { class: 'notice-head' }, [el('span', { class: 'notice-tag', text: '調整通知' }), el('span', { class: 'news-date', text: dateStr })]),
        el('p', { class: 'notice-title', text: '投資組合調整通知：本月已完成自動再平衡' }),
        el('p', { text: '調整後配置：' + roundAllocation(g, n).map(function (a) { return a[0] + ' ' + a[1] + '%'; }).join('、') + '。' })]));
    }
    if (high) {
      rows.push(el('div', { class: 'row' }, [el('div', { class: 'row-label', text: P('同類型穩健股債平衡基準') }),
        el('p', { text: '累積報酬率 ' + G.benchmark_cum[info.outcome][n - 1] + '（本組合 ' + pct(cum / 1000) + '）' })]));
      var alloc = roundAllocation(g, n);
      rows.push(el('div', { class: 'row' }, [el('div', { class: 'row-label', text: '目前資產配置權重' }),
        el('p', { text: alloc.map(function (a) { return a[0] + ' ' + a[1] + '%'; }).join('、') + '。' }), pieChart(alloc, 'gamePieInteractions')]));
      // v1.6.0：高透明組另列持有基金明細（權重、風險等級、經理費、最新淨值、今年以來報酬）
      rows.push(el('div', { class: 'row' }, [el('div', { class: 'row-label', text: '持有基金明細' }),
        el('table', { class: 'fund-table' }, [el('thead', {}, [el('tr', {}, ['基金', '權重', '等級', '經理費'].map(function (h) { return el('th', { text: h }); }))]),
          el('tbody', {}, portfolio().map(function (f) {
            return el('tr', {}, [el('td', {}, [el('div', { text: f.name }), el('div', { class: 'fund-meta', text: '淨值 ' + fmtNav(f) + '｜今年以來 ' + f.ytd + '（' + f.ytd_date + '）' })]),
              el('td', { text: f.weight + '%' }), el('td', { text: f.rr }), el('td', { text: f.fee })]);
          }))]),
        el('p', { class: 'fund-meta', text: '基金資料來源：公開資料（' + (state.fundLive ? '淨值每日更新' : '資料日期如上') + '）。' })]));
      if (n === 1) rows.push(el('div', { class: 'row' }, [el('div', { class: 'row-label', text: '透明費用揭露' }), el('p', { text: G.fee })]));
    }

    // 4) AI 顧問推播通知（從畫面上方滑入，點一下會捲到對話框）
    var push = el('div', { class: 'push', role: 'status' }, [
      el('div', { class: 'push-top' }, [el('span', { class: 'push-ico', text: '智' }), el('span', { text: '智富 AI 理財機器人' }), el('span', { class: 'push-time', text: '現在' })]),
      el('div', { class: 'push-title', text: adjust ? '投資組合調整通知' : 'AI 理財顧問' }),
      el('div', { class: 'push-body', text: msgs[0] })
    ]);
    push.addEventListener('click', function () { push.classList.remove('show'); chat.scrollIntoView({ behavior: 'smooth', block: 'center' }); });

    var dots = [];
    for (var i = 1; i <= NROUNDS; i++) dots.push(el('span', { class: 'rdot' + (i < n ? ' done' : i === n ? ' cur' : '') }));
    var last = n >= NROUNDS;
    var btn = lockedButton(rt['r' + n + '_start'], CFG.ROUND_LOCK_SECONDS == null ? 5 : CFG.ROUND_LOCK_SECONDS,
      last ? '查看半年度績效報告' : '查看下個月', function () {
        rt['r' + n + '_end'] = now();
        if (last) { state.t.gameEnd = rt['r' + n + '_end']; go('report'); }
        else { state.round = n + 1; go('round'); }
      });
    render([
      el('div', { class: 'round-head' }, [el('div', { class: 'round-title', text: '時間快轉：第 ' + n + ' 個月（共 ' + NROUNDS + ' 個月）' }), el('div', { class: 'rdots' }, dots)]),
      appShell('第 ' + n + ' 個月帳戶概況', rows, { date: dateStr, push: push }),
      el('div', { class: 'report-foot' }, [btn])
    ]);
    if (animate) countTo(amount, bal[n - 1], bal[n], 1100);
    if (firstView) {
      setTimeout(function () { push.classList.add('show'); }, animate ? 1300 : 300);
      setTimeout(function () { push.classList.remove('show'); }, animate ? 4800 : 3800);
    }
  }

  // ---------- 績效報告（刺激頁） ----------
  function displayBullet(text) {
    // 論文文案中的「紅色顯示／綠色顯示」與「（附互動式 SVG 圓餅圖）」是給研究者的呈現說明，
    // 網頁以實際顏色與圓餅圖呈現，不把這幾個字顯示給受試者。
    return text.replace(/，(紅色|綠色)顯示）/, '）').replace('（附互動式 SVG 圓餅圖）', '');
  }
  function splitLabel(text) {
    var i = text.indexOf('：');
    return i > 0 ? [text.slice(0, i), text.slice(i + 1)] : ['', text];
  }

  function pieChart(alloc, counterKey) {
    counterKey = counterKey || 'pieInteractions';
    var colors = ['#2f6fde', '#e0a100', '#98a2b3'];
    var size = 180, r = 80, ir = 48, cx = 90, cy = 90;
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('class', 'pie');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', alloc.map(function (a) { return a[0] + ' ' + a[1] + '%'; }).join('、'));
    var center1 = document.createElementNS(svgNS, 'text');
    var center2 = document.createElementNS(svgNS, 'text');
    var start = -Math.PI / 2, slices = [];
    function pt(rad, a) { return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]; }
    alloc.forEach(function (a, i) {
      var ang = a[1] / 100 * Math.PI * 2, end = start + ang, large = ang > Math.PI ? 1 : 0;
      var p1 = pt(r, start), p2 = pt(r, end), p3 = pt(ir, end), p4 = pt(ir, start);
      var path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'M' + p1 + ' A' + r + ',' + r + ' 0 ' + large + ' 1 ' + p2 + ' L' + p3 + ' A' + ir + ',' + ir + ' 0 ' + large + ' 0 ' + p4 + ' Z');
      path.setAttribute('fill', colors[i]);
      path.setAttribute('tabindex', '0');
      var mid = (start + end) / 2;
      path.dataset.dx = (Math.cos(mid) * 5).toFixed(2); path.dataset.dy = (Math.sin(mid) * 5).toFixed(2);
      function on() {
        slices.forEach(function (s) { s.classList.remove('active'); s.style.transform = ''; });
        path.classList.add('active'); path.style.transform = 'translate(' + path.dataset.dx + 'px,' + path.dataset.dy + 'px)';
        center1.textContent = a[1] + '%'; center1.setAttribute('class', 'pie-c1'); center2.textContent = a[0].replace('全球', '').replace(' ETF', '');
        legendRows.forEach(function (row, j) { row.classList.toggle('active', j === i); });
        state[counterKey] = (state[counterKey] || 0) + 1;
      }
      path.addEventListener('mouseenter', on); path.addEventListener('click', on); path.addEventListener('focus', on);
      svg.appendChild(path); slices.push(path); start = end;
    });
    [[center1, 94, 'pie-c1'], [center2, 112, 'pie-c2']].forEach(function (c) {
      c[0].setAttribute('x', cx); c[0].setAttribute('y', c[1]); c[0].setAttribute('text-anchor', 'middle'); c[0].setAttribute('class', c[2]); svg.appendChild(c[0]);
    });
    center1.textContent = '資產配置'; center1.setAttribute('class', 'pie-c2');
    var legendRows = alloc.map(function (a, i) {
      var row = el('li', {}, [el('span', { class: 'dot', style: 'background:' + colors[i] }), el('span', { text: a[0] }), el('b', { text: a[1] + '%' })]);
      row.addEventListener('click', function () { slices[i].dispatchEvent(new Event('click')); });
      return row;
    });
    return el('div', { class: 'pie-wrap' }, [svg, el('ul', { class: 'legend' }, legendRows)]);
  }

  function reportCard(g) {
    var G = T.groups[g], info = GROUPS[g];
    var up = info.outcome === 'gain';
    var rows = G.bullets.map(function (raw) {
      var parts = splitLabel(displayBullet(P(raw))), label = parts[0], body = parts[1];
      var row = el('div', { class: 'row' }, [el('div', { class: 'row-label', text: label })]);
      if (label.indexOf('總資產') >= 0) {
        var m = body.match(/^(NT\$ [\d,]+)(.*)$/);
        row.appendChild(el('div', { class: 'big' }, [el('span', { class: 'amount', text: m ? m[1] : body }), el('span', { class: 'sub', text: m ? m[2] : '' })]));
      } else if (label.indexOf('累積報酬率') >= 0) {
        var m2 = body.match(/^([▲▼] [+\-][\d.]+%)(.*)$/);
        row.appendChild(el('div', { class: 'big ' + (up ? 'up' : 'down') }, [el('span', { class: 'amount', text: m2 ? m2[1] : body }), el('span', { class: 'sub', text: m2 ? m2[2] : '' })]));
      } else if (label.indexOf('資產配置權重') >= 0) {
        row.appendChild(el('p', { text: body }));
        row.appendChild(pieChart(typedAlloc()));
      } else {
        row.appendChild(el('p', { text: body }));
      }
      return row;
    });
    // v1.5.0：報告開頭加上報告期間、投資方案與風險屬性（四組相同）
    var S = T.game.setup || {};
    rows.unshift(el('div', { class: 'row' }, [el('div', { class: 'row-label', text: '報告資訊' }),
      kv('報告期間', fmtDate(monthDate(0)) + '－' + fmtDate(monthDate(NROUNDS))), kv('投資方案', P(S.plan || '智富 AI 穩健型組合')), kv('風險屬性', riskType() + '型')]));
    var header = P(G.header || '').replace(/^【|】$/g, '').split('｜');
    return appShell(header[1] || '', rows, { title: header[0] || '', date: fmtDate(monthDate(NROUNDS)) });
  }

  var timerHandle = null;
  function pageReport() {
    if (!state.t.reportShown) { state.t.reportShown = now(); saveState(); }
    var lock = CFG.READING_LOCK_SECONDS;
    var btn = el('button', { class: 'btn', disabled: 'disabled' });
    function tick() {
      var left = Math.ceil(lock - (now() - state.t.reportShown) / 1000);
      if (left > 0) { btn.disabled = true; btn.textContent = '請先閱讀報告（' + left + ' 秒）'; }
      else { btn.disabled = false; btn.textContent = '開始填寫問卷'; clearInterval(timerHandle); }
    }
    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      state.t.reportLeft = now(); go('q1');
    });
    render([reportCard(state.group), el('div', { class: 'report-foot' }, [btn])]);
    clearInterval(timerHandle); tick(); timerHandle = setInterval(tick, 250);
  }

  // 計算刺激頁上「切到其他分頁或 App」的時間
  var hiddenAt = null;
  document.addEventListener('visibilitychange', function () {
    var key = state.step === 'report' ? 'hiddenMs' : (state.step === 'invest' || state.step === 'round') ? 'gameHiddenMs' : null;
    if (!key) { hiddenAt = null; return; }
    if (document.hidden) hiddenAt = now();
    else if (hiddenAt) { state[key] = (state[key] || 0) + (now() - hiddenAt); hiddenAt = null; saveState(); }
  });

  // ---------- 問卷 ----------
  function parseItem(it) {
    var raw = it.raw, q = { id: it.id, type: 'likert', stem: raw, options: null };
    if (it.id === 'AA_Ratio') { q.type = 'slider'; q.stem = raw.replace(/\s*_+\s*%\s*$/, ''); return q; }
    if (/（1）.*（7）/.test(raw)) {
      q.type = 'bipolar7'; q.stem = raw; q.ends = BIPOLAR_ENDS[it.id] || ['', ''];
      return q;
    }
    if (it.id === 'RT1') {
      var m = raw.match(/^(.*?)（1＝(.+?) ～ 5＝(.+?)）$/);
      q.type = 'scale5'; q.stem = raw; q.ends = m ? [m[2], m[3]] : ['', ''];
      return q;
    }
    var i = raw.indexOf('□');
    if (i >= 0) {
      q.type = 'choice';
      var stem = raw.slice(0, i), opts = raw.slice(i);
      if (/（$/.test(stem)) { stem = stem.slice(0, -1); opts = opts.replace(/）$/, ''); }
      q.stem = stem.replace(/：$/, '');
      q.options = opts.split('□').map(function (s) { return s.replace(/[\s　]+$/, '').trim(); }).filter(Boolean);
    }
    return q;
  }

  function questionBlock(q, key) {
    key = key || q.id;
    var box = el('fieldset', { class: 'q', id: 'q_' + key });
    box.appendChild(el('legend', { text: q.stem }));
    var cur = state.answers[key];
    function setAns(v) {
      state.answers[key] = v; box.classList.remove('missing'); saveState();
      Array.prototype.forEach.call(box.querySelectorAll('label.lk, label.ch'), function (l) {
        var i = l.querySelector('input'); l.classList.toggle('on', !!(i && i.checked));
      });
    }
    if (q.type === 'likert' || q.type === 'scale5' || q.type === 'bipolar7') {
      var npts = q.type === 'bipolar7' ? 7 : 5;
      var wrap = el('div', { class: 'likert' + (npts === 7 ? ' seven' : '') });
      for (var v = 1; v <= npts; v++) (function (v) {
        var id = key + '_' + v;
        var inp = el('input', { type: 'radio', name: key, id: id, value: v });
        if (cur === v) inp.checked = true;
        inp.addEventListener('change', function () { setAns(v); });
        var lab = q.type === 'likert' ? LIKERT_LABELS[v - 1] : (v === 1 ? q.ends[0] : v === npts ? q.ends[1] : '');
        wrap.appendChild(el('label', { for: id, class: 'lk' + (cur === v ? ' on' : '') }, [inp, el('span', { class: 'num', text: String(v) }), el('span', { class: 'lab', text: lab })]));
      })(v);
      box.appendChild(wrap);
    } else if (q.type === 'choice') {
      var list = el('div', { class: 'choices' });
      q.options.forEach(function (o, idx) {
        var v = idx + 1, id = key + '_' + v;
        var inp = el('input', { type: 'radio', name: key, id: id, value: v });
        if (cur === v) inp.checked = true;
        inp.addEventListener('change', function () { setAns(v); });
        list.appendChild(el('label', { for: id, class: 'ch' + (cur === v ? ' on' : '') }, [inp, el('span', { text: o })]));
      });
      box.appendChild(list);
    } else if (q.type === 'slider') {
      var touched = typeof cur === 'number';
      var range = el('input', { type: 'range', min: 0, max: 100, step: 1, value: touched ? cur : 50, class: touched ? '' : 'untouched', 'aria-label': '願意交由 AI 系統配置的比例' });
      var num = el('input', { type: 'number', min: 0, max: 100, step: 1, inputmode: 'numeric', class: 'num-in', value: touched ? cur : '', placeholder: '—' });
      var out = el('div', { class: 'slider-out', text: touched ? cur + '%' : '請拖曳或點選滑桿' });
      function setV(v, from) {
        v = Math.max(0, Math.min(100, Math.round(v)));
        range.classList.remove('untouched'); range.value = v;
        if (from !== 'num') num.value = v;
        out.textContent = v + '%（約新台幣 ' + v + ' 萬元）';
        setAns(v);
      }
      // v1.7.0：沒碰之前不顯示圓點；第一次點在軌道上時，直接以點的位置為值（不會先跳到 50%）
      function fromPointer(clientX) {
        var r = range.getBoundingClientRect && range.getBoundingClientRect();
        if (!r || !r.width) return null;
        return Math.max(0, Math.min(100, (clientX - r.left) / r.width * 100));
      }
      range.addEventListener('pointerdown', function (e) {
        if (!range.classList.contains('untouched')) return;
        var v = fromPointer(e.clientX); if (v != null) setV(v, 'range');
      });
      range.addEventListener('input', function () { setV(Number(range.value), 'range'); });
      range.addEventListener('change', function () { setV(Number(range.value), 'range'); });
      range.addEventListener('pointerup', function () { setV(Number(range.value), 'range'); });
      range.addEventListener('keyup', function () { setV(Number(range.value), 'range'); });
      num.addEventListener('input', function () { if (num.value !== '' && !isNaN(Number(num.value))) setV(Number(num.value), 'num'); });
      if (touched) out.textContent = cur + '%（約新台幣 ' + cur + ' 萬元）';
      box.appendChild(el('div', { class: 'slider' }, [
        el('div', { class: 'slider-row' }, [el('span', { class: 'end', text: '0%' }), range, el('span', { class: 'end', text: '100%' })]),
        el('div', { class: 'slider-row2' }, [out, el('label', { class: 'num-lab' }, [num, el('span', { text: '%' })])])
      ]));
    }
    return box;
  }

  function itemsOfPart(p) {
    return T.items.filter(function (i) { return i.part === PART_ORDER[p - 1]; }).map(parseItem);
  }

  function pageQuestions(p) {
    var key = 'q' + p;
    if (!state.partTimes[key + '_start']) { state.partTimes[key + '_start'] = now(); saveState(); }
    var qs = itemsOfPart(p);
    var hasLikert = qs.some(function (q) { return q.type === 'likert'; });
    var msg = el('p', { class: 'err', role: 'alert' });
    var blocks = qs.map(function (q) { return questionBlock(q); });
    var nav = el('div', { class: 'nav' });
    if (p > 1) nav.appendChild(el('button', { class: 'btn ghost', text: '上一頁', onclick: function () { go('q' + (p - 1)); } }));
    nav.appendChild(el('button', { class: 'btn', text: p < NPARTS ? '下一頁' : '送出問卷', onclick: function () {
      var missing = qs.filter(function (q) { return state.answers[q.id] == null; });
      if (missing.length) {
        missing.forEach(function (q) { document.getElementById('q_' + q.id).classList.add('missing'); });
        msg.textContent = '尚有 ' + missing.length + ' 題未作答，請完成後再繼續。';
        document.getElementById('q_' + missing[0].id).scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      state.partTimes[key + '_end'] = now();
      if (p < NPARTS) go('q' + (p + 1));
      else { state.t.submitClicked = now(); go('submit'); }
    } }));
    render([el('section', { class: 'card' }, [
      el('div', { class: 'progress' }, [el('div', { class: 'bar', style: 'width:' + Math.round(p * 100 / NPARTS) + '%' })]),
      el('h1', { text: '問卷第 ' + p + ' 部分（共 ' + NPARTS + ' 部分）' }),
      (T.partNotes && T.partNotes[PART_ORDER[p - 1]]) ? el('p', { class: 'note', text: T.partNotes[PART_ORDER[p - 1]] }) : null,
      hasLikert ? el('p', { class: 'note', text: '1＝非常不同意，2＝不同意，3＝普通，4＝同意，5＝非常同意' }) : null
    ].concat(blocks).concat([msg, nav]))]);
  }

  // ---------- 送出 ----------
  function roundSecs(n) { var rt = state.roundTimes || {}; return secs(rt['r' + n + '_start'], rt['r' + n + '_end']); }
  function buildPayload(status) {
    var g = state.group, info = GROUPS[g] || {}, a = state.answers, t = state.t;
    var total = secs(t.consent, t.submitClicked);
    var data = {
      session_id: state.sid, status: status, is_test: IS_TEST ? 1 : 0, app_version: APP_VERSION,
      group_id: g || '', outcome: info.outcome || '', transparency: info.transparency || '',
      outcome_loss: info.outcome ? (info.outcome === 'loss' ? 1 : 0) : '',
      transparency_high: info.transparency ? (info.transparency === 'high' ? 1 : 0) : '',
      assign_method: state.assignMethod || '',
      consent_at: iso(t.consent), report_shown_at: iso(t.reportShown), report_left_at: iso(t.reportLeft),
      submitted_at_client: iso(t.submitClicked),
      reading_seconds: secs(t.reportShown, t.reportLeft),
      reading_hidden_seconds: state.hiddenMs ? Math.round(state.hiddenMs / 10) / 100 : 0,
      total_duration_seconds: total,
      part1_seconds: secs(state.partTimes.q1_start, state.partTimes.q1_end),
      part2_seconds: secs(state.partTimes.q2_start, state.partTimes.q2_end),
      part3_seconds: secs(state.partTimes.q3_start, state.partTimes.q3_end),
      part4_seconds: secs(state.partTimes.q4_start, state.partTimes.q4_end),
      part5_seconds: secs(state.partTimes.q5_start, state.partTimes.q5_end),
      pie_interactions: state.pieInteractions || 0,
      game_version: (T.game && T.game.version) || '',
      invest_confirm_at: iso(t.investConfirm), game_start_at: iso(t.gameStart), game_end_at: iso(t.gameEnd),
      game_seconds: secs(t.gameStart, t.gameEnd),
      round1_seconds: roundSecs(1), round2_seconds: roundSecs(2), round3_seconds: roundSecs(3),
      round4_seconds: roundSecs(4), round5_seconds: roundSecs(5), round6_seconds: roundSecs(6),
      game_hidden_seconds: state.gameHiddenMs ? Math.round(state.gameHiddenMs / 10) / 100 : 0,
      game_pie_interactions: state.gamePieInteractions || 0,
      game_ui: (T.game && T.game.ui_version) || '',
      risk_score: (state.kyc && state.kyc.score) || '', risk_type: (state.kyc && state.kyc.type) || '',
      kyc_seconds: secs(t.kycStart, t.kycEnd),
      pretest_seconds: secs(t.ptStart, t.ptEnd),
      fund_data_source: state.fundLive ? 'live' : 'snapshot',
      fund_data_date: state.fundLive ? String(state.fundLive.updated_at || '').slice(0, 19) : '',
      news_shown: state.group ? ((GROUPS[state.group].transparency === 'high' || CFG.NEWS_FOR_LOW_TRANSPARENCY !== false) ? 1 : 0) : '',
      prior_completion_flag: state.priorFlag ? 1 : 0,
      screen_D3: a.screen_D3 || '',
      device_type: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
      viewport_width: window.innerWidth
    };
    T.items.forEach(function (it) { data[it.id] = a[it.id] != null ? a[it.id] : ''; });
    (T.pretest ? T.pretest.items : []).forEach(function (it) { data[it.id] = a[it.id] != null ? a[it.id] : ''; });
    (T.kyc ? T.kyc.items : []).forEach(function (it) { data[it.id] = (state.kyc && state.kyc.answers && state.kyc.answers[it.id]) || ''; });
    data.MC1_correct = a.MC1 ? ((info.outcome === 'gain' && a.MC1 === 1) || (info.outcome === 'loss' && a.MC1 === 2) ? 1 : 0) : '';
    data.AC1_pass = a.AC1 ? (a.AC1 === 2 ? 1 : 0) : '';
    var lik = ['MC2', 'MC3', 'MT1', 'MT2', 'MT3', 'CT1', 'CT2', 'CT3', 'CT4', 'AT1', 'AT2', 'AT3', 'AT4', 'AA1', 'AA2', 'AA3', 'AA4', 'FL1', 'FL2', 'FL3']
      .map(function (k) { return a[k]; }).filter(function (v) { return v != null; });
    data.straightline_flag = lik.length === 20 ? (lik.every(function (v) { return v === lik[0]; }) ? 1 : 0) : '';
    data.speed_flag = (CFG.MIN_TOTAL_SECONDS && total !== '') ? (total < CFG.MIN_TOTAL_SECONDS ? 1 : 0) : '';
    return data;
  }

  function sendPayload(payload) {
    if (DEMO) { console.log('[示範模式] 將送出的資料：', payload); return Promise.resolve({ ok: true, demo: true }); }
    function attempt(n) {
      return gasPost({ action: 'submit', data: payload }).then(function (r) {
        if (r && r.ok) return r; throw new Error((r && r.error) || 'save failed');
      }).catch(function (e) {
        if (n < 3) return new Promise(function (res) { setTimeout(res, 1200 * n); }).then(function () { return attempt(n + 1); });
        throw e;
      });
    }
    return attempt(1);
  }

  function retryPendingSilently() {
    var p = null;
    try { p = JSON.parse(localStorage.getItem(LS_PENDING) || 'null'); } catch (e) {}
    if (!p || DEMO) return;
    gasPost({ action: 'submit', data: p }).then(function (r) {
      if (r && r.ok) localStorage.removeItem(LS_PENDING);
    }).catch(function () {});
  }

  function pageSubmit() {
    var payload = state.payload || (state.payload = buildPayload('completed'));
    saveState();
    try { localStorage.setItem(LS_PENDING, JSON.stringify(payload)); } catch (e) {}
    render([el('section', { class: 'card center' }, [el('p', { text: '資料送出中，請勿關閉網頁…' }), el('div', { class: 'spinner' })])]);
    sendPayload(payload).then(function () {
      try {
        localStorage.removeItem(LS_PENDING);
        if (!IS_TEST) localStorage.setItem(LS_DONE, new Date().toISOString());
      } catch (e) {}
      go('debrief');
    }).catch(function () {
      render([el('section', { class: 'card' }, [
        el('h1', { text: '資料尚未送出' }),
        el('p', { text: '網路連線似乎不穩定，您的作答已暫存在此裝置。請確認網路後按下「重新送出」。' }),
        el('button', { class: 'btn', text: '重新送出', onclick: function () { pageSubmit(); } })
      ])]);
    });
  }

  function pageDebrief() {
    window.removeEventListener('beforeunload', warnLeave);
    render([el('section', { class: 'card' }, [el('h1', { text: '實驗結束說明' })]
      .concat(T.debrief.map(function (p) { return el('p', { text: p }); })))]);
  }

  function warnLeave(e) {
    if (['pretest', 'scenario', 'kyc', 'invest', 'round', 'report', 'q1', 'q2', 'q3', 'q4', 'q5', 'submit'].indexOf(state.step) >= 0) { e.preventDefault(); e.returnValue = ''; }
  }
  window.addEventListener('beforeunload', warnLeave);

  // 測試與除錯用
  window.__EXP__ = { state: function () { return state; }, buildPayload: buildPayload, parseItem: parseItem };

  route();
})();
