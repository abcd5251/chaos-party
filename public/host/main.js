import { Renderer, VW, VH } from './render.js';
import { Sfx } from './audio.js';
import { drawBlob } from '/shared/blob.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const canvas = $('game');
const sfx = new Sfx();
const renderer = new Renderer(canvas, sfx);

let ws = null;
let init = null;
let prev = null, cur = null;
let prevAt = 0, curAt = 0;
let lastMode = null;
let lastResultsKey = '';

function fit() {
  const s = Math.min(innerWidth / VW, innerHeight / VH);
  stage.style.transform = `scale(${s})`;
  stage.style.left = `${(innerWidth - VW * s) / 2}px`;
  stage.style.top = `${(innerHeight - VH * s) / 2}px`;
  renderer.resize();
}
addEventListener('resize', fit);
fit();

function send(o) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(o));
}

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => {
    $('conn').classList.add('hidden');
    send({ t: 'hello', role: 'host' });
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'init') {
      init = m;
      renderer.setInit(m);
      $('qr').innerHTML = m.qr;
      $('url').textContent = m.url;
      $('url').classList.toggle('long', m.url.length > 36);
      $('wifi').textContent = m.online ? '🌐 Wi-Fi、熱點、4G/5G 都能加入' : '手機要連同一個 Wi-Fi';
    } else if (m.t === 's') {
      prev = cur; prevAt = curAt;
      cur = m; curAt = performance.now();
      renderer.ingest(m, curAt / 1000);
      onState(m);
    }
  };
  ws.onclose = () => {
    $('conn').classList.remove('hidden');
    setTimeout(connect, 1000);
  };
}
connect();

function onState(s) {
  if (s.m !== lastMode) {
    lastMode = s.m;
    sfx.setMode(s.m);
    if (s.m === 'lobby') sfx.setPhase(-1);
    $('lobby').classList.toggle('hidden', s.m !== 'lobby');
    $('results').classList.toggle('hidden', s.m !== 'results');
  }
  if (s.m === 'lobby') {
    const min = init?.minPlayers ?? 2, max = init?.maxPlayers ?? 8;
    const need = Math.max(0, min - s.pl.length);
    $('startBtn').disabled = need > 0;
    $('needHint').textContent = need > 0
      ? `還差 ${need} 位玩家才能開始（可以加電腦玩家）`
      : s.pl.length >= max ? `已滿 ${max} 人，可以開始了！` : `${s.pl.length} 位玩家，可以開始了！（最多 ${max} 人）`;
    $('botAdd').disabled = s.pl.length >= max;
    $('botRemove').disabled = !s.pl.some((p) => p.b);
  }
  if (s.m === 'results' && s.res) {
    const key = JSON.stringify(s.res);
    if (key !== lastResultsKey) { lastResultsKey = key; renderResults(s.res); }
  }
}

function avatar(slot, size, opts = {}) {
  const c = document.createElement('canvas');
  const dpr = 2;
  c.width = size * dpr; c.height = size * dpr;
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);
  drawBlob(ctx, size / 2, size * 0.88, size * 0.34, init.colors[slot].hex, { fy: 0.4, ...opts });
  return c;
}

function fmtTime(s) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderResults(res) {
  const podium = $('podium');
  podium.innerHTML = '';
  const top = [2, 1, 3].map((pl) => res.filter((r) => r.pl === pl));
  // 並列時合併名字
  top.forEach((group, idx) => {
    const pl = [2, 1, 3][idx];
    if (!group.length) { const d = document.createElement('div'); d.className = 'pod'; d.style.width = '260px'; podium.appendChild(d); return; }
    const d = document.createElement('div');
    d.className = `pod p${pl}`;
    d.appendChild(avatar(group[0].c, 160, { face: pl === 1 ? 'happy' : 'normal' }));
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = group.map((g) => g.n).join('、');
    nm.style.color = init.colors[group[0].c].hex;
    d.appendChild(nm);
    const b = document.createElement('div');
    b.className = 'block';
    b.innerHTML = `<div class="no">${['🥇', '🥈', '🥉'][pl - 1]}</div><div class="st"></div>`;
    b.querySelector('.st').textContent = `⚔️ ${group[0].k} 擊殺`;
    d.appendChild(b);
    podium.appendChild(d);
  });
  const rk = $('ranking');
  rk.innerHTML = '';
  const maxK = Math.max(...res.map((r) => r.k));
  for (const r of res) {
    const row = document.createElement('div');
    row.className = 'rk';
    row.style.borderLeftColor = init.colors[r.c].hex;
    const pl = document.createElement('span'); pl.className = 'pl'; pl.textContent = `#${r.pl}`;
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = (r.b ? '🤖' : '') + r.n + (maxK > 0 && r.k === maxK ? ' 👊' : '');
    const st = document.createElement('span'); st.className = 'st'; st.textContent = `⚔️${r.k}　⏱${fmtTime(r.tm)}`;
    row.append(pl, nm, st);
    rk.appendChild(row);
  }
}

// ---------- 按鈕與鍵盤 ----------
function unlockAudio() {
  sfx.unlock();
  $('soundHint').classList.add('hidden');
}
addEventListener('pointerdown', unlockAudio);
addEventListener('keydown', unlockAudio);

$('startBtn').onclick = () => send({ t: 'start' });
$('againBtn').onclick = () => send({ t: 'again' });
$('botAdd').onclick = () => send({ t: 'bot+' });
$('botRemove').onclick = () => send({ t: 'bot-' });
$('muteBtn').onclick = () => { $('muteBtn').textContent = sfx.toggleMute() ? '🔇' : '🔊'; };
$('muteBtn').textContent = sfx.muted ? '🔇' : '🔊';
$('fsBtn').onclick = toggleFs;

function toggleFs() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}

// 測試模式：網址加 ?debug，遊戲中按 1~9、0、- 直接觸發災難
const DEBUG = new URLSearchParams(location.search).has('debug');
const DEBUG_KEYS = { 1: 'fire', 2: 'meteor', 3: 'collapse', 4: 'flood', 5: 'boulder', 6: 'lightning', 7: 'tornado', 8: 'crates', 9: 'ice', 0: 'reverse', '=': 'shrink' };

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const mode = cur?.m;
  if (DEBUG && mode === 'playing' && DEBUG_KEYS[e.key]) { send({ t: 'debug', type: DEBUG_KEYS[e.key] }); return; }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (mode === 'lobby') send({ t: 'start' });
    else if (mode === 'results') send({ t: 'again' });
  } else if (e.key === 'b' || e.key === 'B' || e.key === '+') send({ t: 'bot+' });
  else if (e.key === 'n' || e.key === 'N' || e.key === '-') send({ t: 'bot-' });
  else if (e.key === 'm' || e.key === 'M') $('muteBtn').click();
  else if (e.key === 'f' || e.key === 'F') toggleFs();
});

// ---------- 主迴圈 ----------
let lastFrame = performance.now();
function frame(t) {
  const dt = Math.min(0.05, (t - lastFrame) / 1000);
  lastFrame = t;
  const interval = curAt - prevAt || 33;
  const alpha = Math.min(1, (t - curAt) / interval);
  renderer.draw(t / 1000, dt, prev, cur, alpha);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
