/**
 * 統測數學B 刷題本：雲端服務（Google Apps Script）
 *
 * 部署方式見 gas/README.md。
 * 指令（POST，內容為 JSON 文字）：
 *   {a:"login", name, pin, data?}  登入；帳號不存在時自動建立。回傳 {ok, data}
 *   {a:"save",  name, pin, data}   儲存作答紀錄
 *   {a:"board", wk}                取得該週（週一日期 yyyy-mm-dd）排行榜資料
 *   {a:"admin", key}               老師後台：取得全部學生資料（key = 指令碼屬性 ADMIN_KEY）
 */
const SHEET = 'students';
const COLS = ['name', 'salt', 'hash', 'fails', 'lockUntil', 'created', 'updated', 'totN', 'totOK', 'wk', 'wN', 'wOK', 'log', 'extra'];
const C = Object.fromEntries(COLS.map((c, i) => [c, i + 1]));
const MAX_CELL = 49000;

function doGet() { return out({ ok: true, msg: '統測數學B 刷題本 雲端服務運作中' }); }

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

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sheet() {
  const ss = SpreadsheetApp.getActive();
  let s = ss.getSheetByName(SHEET);
  if (!s) { s = ss.insertSheet(SHEET); s.appendRow(COLS); s.setFrozenRows(1); s.getRange('A:Z').setNumberFormat('@'); }
  return s;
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
    s.appendRow([name, salt, hashPin(salt, pin), 0, 0, new Date(now).toISOString(), '', 0, 0, '', 0, 0, '', '']);
    return { row: s.getLastRow(), created: true };
  }
  const r = s.getRange(row, 1, 1, COLS.length).getValues()[0];
  const lockUntil = Number(r[C.lockUntil - 1]) || 0;
  if (lockUntil > now) return { err: 'locked', wait: Math.ceil((lockUntil - now) / 60000) };
  if (hashPin(String(r[C.salt - 1]), String(pin)) !== String(r[C.hash - 1])) {
    const f = (Number(r[C.fails - 1]) || 0) + 1;
    if (f >= 5) { s.getRange(row, C.fails).setValue(0); s.getRange(row, C.lockUntil).setValue(now + 10 * 60000); }
    else s.getRange(row, C.fails).setValue(f);
    return { err: 'pin' };
  }
  if (Number(r[C.fails - 1])) s.getRange(row, C.fails).setValue(0);
  return { row };
}

function readData(s, row) {
  const r = s.getRange(row, 1, 1, COLS.length).getValues()[0];
  let extra = {};
  try { extra = JSON.parse(String(r[C.extra - 1] || '{}')); } catch (x) {}
  return { log: String(r[C.log - 1] || ''), wrong: extra.wrong || {}, mastered: extra.mastered || {}, exams: extra.exams || [] };
}

function writeData(s, row, d) {
  if (!d || typeof d !== 'object') return;
  const log = String(d.log || '').slice(-MAX_CELL);
  const extra = JSON.stringify({ wrong: d.wrong || {}, mastered: d.mastered || {}, exams: (d.exams || []).slice(-60) });
  if (extra.length > MAX_CELL) throw new Error('extra too large');
  s.getRange(row, C.updated, 1, 8).setValues([[
    new Date().toISOString(), Number(d.totN) || 0, Number(d.totOK) || 0,
    String(d.wk || ''), Number(d.wN) || 0, Number(d.wOK) || 0, log, extra]]);
}

function login(req) {
  const s = sheet(), name = cleanName(req.name);
  const v = verify(s, name, req.pin, true);
  if (v.err) return { ok: false, err: v.err, wait: v.wait };
  if (v.created) { if (req.data) writeData(s, v.row, req.data); return { ok: true, created: true, data: null }; }
  return { ok: true, data: readData(s, v.row) };
}

function save(req) {
  const s = sheet(), name = cleanName(req.name);
  const v = verify(s, name, req.pin, false);
  if (v.err) return { ok: false, err: v.err, wait: v.wait };
  writeData(s, v.row, req.data);
  return { ok: true };
}

function board(req) {
  const s = sheet(), wk = String(req.wk || ''), last = s.getLastRow();
  if (last < 2 || !wk) return { ok: true, rows: [] };
  const v = s.getRange(2, 1, last - 1, COLS.length).getValues();
  const rows = v.filter(r => String(r[C.wk - 1]) === wk && Number(r[C.wN - 1]) > 0)
    .map(r => ({ nick: String(r[0]), n: Number(r[C.wN - 1]), ok: Number(r[C.wOK - 1]) }));
  return { ok: true, rows };
}

function admin(req) {
  const key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!key || String(req.key || '') !== key) { Utilities.sleep(1500); return { ok: false, err: 'key' }; }
  const s = sheet(), last = s.getLastRow();
  if (last < 2) return { ok: true, rows: [] };
  const v = s.getRange(2, 1, last - 1, COLS.length).getValues();
  return { ok: true, rows: v.map(r => { let extra = {}; try { extra = JSON.parse(String(r[C.extra - 1] || '{}')); } catch (x) {}
    return { name: String(r[0]), updated: String(r[C.updated - 1]), log: String(r[C.log - 1] || ''), wrong: extra.wrong || {}, exams: extra.exams || [] }; }) };
}
