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
 *   Assignments      分組紀錄（用來平衡四組人數）
 */

var CONFIG = {
  // 已分派但尚未完成的人，在幾分鐘內仍算入該組人數（避免同時進來的人全被分到同一組）
  PENDING_MINUTES: 30
};

var SHEET_RESP = 'Responses';
var SHEET_TEST = 'Responses_TEST';
var SHEET_ASSIGN = 'Assignments';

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
  'game_ui', 'news_shown'
];
var ASSIGN_HEADERS = ['assigned_at', 'session_id', 'group_id', 'method', 'is_test', 'completed_at'];

// 各欄允許的值，避免有人亂送資料
var LIKERT = ['MC2', 'MC3', 'MT1', 'MT2', 'MT3', 'CT1', 'CT2', 'CT3', 'CT4', 'AT1', 'AC1', 'AT2', 'AT3', 'AT4',
  'AA1', 'AA2', 'AA3', 'AA4', 'FL1', 'FL2', 'FL3', 'RT1'];
var BIPOLAR7 = ['AR1', 'AR2', 'AR3']; // 結果歸因題，7 點兩極量表
var CHOICE_MAX = { MC1: 4, D1: 3, D2: 5, D3: 5, D4: 3, screen_D3: 5 };

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEET_RESP, HEADERS);
  ensureSheet_(ss, SHEET_TEST, HEADERS);
  ensureSheet_(ss, SHEET_ASSIGN, ASSIGN_HEADERS);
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

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'assign') return json_(assign_(String(p.sid || ''), p.mode === 'random' ? 'random' : 'balanced', p.test === '1'));
    if (p.action === 'ping') return json_({ ok: true });
    return json_({ ok: true, message: 'AI experiment endpoint' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'submit') return json_(submit_(body.data || {}));
    if (body.action === 'assign') return json_(assign_(String(body.sid || ''), body.mode === 'random' ? 'random' : 'balanced', String(body.test) === '1'));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function validSid_(sid) { return /^[0-9a-f-]{36}$/i.test(sid); }

function assign_(sid, mode, isTest) {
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
        var g = Number(r[2]);
        if (g < 1 || g > 4) return;
        var done = r[5] !== '' && r[5] != null;
        var t = r[0] instanceof Date ? r[0].getTime() : new Date(r[0]).getTime();
        if (done || t >= cutoff) counts[g]++;
      });
      var min = Math.min(counts[1], counts[2], counts[3], counts[4]);
      var cands = [1, 2, 3, 4].filter(function (g) { return counts[g] === min; });
      group = cands[Math.floor(Math.random() * cands.length)];
      method = 'server_balanced';
    }
    sh.appendRow([new Date(), sid, group, method, isTest ? 1 : 0, '']);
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

/** 在編輯器執行，可在「執行紀錄」看到四組目前人數（已完成 / 已分派） */
function showCounts() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_ASSIGN);
  var rows = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, ASSIGN_HEADERS.length).getValues() : [];
  var done = [0, 0, 0, 0, 0], all = [0, 0, 0, 0, 0];
  rows.forEach(function (r) {
    if (Number(r[4]) === 1) return;
    all[Number(r[2])]++;
    if (r[5] !== '') done[Number(r[2])]++;
  });
  for (var g = 1; g <= 4; g++) Logger.log('組別 ' + g + '：已完成 ' + done[g] + ' / 已分派 ' + all[g]);
}
