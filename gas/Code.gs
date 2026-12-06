/**
 * 統測數學B／數學C 刷題本：雲端服務（Google Apps Script）
 *
 * 部署方式見 gas/README.md。
 * 指令（POST，內容為 JSON 文字；s 為科目 "B" 或 "C"，省略時為 "B"）：
 *   {a:"login", s, name, pin, data?}  登入；帳號不存在時自動建立。回傳 {ok, data}
 *   {a:"save",  s, name, pin, data}   儲存作答紀錄
 *   {a:"board", s, wk}                取得該週（週一日期 yyyy-mm-dd）排行榜資料
 *   {a:"admin", s, key}               老師後台：取得全部學生資料（key = 指令碼屬性 ADMIN_KEY）
 *
 * 帳號（暱稱＋密碼）兩科共用，存在 students 工作表；
 * 數學B 的作答紀錄也在 students，數學C 的作答紀錄在 students_C。
 */
const SHEET = 'students';
const COLS = ['name', 'salt', 'hash', 'fails', 'lockUntil', 'created', 'updated', 'totN', 'totOK', 'wk', 'wN', 'wOK', 'log', 'extra'];
const C = Object.fromEntries(COLS.map((c, i) => [c, i + 1]));
const MAX_CELL = 49000;
const DCOLS = ['updated', 'totN', 'totOK', 'wk', 'wN', 'wOK', 'log', 'extra'];
const SUBJ_SHEET = { C: 'students_C' };

function doGet() { return out({ ok: true, msg: '統測數學B／C 刷題本 雲端服務運作中' }); }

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

function out(o) { o.v = 2; return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sheet() {
  const ss = SpreadsheetApp.getActive();
  let s = ss.getSheetByName(SHEET);
  if (!s) { s = ss.insertSheet(SHEET); s.appendRow(COLS); s.setFrozenRows(1); s.getRange('A:Z').setNumberFormat('@'); }
  return s;
}

/** 某科目的作答紀錄放在哪裡：數學B 與帳號同一列；其他科目在各自的工作表，以暱稱對應 */
function subj(req) { const c = String(req.s || 'B').toUpperCase(); return SUBJ_SHEET[c] ? c : 'B'; }
function subjSheet(code) {
  const ss = SpreadsheetApp.getActive(), nm = SUBJ_SHEET[code];
  let s = ss.getSheetByName(nm);
  if (!s) { s = ss.insertSheet(nm); s.appendRow(['name'].concat(DCOLS)); s.setFrozenRows(1); s.getRange('A:Z').setNumberFormat('@'); }
  return s;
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
    new Date().toISOString(), Number(d.totN) || 0, Number(d.totOK) || 0,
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
    return { name: x.name, updated: String(x.d.updated), log: String(x.d.log || ''), wrong: extra.wrong || {}, exams: extra.exams || [] }; }) };
}
