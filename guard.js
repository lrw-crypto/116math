/* 切換視窗偵測（九科共用）
 *
 * 作答中切換到其他視窗、分頁或 App（包含縮小視窗、鎖定螢幕、離開全螢幕）時，記下次數與離開時間。
 * 「停止」模式下，超過允許次數就結束練習，或替學生自動交卷。設定在根目錄 config.js 的 window.GUARD。
 *
 * 網頁只知道「學生離開這一頁多久」，不知道他去看了什麼，也沒有權限真的擋住切換。
 *
 * 每次刷題存成一筆 { t 開始時間, m 模式 p練習／w錯題／e考題, y 學年度, n 作答題數, ok 答對題數, d 全程秒數,
 *                  c 切換次數, s 離開秒數, x 結束方式, sp 疑似分割畫面秒數 }，放在 D.fx。
 */
(() => {
const CFG = Object.assign({ practice: 'log', exam: 'stop', limit: 2, grace: 3, fullscreen: true }, window.GUARD || {});
CFG.limit = Math.max(0, Math.floor(+CFG.limit || 0)); CFG.grace = Math.max(0, +CFG.grace || 0);
const MODE = { p: 'practice', w: 'practice', e: 'exam' }, modeOf = m => CFG[MODE[m]];

const LONG = 1800;      /* 練習中離開超過 30 分鐘，視為這次練習已經結束 */
const HOVER = 60000;    /* 焦點在網址列等處、但滑鼠還在頁面上活動：60 秒內都算人還在 */
const IDLE = 900000;    /* 15 分鐘沒有任何操作，就不再阻止螢幕自動鎖定 */
const SLOT = '~fx';     /* 雲端的 Code.gs 只保留 log／wrong／mastered／exams 四個欄位，紀錄放在 wrong 的這個保留鍵，就不必更新 Apps Script */
const ENDS = { d: '完成', k: '因切換視窗停止', q: '放棄', a: '中途離開' };

const IPAD = /iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
const DESK = !IPAD && matchMedia('(hover: hover) and (pointer: fine)').matches;

const p2 = n => String(n).padStart(2, '0');
const fmt = v => { const s = Math.round(+v || 0); return s < 60 ? `${s} 秒` : s < 3600 ? `${Math.floor(s / 60)} 分${s % 60 ? ' ' + p2(s % 60) + ' 秒' : ''}` : `${Math.floor(s / 3600)} 小時 ${p2(Math.floor(s % 3600 / 60))} 分`; };
const num = v => Math.max(0, Math.min(1e7, Math.round(+v) || 0));

/* ---------- 存檔格式 ---------- */
const clean = r => ({ t: Math.round(+r.t / 1000) * 1000, m: MODE[r.m] ? r.m : 'p', y: num(r.y), n: num(r.n), ok: num(r.ok), d: num(r.d), c: num(r.c), s: num(r.s), x: ENDS[r.x] ? r.x : '', sp: num(r.sp) });
const enc = r => [Math.round(r.t / 1000).toString(36), r.m, r.y || '', r.n, r.ok, r.d, r.c, r.s, r.a ? 'a' : r.x, r.sp || ''].join('|');
const dec = v => String(v || '').split(',').filter(Boolean).slice(-400).map(x => { const [t, m, y, n, ok, d, c, s, e, sp] = x.split('|'); return clean({ t: parseInt(t, 36) * 1000, m, y, n, ok, d, c, s, x: e, sp }); }).filter(r => r.t > 0);
const unpack = wrong => wrong && wrong[SLOT] ? dec(wrong[SLOT].v) : [];

/* ---------- 顯示 ---------- */
const css = document.createElement('style');
css.textContent = `#fxcover{background:var(--bg);z-index:10}.fxd h2{font-size:22px;margin:0 0 10px}.fxd ul{margin:0 0 16px;padding-inline-start:1.3em}.fxd li{margin:6px 0}
.fxnote{font-size:14px;color:var(--sub);margin:12px 0 0;border-top:1px dashed var(--line);padding-top:10px}
.fxbad{color:var(--red);font-weight:700}
html:has(#fxzoom){overflow:hidden}#fxzoom{position:fixed;inset:0;z-index:9;background:var(--bg);overflow:auto;-webkit-overflow-scrolling:touch}#fxzoom img{display:block;margin:0 auto;background:#fff;max-width:none}#fxzoom .btn{position:fixed;right:12px;top:12px;z-index:1}`;
document.head.appendChild(css);

const what = r => r.m === 'e' ? `${r.y} 學年度考題` : r.m === 'w' ? '錯題重練' : '自由練習';
const tag = (c, s) => c ? `<span class="fxbad">${c} 次</span>・${fmt(s)}` : '0 次';
const when = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
/** 每次刷題的紀錄表（我的紀錄、老師後台共用） */
function table(list, max, now) {
  const L = (list || []).slice(-max).reverse();
  if (!L.length) return '<p class="muted">還沒有紀錄。</p>';
  return `<div class="scroll"><table class="qt" style="width:100%"><thead><tr><th>時間</th><th>內容</th><th>切換視窗</th><th>答對／作答</th><th>全程</th><th>狀態</th></tr></thead><tbody>${L.map(r => {
    const half = r.m === 'e' && (r.x === 'q' || r.x === 'a' || !r.x);   /* 沒交卷的考題不計對錯 */
    return `<tr><td>${when(r.t)}</td><td>${what(r)}</td><td>${tag(r.c, r.s)}</td><td>${half ? '—' : r.ok} / ${r.n}</td><td>${fmt(r.d)}</td><td>${r === now ? '進行中' : ENDS[r.x] || (r.m === 'e' ? '沒有交卷' : '沒按結束')}${r.sp ? `<br><span class="fxbad">疑似分割畫面 ${fmt(r.sp)}</span>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
}
/** 某個時間點之後的合計 */
function since(list, t0) { const L = (list || []).filter(r => r.t >= t0); return { k: L.length, c: L.reduce((a, r) => a + r.c, 0), s: L.reduce((a, r) => a + r.s, 0) }; }
const cell = w => w.k ? tag(w.c, w.s) : '—';
/** 歷屆考題成績表的「切換視窗」欄；舊成績沒有這項資料 */
const examCell = e => e.c == null ? '—' : tag(num(e.c), num(e.s)) + (e.k ? '・已停止' : '');
/** 結算畫面 */
function sum(r) {
  if (!r) return '';
  return `<div class="verdict ${r.c ? 'no' : 'ok'}" style="margin:0 auto 18px;max-width:460px">${r.x === 'k' ? '因為切換視窗，這次練習已停止。<br>' : ''}${r.c ? `切換視窗 ${r.c} 次，共離開 ${fmt(r.s)}` : '沒有切換視窗'}${r.sp ? `<br>疑似使用分割畫面 ${fmt(r.sp)}` : ''}<br><span style="font-weight:400">全程 ${fmt(r.d)}</span></div>`;
}
const rule = m => CFG.limit ? `前 ${CFG.limit} 次離開會警告，第 ${CFG.limit + 1} 次自動停止${m === 'e' ? '並交卷' : ''}` : `一離開就自動停止${m === 'e' ? '並交卷' : ''}`;
function note(m) {
  m = m[0]; const k = modeOf(m); if (k !== 'log' && k !== 'stop') return '';
  return `<p class="fxnote">作答時切換到其他視窗、分頁或 App，次數與時間會記錄在成績裡，老師也看得到。${k === 'stop' ? rule(m) + '。' : ''}</p>`;
}
function box(id, html, btn, cb, no, stay) {
  const o = document.getElementById(id); if (o) o.remove();
  const d = document.createElement('div'); d.className = 'dlg'; d.id = id;
  d.innerHTML = `<div class="fxd" role="alertdialog" aria-modal="true">${html}<div class="row"><button class="btn" data-ok>${btn}</button>${no ? `<button class="btn ghost" data-no>${no}</button>` : ''}</div></div>`;
  document.body.appendChild(d); const b = d.querySelector('[data-ok]'); b.focus({ preventScroll: true });
  const t0 = performance.now(), quick = () => performance.now() - t0 < 400;   /* 點回視窗的那一下不要順手把提醒按掉 */
  b.onclick = () => { if (quick()) return; if (!stay) d.remove(); if (cb) cb(); };
  if (no) d.querySelector('[data-no]').onclick = () => d.remove();
  return d;
}
const drop = id => { const o = document.getElementById(id); if (o) o.remove(); };

window.FocusGuard = host => {
  if (CFG.practice === 'off' && CFG.exam === 'off') return null;   /* 全部關閉：頁面回到沒有這項功能的樣子 */
  /* host：{ data() 取得 D, save() 存檔並排程上傳, state(m) 'live' 作答中／'idle' 在看別頁／'none' 已結束, stop() 停止作答 } */
  let cur = null, mode = '', away = null, more = false, act = 0, foc = true, fsOn = false, inp = Date.now(), spN = 0, spTold = false;

  /* 讀檔：上次離開後沒有回來的，標成「中途離開」；舊版網頁存進 wrong 的紀錄搬回 fx */
  { const d = host.data(); d.fx = Array.isArray(d.fx) ? d.fx.map(r => clean(r.a ? { ...r, x: 'a' } : r)).filter(r => r.t > 0) : []; if (d.wrong && d.wrong[SLOT]) merge({ wrong: d.wrong }); }

  function merge(x) {
    const got = unpack(x.wrong).concat(Array.isArray(x.fx) ? x.fx.map(clean).filter(r => r.t > 0) : []);
    if (x.wrong) delete x.wrong[SLOT];
    const L = host.data().fx, key = r => Math.round(r.t / 1000) + r.m, at = new Map(L.map(r => [key(r), r]));
    for (const r of got) { const o = at.get(key(r)); if (!o) { L.push(r); at.set(key(r), r); } else if (o !== cur && r.d > o.d) Object.assign(o, r); }
    L.sort((a, b) => a.t - b.t); if (L.length > 300) L.splice(0, L.length - 300);
  }
  function pack(wrong) { const L = host.data().fx.slice(-120); return L.length ? { ...wrong, [SLOT]: { n: 0, t: Date.now(), v: L.map(enc).join(',') } } : wrong; }

  /* 沒作答也沒離開過的練習不留紀錄（只是點進來看一下） */
  function put() { const L = host.data().fx; cur.d = Math.max(0, Math.round((Date.now() - cur.t) / 1000)); if (!L.includes(cur)) { if (!cur.n && !cur.c && cur.m !== 'e') return false; L.push(cur); } return true; }
  function keep() { if (put()) host.save(); }

  /* ---------- 一次刷題的開始與結束 ---------- */
  function start(m, y) {
    end(''); m = m[0]; mode = modeOf(m); if (mode !== 'log' && mode !== 'stop') return;
    let t = Math.floor(Date.now() / 1000) * 1000; while (host.data().fx.some(r => r.t === t)) t += 1000;   /* 開始的秒數就是這筆紀錄的編號 */
    cur = { t, m, y: y || 0, n: 0, ok: 0, d: 0, c: 0, s: 0, x: '', sp: 0 };
    away = null; more = false; act = 0; foc = true; inp = Date.now(); spN = 0; spTold = false;
    wake(); if (mode === 'stop' && DESK && CFG.fullscreen) goFs();
  }
  /** 結束這一次；n、ok 只有歷屆考題需要傳（練習已逐題累計） */
  function end(x, n, ok) {
    if (!cur) return null;
    if (away && !(away.fs && more)) { const sec = (Date.now() - away.t) / 1000; if (sec >= CFG.grace) { cur.s += Math.round(sec); if (!more) cur.c++; } }   /* 人還在外面就時間到 */
    away = null;
    const r = cur; if (n != null) r.n = n; if (ok != null) r.ok = ok; delete r.a;
    r.x = x === 'd' && mode === 'stop' && r.c > CFG.limit ? 'k' : x;
    keep(); cur = null; fsOn = false; drop('fxcover'); drop('fxzoom'); unwake(); leaveFs();
    return r;
  }
  function answer(ok) { if (!cur) return; cur.n++; if (ok) cur.ok++; put(); }   /* 呼叫的人接著會存檔 */
  function mark(n) { if (cur) cur.n = n; }

  /* ---------- 判斷人在不在 ---------- */
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const vis = () => document.visibilityState !== 'hidden';
  const focused = () => DESK ? document.hasFocus() : foc;
  const full = () => !(fsOn && !fsEl());

  /* away：離開的起點；away.fs 表示人在這一頁、只是離開了全螢幕。more：同一次離開還沒完全結束，不重複計次 */
  function sync() {
    if (!cur) return;
    const st = host.state(cur.m), now = Date.now();
    if (st === 'none') { end(''); return; }
    if (st !== 'live') { away = null; delete cur.a; drop('fxcover'); return; }
    if (!(vis() && (focused() || now - act < HOVER))) {
      if (!away) away = { t: vis() && act ? act : now };
      else if (away.fs) { away = { t: more ? now : away.t }; more = false; }
      if (mode === 'stop') cover();
      if (!vis()) left();
      return;
    }
    if (away && !away.fs) back();
    if (!cur) return;
    if (full()) { if (away) back(); if (cur && focused()) more = false; }
    else if (!away) { away = { t: now, fs: true }; cover(); }
  }
  /** 先存成「中途離開」：直接關掉分頁或被系統清掉時，紀錄仍在；有回來就取消 */
  function left() { if (!cur.a) { cur.a = 1; keep(); } }
  function back() {
    const sec = (Date.now() - away.t) / 1000, seen = !!cur.a, warned = away.fs && more; away = null; delete cur.a; drop('fxcover'); wake();
    if (warned) return;   /* 剛才已經結算並警告過，只是現在才回到全螢幕 */
    if (sec < CFG.grace) { if (seen) keep(); return; }
    if (cur.m !== 'e' && sec > LONG) {
      const m = cur.m, r = cur; r.d = Math.round((Date.now() - r.t) / 1000 - sec); r.x = 'a'; cur = null; host.save(); start(m); paint();
      box('fxdlg', `<h2>你離開了 ${fmt(sec)}</h2><p>先前的練習已經結算。接下來會算新的一次。</p>`, '繼續作答'); return;
    }
    cur.s += Math.round(sec); if (!more) cur.c++; more = !focused() || !full();   /* 還沒真的點回來又離開，算同一次 */
    keep(); paint();
    const e = cur.m === 'e';
    if (mode === 'stop' && cur.c > CFG.limit) {
      const c = cur.c; host.stop();
      box('fxdlg', `<h2>${e ? '考試' : '練習'}已停止</h2><p>你${c > 1 ? `第 ${c} 次` : ''}切換視窗，剛剛離開 ${fmt(sec)}。${e ? '系統已經用目前的作答交卷，' : ''}成績會註明是因為切換視窗而停止。</p>`, '看結果'); return;
    }
    const rest = CFG.limit - cur.c;
    const msg = `<h2>你剛剛離開了 ${fmt(sec)}</h2><p>${mode === 'stop' ? `第 ${cur.c} 次警告。${rest ? `再離開 ${rest + 1} 次` : '下一次離開'}就會自動停止${e ? '並交卷' : ''}。` : `這是第 ${cur.c} 次切換視窗${cur.c > 1 ? `，累計離開 ${fmt(cur.s)}` : ''}，已經記錄在這次的成績裡。`}</p>`;
    if (full()) box('fxdlg', msg, '繼續作答'); else { away = { t: Date.now(), fs: true }; cover(msg); }
  }
  /** 停止模式：人不在時把題目遮住。msg：回來了但還沒回到全螢幕，直接在遮罩上顯示警告 */
  function cover(msg) {
    const fs = !full(), k = msg ? 'warn' : fs ? 'fs' : 'out', o = document.getElementById('fxcover'); if (o && o.dataset.k === k) return;
    drop('fxdlg');
    box('fxcover', msg || `<h2>${fs ? '你離開了全螢幕' : '作答已暫停'}</h2><p>${fs ? '回到全螢幕才能繼續作答。' : '回到這裡就能繼續作答。'}離開超過 ${CFG.grace} 秒會記錄成一次切換視窗${cur.m === 'e' ? '，考試時間仍在計算' : ''}。</p>`, fs ? '回到全螢幕，繼續作答' : '繼續作答', () => {
      if (!full()) goFs(); else { foc = true; act = Date.now(); sync(); } }, '', true).dataset.k = k;
  }
  function paint(r) {
    r = r || cur; const h = document.querySelector('#app .qh'); if (!r || !h) return;
    let t = h.querySelector('.fxt'); if (!t) { t = document.createElement('span'); h.appendChild(t); }
    t.className = 'tag fxt' + (r.c ? ' old' : ''); t.textContent = r.c ? `切換視窗 ${r.c} 次・離開 ${fmt(r.s)}` : '切換視窗 0 次';
  }

  /* ---------- 全螢幕（只在電腦的停止模式；iPhone 不支援，iPad 往下滑就會退出，容易誤判） ---------- */
  function goFs() {
    const el = document.documentElement, f = el.requestFullscreen || el.webkitRequestFullscreen; if (!f) return;
    const no = () => { fsOn = false; sync(); };   /* 被瀏覽器拒絕：不強制，照樣可以作答 */
    try { const p = f.call(el); if (p && p.catch) p.catch(no); } catch (e) { no(); }
  }
  function leaveFs() { if (!fsEl()) return; const f = document.exitFullscreen || document.webkitExitFullscreen; try { const p = f.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
  const onFs = () => { if (cur && mode === 'stop' && fsEl()) fsOn = true; sync(); };
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(n => document.addEventListener(n, onFs));

  /* ---------- 螢幕保持開啟：不然手機看題目、算草稿時自動鎖定，會被當成離開 ---------- */
  let wl = null, wlAt = 0;
  async function wake() {
    if (!cur || wl || !vis() || !navigator.wakeLock || Date.now() - wlAt < 2000) return; wlAt = Date.now();
    try { const w = await navigator.wakeLock.request('screen'); if (!cur) return void w.release(); wl = w; w.addEventListener('release', () => { if (wl === w) wl = null; }); } catch (e) {}
  }
  function unwake() { const w = wl; wl = null; wlAt = 0; if (w) w.release().catch(() => {}); }

  /* ---------- 平板、手機的分割畫面：由「頁面寬高比」與「螢幕寬高比」推算，只記錄、不停止 ---------- */
  function split() {
    if (DESK || !screen.width || !screen.height) return false;
    const o = screen.orientation && screen.orientation.type, land = o ? /^landscape/.test(o) : Math.abs(window.orientation || 0) === 90;
    const a = Math.max(screen.width, screen.height), b = Math.min(screen.width, screen.height), de = document.documentElement;
    const r = (de.clientWidth / (land ? a : b)) / (de.clientHeight / (land ? b : a));   /* 相除後不受縮放影響；正常約 1.0～1.6 */
    return r < 0.78 || r > 1.9;
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('visibilitychange', () => { if (vis()) { if (!DESK) foc = true; wake(); } sync(); });
  window.addEventListener('pagehide', () => { if (cur && host.state(cur.m) === 'live') { if (!away) away = { t: Date.now() }; left(); } });
  window.addEventListener('pageshow', sync);
  window.addEventListener('blur', () => { act = 0; foc = false; sync(); });
  window.addEventListener('focus', () => { act = 0; foc = true; sync(); });
  const used = e => {
    if (!cur || (e.type === 'pointermove' && !e.movementX && !e.movementY)) return;
    inp = Date.now(); if (!wl && inp - wlAt > 30000) wake();
    const soft = e.type === 'pointermove' || e.type === 'wheel';
    if (!DESK) { if (!foc && !soft) { foc = true; sync(); } } else if (!document.hasFocus() && !(soft && mode === 'stop')) { act = inp; if (away) sync(); }
  };
  ['pointerdown', 'pointermove', 'touchstart', 'wheel', 'keydown'].forEach(n => window.addEventListener(n, used, { passive: true, capture: true }));
  setInterval(() => {
    if (!cur) return; sync(); if (!cur || away || host.state(cur.m) !== 'live') return;
    if (wl && Date.now() - inp > IDLE) unwake();
    spN = split() ? spN + 1 : 0;
    if (spN > 3) { cur.sp++; if (!spTold) { spTold = true; box('fxdlg', '<h2>請關閉分割畫面</h2><p>看起來你正在用分割畫面作答，使用時間會記錄在這次的成績裡。</p>', '知道了'); } }
  }, 1000);
  /* 站內換頁（回首頁、換科目）是正常結束，不算中途離開；放大附圖改在原頁開啟，不必另開分頁 */
  window.addEventListener('click', e => {
    const a = cur && !e.defaultPrevented && e.target.closest && e.target.closest('a[href]'); if (!a) return;
    if (a.target === '_blank' && a.querySelector('img')) {
      e.preventDefault(); drop('fxzoom'); const z = document.createElement('div'); z.id = 'fxzoom'; z.innerHTML = '<button class="btn">關閉</button><img alt="放大的附圖">';
      const im = z.querySelector('img'); im.onload = () => { im.style.width = Math.max(im.naturalWidth, innerWidth < 700 ? innerWidth * 1.4 : 0) + 'px'; }; im.src = a.href;
      z.querySelector('button').onclick = () => z.remove(); document.body.appendChild(z);
    } else if (!a.target && a.origin === location.origin && a.pathname !== location.pathname) end('');
  });

  return {
    start, end, answer, mark, paint, pack, merge, unpack, sum, note, since, cell, examCell,
    table: (list, max) => table(list, max, cur),
    on: () => !!cur,
    /** 開始前說明規則：停止模式才需要 */
    brief(m, go) {
      m = m[0]; if (modeOf(m) !== 'stop') return go();
      box('fxbrief', `<h2>開始前先看規則</h2><ul>${DESK && CFG.fullscreen ? '<li>作答時會進入全螢幕，按 Esc 離開也算離開。</li>' : '<li>請關閉分割畫面、懸浮視窗，並開啟勿擾模式。</li>'}<li>切換視窗、分頁或 App、縮小、鎖定螢幕，超過 ${CFG.grace} 秒就算離開一次。</li><li>${rule(m)}。</li><li>離開次數與時間會記錄，老師看得到。</li></ul>`, m === 'e' ? '開始考試' : '開始練習', go, '先不要');
    },
    short: r => r ? `切換視窗 ${r.c} 次${r.c ? '・離開 ' + fmt(r.s) : ''}` : ''
  };
};
})();
