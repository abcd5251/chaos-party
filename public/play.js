import { drawBlob, drawHearts, shade } from '/shared/blob.js';

const $ = (id) => document.getElementById(id);

// ---------- 身分（重新整理也能回到同一個角色） ----------
let clientId = localStorage.getItem('cp-id');
if (!clientId) {
  clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  localStorage.setItem('cp-id', clientId);
}
const nameInput = $('nameInput');
nameInput.value = localStorage.getItem('cp-name') || `玩家${Math.floor(Math.random() * 90 + 10)}`;
nameInput.addEventListener('input', () => localStorage.setItem('cp-name', nameInput.value.trim()));

let ws = null;
let lobby = { m: 'lobby', taken: [], cols: [] };
let me = null; // 最新的 'you'
let prevMe = null;
let wantPicker = false;
let deathShownAt = 0;

function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

function show(id) {
  for (const s of ['scrConnecting', 'scrJoin', 'scrPad']) $(s).classList.toggle('hidden', s !== id);
}

function connect() {
  show('scrConnecting');
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => send({ t: 'hello', role: 'phone', id: clientId });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'lobby') { lobby = m; renderPicker(); refreshScreen(); }
    else if (m.t === 'you') onYou(m);
    else if (m.t === 'err') { $('joinErr').textContent = m.m; }
    else if (m.t === 'buzz') { try { navigator.vibrate?.(m.v); } catch {} if (m.v[0] >= 100) hurtFlash(); }
    else if (m.t === 'kicked') { ws.onclose = null; show('scrConnecting'); document.querySelector('#scrConnecting p').textContent = '這個角色已在另一個分頁開啟'; }
  };
  ws.onclose = () => setTimeout(connect, 1000);
}
connect();

function refreshScreen() {
  if (!me || !me.j || wantPicker) {
    show('scrJoin');
    const canJoin = ['lobby', 'results'].includes(lobby.m);
    $('joinBusy').classList.toggle('hidden', canJoin);
    $('colorGrid').style.opacity = canJoin ? 1 : 0.4;
  } else {
    show('scrPad');
  }
}

// ---------- 選顏色 ----------
function renderPicker() {
  const grid = $('colorGrid');
  if (!lobby.cols?.length) return;
  if (grid.children.length !== lobby.cols.length) {
    grid.innerHTML = '';
    lobby.cols.forEach((hex, slot) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.setProperty('--sc', hex);
      const c = document.createElement('canvas');
      c.width = 160; c.height = 140;
      const ctx = c.getContext('2d');
      drawBlob(ctx, 80, 128, 46, hex, { fy: 0.4, seed: slot });
      const o = document.createElement('div');
      o.className = 'owner';
      b.append(c, o);
      b.onclick = () => pick(slot);
      grid.appendChild(b);
    });
  }
  [...grid.children].forEach((b, slot) => {
    const t = lobby.taken.find((x) => x.s === slot);
    const mine = me?.j && me.s === slot;
    b.classList.toggle('taken', !!t && !t.b && !mine);
    b.classList.toggle('bot', !!t && !!t.b);
    b.classList.toggle('mine', !!mine);
    b.querySelector('.owner').textContent = mine ? '✔ 你' : t ? (t.b ? `🤖${t.n}` : t.n) : lobby.names?.[slot] || '';
  });
}

function pick(slot) {
  if (!['lobby', 'results'].includes(lobby.m)) return;
  const t = lobby.taken.find((x) => x.s === slot);
  if (t && !t.b && !(me?.j && me.s === slot)) { $('joinErr').textContent = '這個顏色已經有人選了'; return; }
  const name = nameInput.value.trim() || nameInput.placeholder;
  localStorage.setItem('cp-name', name);
  $('joinErr').textContent = '';
  wantPicker = false;
  send({ t: 'join', n: name, c: slot });
  tryWakeLock();
}

// ---------- 搖桿 ----------
const zone = $('stickZone'), base = $('stickBase'), knob = $('stickKnob');
const RADIUS = 60;
let stickId = null, ox = 0, oy = 0, vec = { x: 0, y: 0 }, lastSent = { x: 9, y: 9 }, lastSentAt = 0;
zone.classList.add('idle');

function zoneXY(e) {
  const r = zone.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}
zone.addEventListener('pointerdown', (e) => {
  if (stickId !== null) return;
  stickId = e.pointerId;
  try { zone.setPointerCapture(e.pointerId); } catch {}
  [ox, oy] = zoneXY(e);
  base.style.left = `${ox}px`;
  base.style.top = `${oy}px`;
  zone.classList.remove('idle');
  moveStick(e);
  tryWakeLock();
});
zone.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveStick(e); });
const endStick = (e) => {
  if (e.pointerId !== stickId) return;
  stickId = null;
  vec = { x: 0, y: 0 };
  knob.style.transform = '';
  base.style.left = '';
  base.style.top = '';
  zone.classList.add('idle');
  sendStick(true);
};
zone.addEventListener('pointerup', endStick);
zone.addEventListener('pointercancel', endStick);
zone.addEventListener('lostpointercapture', endStick);

function moveStick(e) {
  const [x, y] = zoneXY(e);
  let dx = x - ox, dy = y - oy;
  const d = Math.hypot(dx, dy);
  if (d > RADIUS) { dx = (dx / d) * RADIUS; dy = (dy / d) * RADIUS; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  const dead = 0.12;
  const m = Math.min(1, d / RADIUS);
  vec = m < dead ? { x: 0, y: 0 } : { x: dx / RADIUS, y: dy / RADIUS };
  sendStick(false);
}

function sendStick(force) {
  const now = performance.now();
  const changed = Math.abs(vec.x - lastSent.x) > 0.04 || Math.abs(vec.y - lastSent.y) > 0.04;
  if (!force && (!changed || now - lastSentAt < 30)) return;
  lastSent = { ...vec };
  lastSentAt = now;
  send({ t: 'in', x: +vec.x.toFixed(2), y: +vec.y.toFixed(2) });
}
// 補送：確保最後的方向有送到
setInterval(() => { if (stickId !== null || keyVec()) sendStick(false); }, 50);

// ---------- 按鈕 ----------
function bindBtn(el, msg) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.classList.add('pressed');
    send({ t: msg });
    try { navigator.vibrate?.(12); } catch {}
  });
  const up = () => el.classList.remove('pressed');
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindBtn($('btnAtk'), 'a');
bindBtn($('btnDash'), 'd');

// 電腦測試用：WASD / 方向鍵 + J(揍) K(衝刺)
const keys = new Set();
function keyVec() {
  const x = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
  const y = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
  return x || y ? { x, y } : null;
}
addEventListener('keydown', (e) => {
  if (document.activeElement === nameInput) return;
  const k = e.key.toLowerCase();
  if (e.repeat) return;
  if (k === 'j' || k === ' ') send({ t: 'a' });
  else if (k === 'k' || k === 'shift') send({ t: 'd' });
  else { keys.add(k); const v = keyVec(); if (v && stickId === null) { const m = Math.hypot(v.x, v.y); vec = { x: v.x / m, y: v.y / m }; sendStick(true); } }
});
addEventListener('keyup', (e) => {
  keys.delete(e.key.toLowerCase());
  if (stickId !== null) return;
  const v = keyVec();
  if (v) { const m = Math.hypot(v.x, v.y); vec = { x: v.x / m, y: v.y / m }; } else vec = { x: 0, y: 0 };
  sendStick(true);
});

// iOS：避免捲動、縮放
document.addEventListener('touchmove', (e) => { if (e.target.closest('#scrPad')) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

let wakeLock = null;
async function tryWakeLock() {
  try { if (!wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wakeLock = null; tryWakeLock(); } });

// ---------- 狀態更新 ----------
const meCanvas = $('me');
const heartsCanvas = document.createElement('canvas');
heartsCanvas.width = 240; heartsCanvas.height = 60;
heartsCanvas.style.width = '120px'; heartsCanvas.style.height = '30px';
$('hearts').appendChild(heartsCanvas);

function hurtFlash() {
  const f = $('hurtFlash');
  f.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
}

function onYou(m) {
  prevMe = me;
  me = m;
  if (!m.j) { refreshScreen(); renderPicker(); return; }
  if (prevMe?.j !== 1) wantPicker = false;
  refreshScreen();
  renderPicker();
  const hex = lobby.cols?.[m.s] || '#b06bff';
  document.documentElement.style.setProperty('--c', hex);
  document.documentElement.style.setProperty('--cd', shade(hex, -0.65));

  // 頭像與血量
  const ctx = meCanvas.getContext('2d');
  ctx.clearRect(0, 0, 96, 96);
  drawBlob(ctx, 48, m.g ? 92 : 88, 30, hex, { ghost: !!m.g, fy: 0.4, face: m.f ? 'ouch' : 'normal', seed: m.s });
  $('myName').textContent = m.n;
  const hc = heartsCanvas.getContext('2d');
  hc.clearRect(0, 0, 240, 60);
  // 3 顆心寬 40、間距 1.25 倍：中心放在 70，最左邊的心才不會被切到
  if (m.m !== 'lobby') drawHearts(hc, 70, 34, 40, m.hp, 6, 1.25);
  $('hearts').style.visibility = m.m === 'lobby' ? 'hidden' : 'visible';

  if (prevMe?.j && m.hp < prevMe.hp && m.m === 'playing') hurtFlash();

  renderHudRight(m);
  renderStatus(m);
  renderButtons(m);
  renderOverlay(m);
}

function fmt(s) { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

let hudKey = '';
function renderHudRight(m) {
  const key = [m.m, m.vip, m.m === 'playing' ? m.rt : '', m.alive, m.cnt].join('|');
  if (key === hudKey) return;
  hudKey = key;
  const el = $('hudRight');
  el.innerHTML = '';
  if (m.m === 'lobby') {
    const c = document.createElement('button');
    c.className = 'mini-btn ghost';
    c.textContent = '🎨 換色';
    c.onclick = () => { wantPicker = true; refreshScreen(); };
    el.appendChild(c);
    if (m.vip) {
      const b = document.createElement('button');
      b.className = 'mini-btn';
      b.textContent = '▶ 開始';
      b.disabled = m.cnt < m.min;
      b.onclick = () => send({ t: 'start' });
      el.appendChild(b);
    }
  } else if (m.m === 'playing' || m.m === 'countdown') {
    const t = document.createElement('span');
    t.className = 'pill';
    t.textContent = `⏱ ${fmt(m.rt)}`;
    const a = document.createElement('span');
    a.className = 'pill';
    a.textContent = `存活 ${m.alive}`;
    el.append(t, a);
  }
}

function renderStatus(m) {
  const el = $('statusBar');
  el.className = 'status';
  let text = '';
  if (m.m === 'lobby') {
    const need = m.min - m.cnt;
    if (need > 0) text = `⏳ 還差 ${need} 位玩家才能開始（目前 ${m.cnt} 人）`;
    else text = m.vip ? `✅ 你是房主👑，${m.cnt} 人到齊就按「開始」` : `✅ 已加入！目前 ${m.cnt} 人，等房主開始`;
  }
  else if (m.m === 'countdown') text = '準備開始…看大螢幕！';
  else if (m.m === 'playing') {
    if (m.g) text = m.bc > 0 ? '👻 幽靈模式：炸彈裝填中…' : '👻 幽靈模式：按 💣 丟炸彈搗蛋！';
    else if (m.f) text = '😱 掉下去了！';
    else if (m.ev) { text = `⚠️ ${m.ev.i} ${m.ev.n}！`; el.classList.add('warn'); }
    else if (m.po) { text = '☠️ 毒霧中！每 2.5 秒扣半顆心，撐住！'; el.classList.add('warn'); }
    else if (m.rev) { text = '🔄 控制反轉中！上下左右顛倒！'; el.classList.add('rev'); }
    else if (m.ice) text = '🧊 地板超滑，小心煞不住！';
    else text = '💪 活下去！眼睛看大螢幕';
  } else if (m.m === 'ending') text = '🏁 比賽結束！';
  else if (m.m === 'results') text = '🏆 看大螢幕的結果！';
  el.textContent = text;
}

function renderButtons(m) {
  const atk = $('btnAtk'), dash = $('btnDash');
  const ghost = !!m.g;
  atk.querySelector('.ic').textContent = ghost ? '💣' : '👊';
  atk.querySelector('.lb').textContent = ghost ? '炸彈' : '揍人';
  atk.querySelector('.cd').style.height = `${(ghost ? m.bc : m.pc) * 100}%`;
  dash.querySelector('.cd').style.height = `${(ghost ? 1 : m.dc) * 100}%`;
  dash.classList.toggle('off', ghost);
  atk.classList.toggle('off', ghost && m.m !== 'playing');
}

let overlayKey = '';
function renderOverlay(m) {
  const el = $('overlay');
  let key = '', html = '', solid = false;
  if (m.m === 'countdown') {
    key = `cd${m.cd}`;
    html = `<div class="big">${m.cd > 0 ? m.cd : 'GO!'}</div><div class="msg">準備！</div>`;
  } else if (m.m === 'playing' && m.g && prevMe && prevMe.a && !m.a) {
    deathShownAt = performance.now();
  }
  if (m.m === 'playing' && m.g && performance.now() - deathShownAt < 2600) {
    key = 'dead';
    html = `<div class="big">💀</div><div class="msg">你被淘汰了！第 ${m.pl} 名</div><div class="sub">變成幽靈繼續搗蛋：移動並按 💣 丟炸彈！</div>`;
  } else if (m.m === 'ending') {
    key = `end${m.pl}`;
    html = m.pl === 1 ? '<div class="big">🏆</div><div class="msg">你贏了！！</div>' : '<div class="big">🏁</div><div class="msg">比賽結束！</div>';
  } else if (m.m === 'results') {
    solid = true;
    key = `res${m.pl}${m.vip}${m.k}`;
    const medal = ['🥇', '🥈', '🥉'][m.pl - 1] || '🎉';
    html = `<div class="big">${medal}</div><div class="msg">第 ${m.pl ?? '-'} 名</div><div class="sub">⚔️ 擊倒 ${m.k} 人</div>` +
      (m.vip ? '<button class="mini-btn" id="againBtn">🔁 回大廳再來一局</button>' : '<div class="sub">等房主開下一局…</div>');
  }
  if (key === overlayKey) return;
  overlayKey = key;
  el.classList.toggle('hidden', !key);
  el.classList.toggle('solid', solid);
  el.innerHTML = html;
  const again = el.querySelector('#againBtn');
  if (again) again.onclick = () => send({ t: 'again' });
}
