// ============================================================
//  實驗網頁設定檔：上線前只需要改這個檔案
// ============================================================
window.EXP_CONFIG = {
  // 1) 部署 Google Apps Script 後取得的「網頁應用程式」網址（結尾是 /exec）
  //    留空時網頁會進入「示範模式」：可以完整走一遍，但資料不會被儲存。
  GAS_URL: 'https://script.google.com/macros/s/AKfycbz_OtTwdRFh1eu5mITQ1Ifhrn7kHJeUXVDrt-RWSdM2FTktpvI-nr7DvACTUb21icAo/exec',

  // 2) 分組方式
  //    'balanced'：由 Apps Script 依四組目前人數分派到人數最少的一組（論文 3.2 節建議的做法）
  //    'random'  ：每人各 25% 機率（論文 3.2 節目前正文的寫法）
  //    兩種模式下，若連不上 Apps Script，網頁都會改用 25% 隨機分派，並在資料中標記。
  ASSIGNMENT_MODE: 'balanced',

  // 3) 績效報告頁最短閱讀秒數（論文：10 秒）
  READING_LOCK_SECONDS: 10,

  // 3b) 逐月投資模擬每回合最短停留秒數（論文：5 秒，共 6 回合）
  ROUND_LOCK_SECONDS: 5,

  // 3c) 逐月模擬中的「市場快訊」新聞標題是否也給低透明組看
  //    false：只有高透明組看到，新聞屬於高透明的「複合透明揭露」（v1.4.0 起採用，2026-12-17 定案）
  //    true ：四組都看到同一則（低透明組可能因此較能理解盈虧原因，縮小 MT2 的組間差異）
  NEWS_FOR_LOW_TRANSPARENCY: false,

  // 4) 同一裝置重複填答的處理（論文 3.2 節第 5 點）
  //    'warn' ：提示「此裝置已填答過」，但讓共用裝置的其他人可以按下繼續（資料會標記 prior_completion_flag = 1）
  //    'block'：直接擋下，不能再填
  //    'off'  ：不檢查
  DUPLICATE_CHECK: 'warn',

  // 5) 投資經驗篩選題（2026-12-17 定案：不篩選，D3 作為控制變數）
  //    true：同意後先問「實際金融投資經驗」（題目與選項沿用附錄三 D3），選「無經驗」者結束實驗、不分組
  //    false：不篩選，投資經驗只當背景變數（D3）
  SCREEN_REQUIRE_INVESTMENT_EXPERIENCE: false,
  SCREEN_OUT_MESSAGE: '感謝您的參與！本研究的研究對象為具實際金融投資經驗的成年人，因此本次無須繼續作答。',

  // 6) 知情同意書中的待填欄位（附錄一）。還沒填之前，網頁上會以紅字顯示提醒。
  CONSENT_FILL: {
    '【請填入，例如研究結束後保存 X 年】': '研究結束後保存 5 年',
    '研究生 Eric（【請填入聯絡方式】）': '研究生 Eric（m11532001@gapps.uch.edu.tw）',
    '指導教授 Leo（【請填入聯絡方式】）': '指導教授 Leo'
  },
  // 範例（填好後請把上面三行換成這樣）：
  //   '【請填入，例如研究結束後保存 X 年】': '研究結束後保存 5 年',
  //   '研究生 Eric（【請填入聯絡方式】）': '研究生 Eric（xxx@xxx.edu.tw）',

  // 7) 【待決定】前測後的最短總作答秒數門檻（論文 3.4 節 [待填入]）
  //    網頁不會因此擋人，只用來在試算表中自動標記 speed_flag，正式分析仍以論文準則為準。
  //    null = 尚未決定，不標記。
  MIN_TOTAL_SECONDS: null,

  // 連線逾時（毫秒）
  REQUEST_TIMEOUT_MS: 12000
};
