// 雲端同步設定：填入 Google Apps Script 網頁應用程式網址（…/exec）即啟用排行榜與老師後台。
// 留空時：在 Claude 上開啟使用 Claude 共享資料庫；在 GitHub Pages 上只保留個人紀錄（存在瀏覽器）。
window.CLOUD_URL = "https://script.google.com/macros/s/AKfycbwoknYh9Xgb-2P0bPAuhclaq7Mbky07j5u40dMR1v6WXycIacFfCR-7rl1OEDk2nkU/exec";

// 切換視窗偵測（九科共用，程式在 guard.js）。改完存檔、網站更新後就生效，不用動 Apps Script。
window.GUARD = {
  practice: 'stop',  // 自由練習、錯題本：'stop' 超過次數就停止（刷題中不可切換視窗）、'log' 只記錄並提醒、'off' 關閉
  exam: 'stop',      // 歷屆考題：同上；'stop' 會替學生自動交卷
  limit: 2,          // 'stop' 模式可以離開幾次：2＝第 3 次停止，0＝一離開就停止
  grace: 3,          // 離開幾秒以內不算（避免誤觸、跳出通知就被記錄）
  fullscreen: true   // 'stop' 模式在電腦上作答時進入全螢幕（手機、平板不使用）
};
