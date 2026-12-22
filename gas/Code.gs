/**
 * 統測刷題本（數學A／B／C、英文、數技、商概、會計、經濟）：雲端服務（Google Apps Script）
 *
 * 部署方式見 gas/README.md。
 * 指令（POST，內容為 JSON 文字；s 為科目代碼 "A"、"B"、"C"、"D"（數技）、"S"（商概）、"K"（會計）、"E"（經濟）或 "N"（英文），省略時為 "B"）：
 *   {a:"login", s, name, pin, data?}  登入；帳號不存在時自動建立。回傳 {ok, data}
 *   {a:"save",  s, name, pin, data}   儲存作答紀錄
 *   {a:"board", s, wk}                取得該週（週一日期 yyyy-mm-dd）排行榜資料
 *   {a:"admin", s, key}               老師後台：取得全部學生資料（key = 指令碼屬性 ADMIN_KEY）
 *
 * 帳號（暱稱＋密碼）各科共用，存在「數學B」工作表；
 * 數學B 的作答紀錄也在「數學B」，其他科分別在「數學C」「數學A」「數技」「商概」「會計」「經濟」「英文」工作表。
 * 工作表的標題列、時間都以繁體中文、台灣時間呈現；程式依欄位位置讀寫，不依標題文字。
 */
const SHEET = '數學B', OLD_SHEET = 'students';
const COLS = ['name', 'salt', 'hash', 'fails', 'lockUntil', 'created', 'updated', 'totN', 'totOK', 'wk', 'wN', 'wOK', 'log', 'extra'];
const C = Object.fromEntries(COLS.map((c, i) => [c, i + 1]));
const MAX_CELL = 49000;
const DCOLS = ['updated', 'totN', 'totOK', 'wk', 'wN', 'wOK', 'log', 'extra'];
const SUBJ_SHEET = { C: '數學C', A: '數學A', D: '數技', S: '商概', K: '會計', E: '經濟', N: '英文', W: '國文' }, OLD_SUBJ_SHEET = { C: 'students_C' };
/** 標題列（繁體中文） */
const LABEL = { name: '暱稱', salt: '鹽值（系統用）', hash: '密碼雜湊（系統用）', fails: '密碼連續錯誤次數', lockUntil: '鎖定到', created: '建立時間',
  updated: '最後作答時間', totN: '總題數', totOK: '總答對題數', wk: '本週（週一日期）', wN: '本週題數', wOK: '本週答對題數',
  log: '作答紀錄（系統用）', extra: '錯題與模擬考（系統用）' };
const TZ = 'Asia/Taipei';
/** 台灣時間文字，例如 2026-12-07 00:03:12 */
function twTime(ms) { return Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd HH:mm:ss'); }
/** 讀回時間：接受台灣時間文字、舊版 ISO 文字或毫秒數 */
function readTime(v) {
  const t = String(v || '').trim();
  if (!t) return 0;
  if (/^\d+$/.test(t)) return Number(t);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(t)) return Date.parse(t.replace(' ', 'T') + '+08:00');
  return Date.parse(t) || 0;
}
/** 取得工作表：舊英文名稱的工作表自動改名；標題列一律更新為中文 */
function getSheet(name, oldName, cols) {
  const ss = SpreadsheetApp.getActive();
  let s = ss.getSheetByName(name);
  if (!s && oldName) { s = ss.getSheetByName(oldName); if (s) s.setName(name); }
  if (!s) { s = ss.insertSheet(name); s.getRange('A:Z').setNumberFormat('@'); s.appendRow(cols.map(c => LABEL[c])); s.setFrozenRows(1); }
  else if (String(s.getRange(1, 1, 1, 1).getValues()[0][0]) !== LABEL.name) s.getRange(1, 1, 1, cols.length).setValues([cols.map(c => LABEL[c])]);
  return s;
}

function doGet() { return out({ ok: true, msg: '統測刷題本（數學A／B／C、英文、數技、商概、會計、經濟）雲端服務運作中' }); }

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return out({ ok: false, err: 'bad' }); }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return out({ ok: false, err: 'busy' });
  try {
    switch (req.a) {
      case 'login': return out(login(req));
      case 'save': return out(save(req));
      case 'board': return out(board(req));
      case 'admin': return out(admin(req));
      default: return out({ ok: false, err: 'bad' });
    }
  } catch (x) {
    return out({ ok: false, err: 'server', msg: String(x) });
  } finally {
    lock.releaseLock();
  }
}

function out(o) { o.v = 2; o.subs = 'B' + Object.keys(SUBJ_SHEET).join(''); return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sheet() {
  return getSheet(SHEET, OLD_SHEET, COLS);
}

/** 某科目的作答紀錄放在哪裡：數學B 與帳號同一列；其他科目在各自的工作表，以暱稱對應 */
function subj(req) { const c = String(req.s || 'B').toUpperCase(); return SUBJ_SHEET[c] ? c : 'B'; }
function subjSheet(code) {
  return getSheet(SUBJ_SHEET[code], OLD_SUBJ_SHEET[code], ['name'].concat(DCOLS));
}
function loc(code, auth, row, name, create) {
  if (code === 'B') return { s: auth, row: row, base: C.updated };
  const s = subjSheet(code);
  let r = findRow(s, name);
  if (!r && create) { s.appendRow([name, '', 0, 0, '', 0, 0, '', '']); r = s.getLastRow(); }
  return { s: s, row: r, base: 2 };
}

function findRow(s, name) {
  const last = s.getLastRow();
  if (last < 2) return 0;
  const v = s.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === name) return i + 2;
  return 0;
}

function hashPin(salt, pin) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pin, Utilities.Charset.UTF_8));
}

function cleanName(n) { return String(n || '').normalize('NFKC').trim().toLowerCase().slice(0, 20); }

/** 驗證帳密；連續錯 5 次鎖 10 分鐘。回傳 {row} 或 {err} */
function verify(s, name, pin, create) {
  if (!name) return { err: 'name' };
  if (!/^\d{4}$/.test(String(pin || ''))) return { err: 'pin' };
  let row = findRow(s, name);
  const now = Date.now();
  if (!row) {
    if (!create) return { err: 'pin' };
    const salt = Utilities.getUuid();
    s.appendRow([name, salt, hashPin(salt, pin), 0, '', twTime(now), '', 0, 0, '', 0, 0, '', '']);
    return { row: s.getLastRow(), created: true };
  }
  const r = s.getRange(row, 1, 1, COLS.length).getValues()[0];
  const lockUntil = readTime(r[C.lockUntil - 1]);
  if (lockUntil > now) return { err: 'locked', wait: Math.ceil((lockUntil - now) / 60000) };
  if (hashPin(String(r[C.salt - 1]), String(pin)) !== String(r[C.hash - 1])) {
    const f = (Number(r[C.fails - 1]) || 0) + 1;
    if (f >= 5) { s.getRange(row, C.fails).setValue(0); s.getRange(row, C.lockUntil).setValue(twTime(now + 10 * 60000)); }
    else s.getRange(row, C.fails).setValue(f);
    return { err: 'pin' };
  }
  if (Number(r[C.fails - 1])) s.getRange(row, C.fails).setValue(0);
  return { row };
}

/** 讀出某一列的作答紀錄（L = loc() 的結果） */
function readData(L) {
  const r = L.s.getRange(L.row, L.base, 1, DCOLS.length).getValues()[0];
  const g = k => r[DCOLS.indexOf(k)];
  if (!String(g('updated') || '')) return null;
  let extra = {};
  try { extra = JSON.parse(String(g('extra') || '{}')); } catch (x) {}
  return { log: String(g('log') || ''), wrong: extra.wrong || {}, mastered: extra.mastered || {}, exams: extra.exams || [] };
}

function writeData(L, d) {
  if (!d || typeof d !== 'object') return;
  const log = String(d.log || '').slice(-MAX_CELL);
  const extra = JSON.stringify({ wrong: d.wrong || {}, mastered: d.mastered || {}, exams: (d.exams || []).slice(-60) });
  if (extra.length > MAX_CELL) throw new Error('extra too large');
  L.s.getRange(L.row, L.base, 1, DCOLS.length).setValues([[
    twTime(Date.now()), Number(d.totN) || 0, Number(d.totOK) || 0,
    String(d.wk || ''), Number(d.wN) || 0, Number(d.wOK) || 0, log, extra]]);
}

function login(req) {
  const s = sheet(), name = cleanName(req.name), code = subj(req);
  const v = verify(s, name, req.pin, true);
  if (v.err) return { ok: false, err: v.err, wait: v.wait };
  const L = loc(code, s, v.row, name, true);
  const old = v.created ? null : readData(L);
  if (!old) { if (req.data) writeData(L, req.data); return { ok: true, created: !!v.created, data: null }; }
  return { ok: true, data: old };
}

function save(req) {
  const s = sheet(), name = cleanName(req.name), code = subj(req);
  const v = verify(s, name, req.pin, false);
  if (v.err) return { ok: false, err: v.err, wait: v.wait };
  writeData(loc(code, s, v.row, name, true), req.data);
  return { ok: true };
}

/** 取出某科目全部列，統一成 {name, d:{updated,totN,...}} */
function allRows(code) {
  const s = code === 'B' ? sheet() : subjSheet(code), last = s.getLastRow();
  if (last < 2) return [];
  const base = code === 'B' ? C.updated : 2;
  const names = s.getRange(2, 1, last - 1, 1).getValues();
  const v = s.getRange(2, base, last - 1, DCOLS.length).getValues();
  return v.map((r, i) => ({ name: String(names[i][0]), d: Object.fromEntries(DCOLS.map((k, j) => [k, r[j]])) }));
}

function board(req) {
  const wk = String(req.wk || '');
  if (!wk) return { ok: true, rows: [] };
  const rows = allRows(subj(req)).filter(x => String(x.d.wk) === wk && Number(x.d.wN) > 0)
    .map(x => ({ nick: x.name, n: Number(x.d.wN), ok: Number(x.d.wOK) }));
  return { ok: true, rows };
}

function admin(req) {
  const key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!key || String(req.key || '') !== key) { Utilities.sleep(1500); return { ok: false, err: 'key' }; }
  return { ok: true, rows: allRows(subj(req)).map(x => { let extra = {}; try { extra = JSON.parse(String(x.d.extra || '{}')); } catch (e) {}
    return { name: x.name, updated: x.d.updated ? new Date(readTime(x.d.updated)).toISOString() : '', log: String(x.d.log || ''), wrong: extra.wrong || {}, exams: extra.exams || [] }; }) };
}
