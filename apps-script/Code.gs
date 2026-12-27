/**
 * AI 理財機器人 2 × 2 實驗：Google Apps Script 收資料與平衡分派
 *
 * 用法（詳見 README.md）：
 *   1. 建立一份新的 Google 試算表 → 擴充功能 → Apps Script，把本檔內容全部貼上。
 *   2. 在編輯器上方選 setup 函式 → 執行一次（第一次會要求授權）。
 *   3. 部署 → 新增部署作業 → 類型「網頁應用程式」：執行身分「我」、存取權「所有人」。
 *   4. 把產生的 /exec 網址填到網頁 js/config.js 的 GAS_URL。
 *
 * 工作表：
 *   Responses        正式資料（每位完成者一列）
 *   Responses_TEST   測試資料（網址加 ?test=1 時寫入這裡，不影響正式分組人數）
 *   Assignments      分組紀錄（用來平衡四組人數；v1.8.0 起多 risk_type 欄，依風險屬性分層平衡）
 *   Progress         每位受試者最後走到哪一頁（v1.8.0；只記頁面名稱，不含作答）
 *   Funds            真實基金每日淨值快取（v1.6.0；由 refreshFunds 每天自動更新）
 *
 * v1.7.0 新增：作答資料多 4 欄（PT1–PT3 前測、pretest_seconds），加在最後面。
 * v1.8.0 新增：作答資料多 7 欄（bt_period、bt_return_gross、bt_fee_nt、bt_return_net、bt_end_balance、bt_vol、bt_data：
 *   每位受試者實際看到的歷史回測期間與報酬），加在最後面；分組改在風險屬性評估之後，依風險屬性分層平衡。
 * v1.6.0 新增：
 *   - 作答資料多 13 欄（KYC1–KYC8、風險分數與類型、KYC 秒數、基金資料來源與日期），加在最後面。
 *   - refreshFunds：從集保結算所「境外基金淨值」開放資料（政府資料開放平臺 11641）抓網站用到的 5 檔基金最新淨值。
 *   - setupFundsTrigger：建立每天自動執行 refreshFunds 的觸發條件（只要執行一次）。
 */

var CONFIG = {
  // 已分派但尚未完成的人，在幾分鐘內仍算入該組人數（避免同時進來的人全被分到同一組）
  PENDING_MINUTES: 30
};

var SHEET_RESP = 'Responses';
var SHEET_TEST = 'Responses_TEST';
var SHEET_ASSIGN = 'Assignments';
var SHEET_PROGRESS = 'Progress';
var PROGRESS_HEADERS = ['session_id', 'first_at', 'last_step', 'last_step_at', 'is_test'];
var RISK_TYPES = ['保守', '穩健', '積極'];

var HEADERS = [
  'server_received_at', 'session_id', 'status', 'is_test', 'app_version',
  'group_id', 'outcome', 'transparency', 'outcome_loss', 'transparency_high', 'assign_method',
  'consent_at', 'report_shown_at', 'report_left_at', 'submitted_at_client',
  'reading_seconds', 'reading_hidden_seconds', 'total_duration_seconds',
  'part1_seconds', 'part2_seconds', 'part3_seconds', 'part4_seconds', 'part5_seconds',
  'MC1', 'MC1_correct', 'MC2', 'MT1', 'MT2', 'MT3',
  'CT1', 'CT2', 'CT3', 'CT4', 'AT1', 'AC1', 'AC1_pass', 'AT2', 'AT3', 'AT4',
  'AA1', 'AA2', 'AA3', 'AA4', 'AA_Ratio',
  'AR1', 'AR2', 'AR3',
  'FL1', 'FL2', 'FL3', 'RT1', 'D1', 'D2', 'D3', 'D4',
  'straightline_flag', 'speed_flag', 'pie_interactions', 'prior_completion_flag', 'screen_D3',
  'device_type', 'viewport_width',
  // v1.2.0 新增（多回合投資遊戲與 MC3）：一律加在最後面，舊欄位位置不變
  'MC3', 'game_version', 'invest_confirm_at', 'game_start_at', 'game_end_at', 'game_seconds',
  'round1_seconds', 'round2_seconds', 'round3_seconds', 'round4_seconds', 'round5_seconds', 'round6_seconds',
  'game_hidden_seconds', 'game_pie_interactions',
  // v1.3.0 新增（放在最後，舊欄位位置不變）
  'game_ui', 'news_shown',
  // v1.6.0 新增（KYC 與真實基金資料；放在最後，舊欄位位置不變）
  'KYC1', 'KYC2', 'KYC3', 'KYC4', 'KYC5', 'KYC6', 'KYC7', 'KYC8', 'risk_score', 'risk_type', 'kyc_seconds',
  'fund_data_source', 'fund_data_date',
  // v1.7.0 新增（前測：AI 理財信任傾向 3 題；放在最後，舊欄位位置不變）
  'PT1', 'PT2', 'PT3', 'pretest_seconds',
  // v1.8.0 新增（歷史回測：受試者看到的期間、扣費前後報酬、平台費金額、期末金額、年化波動度、資料期間）
  'bt_period', 'bt_return_gross', 'bt_fee_nt', 'bt_return_net', 'bt_end_balance', 'bt_vol', 'bt_data'
];
var SHEET_FUNDS = 'Funds';
var FUND_HEADERS = ['key', 'fund_name', 'nav_date', 'nav', 'currency', 'isin', 'updated_at'];
// 集保結算所「境外基金淨值」開放資料（每日更新，CSV：基金代碼、基金名稱、日期、基金淨值(金額)、ISINCODE、計價幣別…）
var FUND_SOURCE_URL = 'https://opendata.tdcc.com.tw/getOD.ashx?id=3-4';
var FUND_SOURCE_NAME = '集保結算所境外基金淨值開放資料';
// 網站用到的基金：名稱必須包含 req 全部字詞、不可包含 exc 任一字詞；同時符合多列時，含 pref 字詞越多者優先，再取最新日期
var FUND_TARGETS = [
  { key: 'gdiv',  req: ['摩根', '環球股息'],     pref: ['A股', '美元', '累計'],       exc: ['對沖', '派息', '分派', '歐元', '數位', '澳幣', '人民幣'] },
  { key: 'asean', req: ['摩根', '東協'],         pref: ['美元', '累計'],              exc: ['數位', 'F級別', '分派', '派息', '澳幣', '人民幣', '新加坡幣'] },
  { key: 'gcorp', req: ['摩根', '環球企業債券'], pref: ['A股', '美元', '累計'],       exc: ['對沖', '派息', '分派', '歐元', '數位'] },
  { key: 'ggov',  req: ['摩根', '環球政府債券'], pref: ['A股', '美元對沖', '累計'],   exc: ['派息', '分派', '數位'] },
  { key: 'usdmm', req: ['摩根', '美元', '貨幣'], pref: ['A股', '累計', '浮動'],       exc: ['數位', '分派', '派息'] }
];
var ASSIGN_HEADERS = ['assigned_at', 'session_id', 'group_id', 'method', 'is_test', 'completed_at', 'risk_type'];

// 各欄允許的值，避免有人亂送資料
var LIKERT = ['PT1', 'PT2', 'PT3', 'MC2', 'MC3', 'MT1', 'MT2', 'MT3', 'CT1', 'CT2', 'CT3', 'CT4', 'AT1', 'AC1', 'AT2', 'AT3', 'AT4',
  'AA1', 'AA2', 'AA3', 'AA4', 'FL1', 'FL2', 'FL3', 'RT1'];
var BIPOLAR7 = ['AR1', 'AR2', 'AR3']; // 結果歸因題，7 點兩極量表
var CHOICE_MAX = { MC1: 4, D1: 3, D2: 5, D3: 5, D4: 3, screen_D3: 5,
  KYC1: 4, KYC2: 4, KYC3: 4, KYC4: 4, KYC5: 4, KYC6: 4, KYC7: 4, KYC8: 4 };

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEET_RESP, HEADERS);
  ensureSheet_(ss, SHEET_TEST, HEADERS);
  ensureSheet_(ss, SHEET_ASSIGN, ASSIGN_HEADERS);
  ensureSheet_(ss, SHEET_FUNDS, FUND_HEADERS);
  ensureSheet_(ss, SHEET_PROGRESS, PROGRESS_HEADERS);
  return 'OK';
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < headers.length) {
    // 舊版（v1.1.0）建立的工作表欄位較少：只在第 1 列後面補上新欄位名稱，既有資料不動
    var have = sh.getLastColumn();
    sh.getRange(1, have + 1, 1, headers.length - have).setValues([headers.slice(have)]);
  }
  return sh;
}

/** 後端版本：網址加 ?action=ping 會回傳，用來確認線上部署的是哪一版 */
var CODE_VERSION = '1.9.0';

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'assign') return json_(assign_(String(p.sid || ''), p.mode === 'random' ? 'random' : 'balanced', p.test === '1', String(p.risk || '')));
    if (p.action === 'ping') return json_({ ok: true, code_version: CODE_VERSION });
    return json_({ ok: true, message: 'AI experiment endpoint', code_version: CODE_VERSION });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'submit') return json_(submit_(body.data || {}));
    if (body.action === 'funds') return json_(getFunds_());
    if (body.action === 'assign') return json_(assign_(String(body.sid || ''), body.mode === 'random' ? 'random' : 'balanced', String(body.test) === '1', String(body.risk || '')));
    if (body.action === 'progress') return json_(progress_(String(body.sid || ''), String(body.step || ''), String(body.test) === '1'));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function validSid_(sid) { return /^[0-9a-f-]{36}$/i.test(sid); }

function assign_(sid, mode, isTest, risk) {
  risk = RISK_TYPES.indexOf(risk) >= 0 ? risk : '';
  if (!validSid_(sid)) return { ok: false, error: 'bad session id' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ensureSheet_(ss, SHEET_ASSIGN, ASSIGN_HEADERS);
    var rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, ASSIGN_HEADERS.length).getValues() : [];
    // 同一個人重新整理頁面時，沿用原本組別
    for (var i = 0; i < rows.length; i++) {
      if (rows[i][1] === sid) return { ok: true, group_id: Number(rows[i][2]), method: String(rows[i][3]), reused: true };
    }
    var group, method;
    if (mode === 'random' || isTest) {
      group = 1 + Math.floor(Math.random() * 4);
      method = isTest ? 'server_random_test' : 'server_random';
    } else {
      var counts = [0, 0, 0, 0, 0];
      var cutoff = Date.now() - CONFIG.PENDING_MINUTES * 60 * 1000;
      rows.forEach(function (r) {
        if (Number(r[4]) === 1) return; // 測試資料不計
        if (risk && String(r[6] || '') !== risk) return; // v1.8.0：只和同一風險屬性的人比較人數
        var g = Number(r[2]);
        if (g < 1 || g > 4) return;
        var done = r[5] !== '' && r[5] != null;
        var t = r[0] instanceof Date ? r[0].getTime() : new Date(r[0]).getTime();
        if (done || t >= cutoff) counts[g]++;
      });
      var min = Math.min(counts[1], counts[2], counts[3], counts[4]);
      var cands = [1, 2, 3, 4].filter(function (g) { return counts[g] === min; });
      group = cands[Math.floor(Math.random() * cands.length)];
      method = risk ? 'server_balanced_by_risk' : 'server_balanced';
    }
    sh.appendRow([new Date(), sid, group, method, isTest ? 1 : 0, '', risk]);
    return { ok: true, group_id: group, method: method };
  } finally {
    lock.releaseLock();
  }
}

function clean_(d) {
  var out = {};
  HEADERS.forEach(function (h) {
    var v = d[h];
    if (v === undefined || v === null) v = '';
    if (typeof v === 'string') {
      v = v.slice(0, 100);
      if (/^[=+\-@]/.test(v) && isNaN(Number(v))) v = "'" + v; // 避免被當成公式
    }
    out[h] = v;
  });
  LIKERT.forEach(function (k) {
    if (out[k] !== '' && !(Number(out[k]) >= 1 && Number(out[k]) <= 5 && Number(out[k]) % 1 === 0)) out[k] = 'INVALID';
  });
  BIPOLAR7.forEach(function (k) {
    if (out[k] !== '' && !(Number(out[k]) >= 1 && Number(out[k]) <= 7 && Number(out[k]) % 1 === 0)) out[k] = 'INVALID';
  });
  Object.keys(CHOICE_MAX).forEach(function (k) {
    if (out[k] !== '' && !(Number(out[k]) >= 1 && Number(out[k]) <= CHOICE_MAX[k] && Number(out[k]) % 1 === 0)) out[k] = 'INVALID';
  });
  if (out.AA_Ratio !== '' && !(Number(out.AA_Ratio) >= 0 && Number(out.AA_Ratio) <= 100)) out.AA_Ratio = 'INVALID';
  if (out.group_id !== '' && [1, 2, 3, 4].indexOf(Number(out.group_id)) < 0) out.group_id = 'INVALID';
  if (out.risk_type !== '' && ['保守', '穩健', '積極'].indexOf(String(out.risk_type)) < 0) out.risk_type = 'INVALID';
  if (out.risk_score !== '' && !(Number(out.risk_score) >= 8 && Number(out.risk_score) <= 32)) out.risk_score = 'INVALID';
  return out;
}

function submit_(d) {
  var sid = String(d.session_id || '');
  if (!validSid_(sid)) return { ok: false, error: 'bad session id' };
  var isTest = Number(d.is_test) === 1;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ensureSheet_(ss, isTest ? SHEET_TEST : SHEET_RESP, HEADERS);
    // 同一份作答重送時不重複寫入
    if (sh.getLastRow() > 1) {
      var found = sh.getRange(2, 2, sh.getLastRow() - 1, 1).createTextFinder(sid).matchEntireCell(true).findNext();
      if (found) return { ok: true, duplicate: true };
    }
    var c = clean_(d);
    c.server_received_at = new Date();
    c.session_id = sid;
    sh.appendRow(HEADERS.map(function (h) { return c[h]; }));
    if (String(d.status) === 'completed') markCompleted_(ss, sid);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function markCompleted_(ss, sid) {
  var sh = ss.getSheetByName(SHEET_ASSIGN);
  if (!sh || sh.getLastRow() < 2) return;
  var found = sh.getRange(2, 2, sh.getLastRow() - 1, 1).createTextFinder(sid).matchEntireCell(true).findNext();
  if (found) sh.getRange(found.getRow(), 6).setValue(new Date());
}

// v1.8.0（含 v1.7.1 的做法）：記錄每位受試者最後走到哪一頁，寫在 Progress 工作表（只記頁面名稱，不含任何作答）
function progress_(sid, step, isTest) {
  if (!validSid_(sid) || !/^[a-z0-9_]{1,16}$/.test(step)) return { ok: false, error: 'bad input' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'busy' };
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ensureSheet_(ss, SHEET_PROGRESS, PROGRESS_HEADERS);
    var found = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(sid).matchEntireCell(true).findNext() : null;
    if (found) sh.getRange(found.getRow(), 3, 1, 2).setValues([[step, new Date()]]);
    else sh.appendRow([sid, new Date(), step, new Date(), isTest ? 1 : 0]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** 在編輯器執行，可在「執行紀錄」看到四組目前人數（已完成 / 已分派） */
function showCounts() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_ASSIGN);
  var rows = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, ASSIGN_HEADERS.length).getValues() : [];
  var done = [0, 0, 0, 0, 0], all = [0, 0, 0, 0, 0], byRisk = {};
  rows.forEach(function (r) {
    if (Number(r[4]) === 1) return;
    all[Number(r[2])]++;
    if (r[5] !== '') {
      done[Number(r[2])]++;
      var k = String(r[6] || '未分層');
      byRisk[k] = byRisk[k] || [0, 0, 0, 0, 0]; byRisk[k][Number(r[2])]++;
    }
  });
  for (var g = 1; g <= 4; g++) Logger.log('組別 ' + g + '：已完成 ' + done[g] + ' / 已分派 ' + all[g]);
  Object.keys(byRisk).forEach(function (k) { Logger.log(k + '：已完成 組1 ' + byRisk[k][1] + '／組2 ' + byRisk[k][2] + '／組3 ' + byRisk[k][3] + '／組4 ' + byRisk[k][4]); });
}

// ---------- v1.6.0：真實基金每日淨值 ----------

/** 抓最新淨值寫進 Funds 工作表。可在編輯器手動執行，執行紀錄會列出每檔基金對到的名稱。 */
function refreshFunds() {
  var res = UrlFetchApp.fetch(FUND_SOURCE_URL, { muteHttpExceptions: true, followRedirects: true });
  if (res.getResponseCode() !== 200) throw new Error('來源回應 ' + res.getResponseCode());
  var blob = res.getBlob(), text = blob.getDataAsString('UTF-8');
  if (text.indexOf('基金名稱') < 0) text = blob.getDataAsString('Big5'); // 若來源改用 Big5 編碼
  text = text.replace(/^\uFEFF/, '');
  var rows = Utilities.parseCsv(text);
  if (!rows.length) throw new Error('來源沒有資料');
  var h = rows[0].map(function (x) { return String(x).trim(); });
  function col(name) { for (var i = 0; i < h.length; i++) if (h[i].indexOf(name) >= 0) return i; return -1; }
  var iName = col('基金名稱'), iDate = col('日期'), iNav = col('淨值'), iIsin = col('ISIN'), iCcy = col('幣別');
  if (iName < 0 || iDate < 0 || iNav < 0) throw new Error('欄位名稱和預期不同：' + h.join(','));
  var now = new Date(), out = [];
  FUND_TARGETS.forEach(function (t) {
    var best = null;
    for (var r = 1; r < rows.length; r++) {
      var name = String(rows[r][iName] || '');
      if (!t.req.every(function (w) { return name.indexOf(w) >= 0; })) continue;
      if (t.exc.some(function (w) { return name.indexOf(w) >= 0; })) continue;
      var score = t.pref.filter(function (w) { return name.indexOf(w) >= 0; }).length;
      var date = String(rows[r][iDate] || '').replace(/\D/g, '');
      var nav = Number(String(rows[r][iNav] || '').replace(/,/g, ''));
      if (!(nav > 0)) continue;
      if (!best || score > best.score || (score === best.score && date > best.date)) {
        best = { score: score, date: date, nav: nav, name: name, isin: iIsin >= 0 ? rows[r][iIsin] : '', ccy: iCcy >= 0 ? rows[r][iCcy] : '' };
      }
    }
    if (best) {
      var d = best.date.length === 8 ? best.date.slice(0, 4) + '/' + best.date.slice(4, 6) + '/' + best.date.slice(6) : best.date;
      out.push([t.key, best.name, d, best.nav, best.ccy, best.isin, now]);
      Logger.log(t.key + ' → ' + best.name + '｜' + d + '｜' + best.nav);
    } else {
      Logger.log(t.key + ' → 找不到符合的基金，網站會改用內建資料');
    }
  });
  if (!out.length) throw new Error('5 檔基金都對不到，網站會繼續使用內建資料');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ensureSheet_(ss, SHEET_FUNDS, FUND_HEADERS);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, FUND_HEADERS.length).clearContent();
  sh.getRange(2, 1, out.length, FUND_HEADERS.length).setValues(out);
  CacheService.getScriptCache().remove('funds_v1');
  return out.length + ' 檔基金已更新';
}

/** 網站讀取基金淨值（action: 'funds'） */
function getFunds_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('funds_v1');
  if (hit) return JSON.parse(hit);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_FUNDS);
  var rows = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, FUND_HEADERS.length).getValues() : [];
  var funds = {}, updated = '';
  rows.forEach(function (r) {
    if (!r[0]) return;
    funds[String(r[0])] = { name: String(r[1]), date: String(r[2]), nav: Number(r[3]), ccy: String(r[4]) };
    if (r[6] instanceof Date) updated = r[6].toISOString();
  });
  var out = { ok: true, source: FUND_SOURCE_NAME, updated_at: updated, funds: funds };
  cache.put('funds_v1', JSON.stringify(out), 600);
  return out;
}

/** 只要執行一次：每天晚上 8 點左右自動更新基金淨值（境外基金淨值通常傍晚後公布） */
function setupFundsTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'refreshFunds') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('refreshFunds').timeBased().everyDays(1).atHour(20).create();
  return refreshFunds();
}
