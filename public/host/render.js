// 大螢幕繪圖。邏輯解析度 1920x1080，依視窗縮放。

import { drawBlob, drawHearts, drawHeart, shade, rgba } from '/shared/blob.js';

export const VW = 1920;
export const VH = 1080;
const FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei","Heiti TC",system-ui,sans-serif';
const T_OK = 0, T_WARN = 1, T_HOLE = 2, T_GONE = 3, T_SWARN = 4;
const DEPTH = 24; // 地板厚度
const PILLAR_H = 46;
const PILLAR_R = 26; // 圓柱半徑（和伺服器 config.js 的 PILLAR_R 一樣）
const PIT_PAD = 26; // 尖刺坑比平台大一圈
const CRATE_H = 34;
const R = 22;

const LAYOUT = {
  game: { x: 258, y: 170, s: 1.3 },
  lobby: { x: 842, y: 236, s: 0.94 },
};

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const easeOutBack = (t) => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

function sprite(size, stops) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 文字太長就縮小字級，讓它塞得進 maxW
function fitSize(ctx, text, size, maxW, weight = 800) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const w = ctx.measureText(text).width;
  return w > maxW ? Math.max(12, Math.floor(size * maxW / w)) : size;
}

function outlinedText(ctx, text, x, y, size, color = '#fff', stroke = '#1a1033', weight = 900, lw = null) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw ?? Math.max(3, size * 0.16);
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export class Renderer {
  constructor(canvas, sfx) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sfx = sfx;
    this.lay = { ...LAYOUT.lobby };
    this.particles = [];
    this.texts = [];
    this.decals = [];
    this.strikes = [];
    this.rings = [];
    this.trails = new Map();
    this.shakeAmt = 0;
    this.flash = 0;
    this.banner = null;
    this.feed = [];
    this.big = null;
    this.cardHit = new Map();
    this.lastHp = new Map();
    this.sprites = {
      flame: sprite(64, [[0, 'rgba(255,252,210,1)'], [0.25, 'rgba(255,210,70,0.95)'], [0.6, 'rgba(255,100,20,0.55)'], [1, 'rgba(255,40,0,0)']]),
      glow: sprite(64, [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]),
      smoke: sprite(64, [[0, 'rgba(70,60,90,0.55)'], [1, 'rgba(70,60,90,0)']]),
    };
    this.shapes = Array.from({ length: 22 }, (_, i) => ({
      x: hash(i) * VW, y: hash(i + 50) * VH, s: 30 + hash(i + 9) * 90,
      kind: i % 4, rot: hash(i + 3) * 6, vr: (hash(i + 4) - 0.5) * 0.3,
      vy: -6 - hash(i + 7) * 14, col: ['#ff4d5e', '#ff9a2e', '#ffd93b', '#3ddc84', '#2fd3f5', '#5b6cff', '#b06bff', '#ff6fcf', '#a3e635', '#b0703f'][i % 10],
    }));
    this.stars = Array.from({ length: 90 }, (_, i) => ({ x: hash(i * 3.1) * VW, y: hash(i * 7.7) * VH, s: 0.6 + hash(i) * 1.8, p: hash(i * 1.3) * 6 }));
    this.resize();
  }

  setInit(init) {
    this.init = init;
    this.T = init.tile;
    this.cols = init.cols;
    this.rows = init.rows;
    this.W = init.cols * init.tile;
    this.H = init.rows * init.tile;
    this.colors = init.colors.map((c) => c.hex);
    this.maxHp = init.maxHp;
    this.tileAnim = Array.from({ length: this.cols * this.rows }, () => ({ s: 0, prev: 0, t0: -10 }));
    this.tileD = this.tileAnim.map((_, i) => {
      const dx = ((i % this.cols) + 0.5) * this.T / (this.W / 2) - 1;
      const dy = (Math.floor(i / this.cols) + 0.5) * this.T / (this.H / 2) - 1;
      return Math.hypot(dx, dy);
    });
    this.arR = 1;
    this.arW = 0;
    this.ringFalls = [];
    this.spikeHits = [];
    this.pit = this.makePit();
    this.cracks = this.tileAnim.map((_, i) => {
      const segs = [];
      const n = 3 + Math.floor(hash(i) * 3);
      for (let k = 0; k < n; k++) {
        let a = hash(i * 7 + k) * Math.PI * 2;
        let x = this.T / 2 + (hash(i * 3 + k) - 0.5) * 10, y = this.T / 2 + (hash(i * 5 + k) - 0.5) * 10;
        const pts = [[x, y]];
        for (let j = 0; j < 3; j++) {
          a += (hash(i * 13 + k * 5 + j) - 0.5) * 1.3;
          x += Math.cos(a) * this.T * 0.17;
          y += Math.sin(a) * this.T * 0.17;
          pts.push([x, y]);
        }
        segs.push(pts);
      }
      return segs;
    });
  }

  resize() {
    const s = Math.min(innerWidth / VW, innerHeight / VH);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.k = Math.min(s * dpr, 1.6);
    this.canvas.width = Math.round(VW * this.k);
    this.canvas.height = Math.round(VH * this.k);
  }

  // 尖刺坑（只畫一次存起來）
  makePit() {
    const { W, H } = this;
    const pw = W + PIT_PAD * 2, ph = H + PIT_PAD * 2 + DEPTH;
    const cv = document.createElement('canvas');
    cv.width = pw * 2; cv.height = ph * 2;
    const c = cv.getContext('2d');
    c.scale(2, 2);
    const bg = c.createRadialGradient(pw / 2, ph / 2, 40, pw / 2, ph / 2, pw * 0.6);
    bg.addColorStop(0, '#2a1033');
    bg.addColorStop(1, '#0a0410');
    c.fillStyle = bg;
    roundRect(c, 0, 0, pw, ph, 48);
    c.fill();
    c.save();
    roundRect(c, 0, 0, pw, ph, 48);
    c.clip();
    const sx = 26, sy = 22;
    for (let row = 0, y = 10; y < ph + 20; row++, y += sy) {
      for (let x = (row % 2) * (sx / 2) - 6; x < pw + 20; x += sx) {
        const w = 15, h = 19;
        const g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
        g.addColorStop(0, '#5a5d73');
        g.addColorStop(0.45, '#e3e6f2');
        g.addColorStop(1, '#4a4c60');
        c.fillStyle = 'rgba(0,0,0,0.35)';
        c.beginPath(); c.ellipse(x, y + 2, w * 0.55, 3, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = g;
        c.beginPath(); c.moveTo(x - w / 2, y); c.lineTo(x, y - h); c.lineTo(x + w / 2, y); c.closePath(); c.fill();
        c.fillStyle = '#ff3b55';
        c.beginPath(); c.moveTo(x - 2.6, y - h + 6); c.lineTo(x, y - h); c.lineTo(x + 2.6, y - h + 6); c.closePath(); c.fill();
      }
    }
    // 越外面越暗，像很深的坑
    const v = c.createRadialGradient(pw / 2, ph / 2, Math.min(pw, ph) * 0.25, pw / 2, ph / 2, pw * 0.62);
    v.addColorStop(0, 'rgba(10,0,20,0.15)');
    v.addColorStop(1, 'rgba(10,0,20,0.6)');
    c.fillStyle = v;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = 'rgba(255,40,70,0.08)';
    c.fillRect(0, 0, pw, ph);
    c.restore();
    c.strokeStyle = '#3d1a4f';
    c.lineWidth = 6;
    roundRect(c, 3, 3, pw - 6, ph - 6, 46);
    c.stroke();
    return cv;
  }

  // ------------------------------------------------------------------ 收到新狀態
  ingest(s, now) {
    if (!this.init) return;
    this.arR = s.ar ?? 1;
    this.arW = s.aw || 0;
    for (let i = 0; i < s.ti.length; i++) {
      const v = s.ti.charCodeAt(i) - 48;
      const a = this.tileAnim[i];
      if (a.s !== v) { a.prev = a.s; a.s = v; a.t0 = now; }
    }
    for (const p of s.pl) {
      const last = this.lastHp.get(p.id);
      if (last !== undefined && p.hp < last && s.m === 'playing') this.cardHit.set(p.s, now);
      this.lastHp.set(p.id, p.hp);
    }
    for (const f of s.fx) this.onFx(f, s, now);
  }

  onFx(f, s, now) {
    const col = f.c >= 0 ? this.colors[f.c] : '#fff';
    const sfx = this.sfx;
    switch (f.k) {
      case 'punch':
        sfx.play(f.hit ? 'punchHit' : 'whoosh');
        break;
      case 'hit':
        if (f.soft) {
          this.burst(f.x, f.y - 30, 6, ['#fff', '#ffe066'], 160, 0.4, 3);
          sfx.play('boing');
        } else {
          this.burst(f.x, f.y - 30, 14, ['#fff', '#ffe066', col], 260, 0.6, 4);
          this.text(f.x, f.y - 70, f.src === 'punch' || f.src === 'bomb' || f.src === 'poison' ? '-½ ❤' : '-1 ❤', '#ff5577', 30);
          this.shake(f.src === 'punch' ? 3 : 6);
          sfx.play('hurt');
        }
        break;
      case 'ko':
        this.burst(f.x, f.y - 30, 40, [col, '#fff', shade(col, -0.3)], 420, 1.0, 6);
        this.ring(f.x, f.y, col, 120);
        this.text(f.x, f.y - 90, 'K.O.!', '#ffe066', 56, 1.4);
        this.feed.unshift({ msg: f.msg, c: f.c, kc: f.kc, t0: now });
        this.feed = this.feed.slice(0, 3);
        this.shake(10);
        this.flash = 0.25;
        sfx.play('ko');
        break;
      case 'fall':
        this.burst(f.x, f.y, 10, ['#d8cfc0', '#a99c88'], 120, 0.6, 4);
        sfx.play('fall');
        break;
      case 'spike':
        this.spikeHits.push({ x: f.x, y: f.y, t0: now });
        this.burst(f.x, f.y - 10, 16, ['#e3e6f2', '#8a8ea3', '#ff3b55', col], 260, 0.6, 4, -80);
        this.ring(f.x, f.y, '#ff3b55', 70);
        if (f.d) {
          this.text(f.x, f.y - 60, '尖刺 -1 ❤', '#ff4d6d', 34);
          this.shake(7);
          sfx.play('hurt');
        } else sfx.play('boing');
        break;
      case 'ringfall':
        this.ringFalls.push({ from: f.from, to: f.to, t0: now });
        this.shake(5);
        sfx.play('crash');
        break;
      case 'spawn':
        this.burst(f.x, f.y - 20, 16, ['#fff', col], 200, 0.6, 3);
        this.ring(f.x, f.y, col, 50);
        sfx.play('pop');
        break;
      case 'dash':
        this.burst(f.x, f.y, 8, ['#ffffff', '#e8e0d0'], 120, 0.4, 5, -40);
        sfx.play('dash');
        break;
      case 'bump':
        this.burst(f.x, f.y - 25, 8, ['#fff', '#ffe066'], 200, 0.4, 3);
        sfx.play('bump');
        break;
      case 'boom': {
        const c2 = f.ghost !== undefined ? this.colors[f.ghost] : '#ff8a2a';
        this.burst(f.x, f.y, 34, ['#fff3b0', '#ffb347', c2, '#ff5a1f'], 420, 0.8, 7);
        this.smoke(f.x, f.y, 10);
        this.ring(f.x, f.y, c2, f.r * 1.3);
        this.decals.push({ x: f.x, y: f.y, r: f.r * 0.8, t0: now, life: 4, kind: 'scorch' });
        this.shake(f.ghost !== undefined ? 6 : 11);
        sfx.play('boom');
        break;
      }
      case 'bolt':
        this.strikes.push({ x: f.x, y: f.y, t0: now, seed: Math.random() * 1000 });
        this.burst(f.x, f.y, 22, ['#ffffff', '#fff59a', '#8be9ff'], 380, 0.5, 4);
        this.ring(f.x, f.y, '#fff59a', 80);
        this.decals.push({ x: f.x, y: f.y, r: 40, t0: now, life: 3, kind: 'scorch' });
        this.flash = 0.45;
        this.shake(9);
        sfx.play('thunder');
        break;
      case 'shatter':
        this.burst(f.x, f.y - 20, 20, ['#8e8aa0', '#6c6880', '#b9b5c8'], 320, 0.8, 7);
        this.shake(6);
        sfx.play('crash');
        break;
      case 'bfall':
        this.burst(f.x, f.y, 10, ['#a99c88', '#8e8aa0'], 140, 0.5, 5);
        sfx.play('fallSmall');
        break;
      case 'thud':
        this.burst(f.x, f.y, 14, ['#e8dcc4', '#c8b89c'], 200, 0.5, 5);
        this.ring(f.x, f.y, '#ffffff', 50);
        this.shake(5);
        sfx.play('thud');
        break;
      case 'crate':
        this.burst(f.x, f.y - 20, 18, ['#d99a4e', '#a8692e', '#f0c27a'], 300, 0.7, 6);
        sfx.play('crack');
        break;
      case 'crateHit':
        this.burst(f.x, f.y - 20, 6, ['#d99a4e', '#a8692e'], 180, 0.4, 4);
        sfx.play('knock');
        break;
      case 'heal':
        this.burst(f.x, f.y - 20, 12, ['#ff5c7a', '#ffc2d1', '#fff'], 180, 0.7, 4, -120);
        this.text(f.x, f.y - 60, '+1 ❤', '#ff7a95', 32);
        sfx.play('heal');
        break;
      case 'heartSpawn':
        this.burst(f.x, f.y - 10, 10, ['#fff', '#ffc2d1'], 120, 0.5, 3);
        sfx.play('ding');
        break;
      case 'bombDrop':
        sfx.play('tick');
        break;
      case 'event':
        this.banner = { kind: 'event', icon: f.icon, name: f.name, desc: f.desc, t0: now, type: f.type };
        sfx.play('alarm');
        break;
      case 'phase':
        this.banner = { kind: 'phase', icon: ['🌱', '⚠️', '🔥', '💀'][f.i] || '⚠️', name: f.i === 0 ? '開始！' : `第 ${f.i + 1} 階段：${f.name}`, desc: ['', '災難會更頻繁、同時發生！', '大災難時刻！撐住！', '平台越來越小，撐到最後！'][f.i] || '', t0: now };
        sfx.play('phase');
        sfx.setPhase(f.i);
        break;
      case 'alarm':
        sfx.play('alarm');
        break;
      case 'countdown':
        this.feed = [];
        this.decals = [];
        this.ringFalls = [];
        this.spikeHits = [];
        this.big = { text: '準備！', t0: now, color: '#ffffff' };
        sfx.setPhase(0);
        break;
      case 'tick':
        this.big = { text: String(f.n), t0: now, color: '#ffe066' };
        sfx.play('beep');
        break;
      case 'go':
        this.big = { text: 'GO!', t0: now, color: '#3ddc84' };
        sfx.play('go');
        break;
      case 'end': {
        const names = f.winners.map((w) => w.n).join('、');
        this.big = {
          text: f.timeUp ? '時間到！' : '比賽結束！',
          sub: f.winners.length ? (f.winners.length > 1 ? `🏆 ${names} 並列冠軍！` : `🏆 ${names} 獲勝！`) : '全員陣亡…沒有贏家！',
          t0: now, color: '#ffe066', long: true,
        };
        this.banner = null;
        sfx.play('win');
        break;
      }
      default: break;
    }
  }

  // ------------------------------------------------------------------ 特效工具
  burst(x, y, n, colors, speed, life, size, vyBias = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.7 + vyBias, z: 0, vz: 120 + Math.random() * 200,
        life: life * (0.6 + Math.random() * 0.6), max: life, size: size * (0.6 + Math.random() * 0.8),
        col: colors[Math.floor(Math.random() * colors.length)], g: 600,
      });
    }
  }
  smoke(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({ x: x + Math.cos(a) * 20, y: y + Math.sin(a) * 14, vx: Math.cos(a) * 40, vy: Math.sin(a) * 30 - 30, z: 0, vz: 0, life: 1.2, max: 1.2, size: 40 + Math.random() * 30, smoke: true, g: 0 });
    }
  }
  ring(x, y, col, r) { this.rings.push({ x, y, col, r, t0: performance.now() / 1000 }); }
  text(x, y, text, col, size, life = 1.0) { this.texts.push({ x, y, text, col, size, t0: performance.now() / 1000, life }); }
  shake(a) { this.shakeAmt = Math.max(this.shakeAmt, a); }

  // ------------------------------------------------------------------ 每一幀
  draw(now, dt, prev, cur, alpha) {
    const ctx = this.ctx;
    ctx.setTransform(this.k, 0, 0, this.k, 0, 0);
    this.drawBackground(now, dt);
    if (!cur || !this.init) {
      ctx.textAlign = 'center';
      outlinedText(ctx, '連線中…', VW / 2, VH / 2, 60);
      return;
    }
    const target = cur.m === 'lobby' ? LAYOUT.lobby : LAYOUT.game;
    const lk = 1 - Math.exp(-dt * 5);
    this.lay.x = lerp(this.lay.x, target.x, lk);
    this.lay.y = lerp(this.lay.y, target.y, lk);
    this.lay.s = lerp(this.lay.s, target.s, lk);

    // 插值後的玩家與危險物
    const pmap = new Map((prev?.pl || []).map((p) => [p.id, p]));
    const players = cur.pl.map((p) => {
      const q = pmap.get(p.id);
      if (!q || Math.hypot(q.x - p.x, q.y - p.y) > 80) return p;
      return { ...p, x: lerp(q.x, p.x, alpha), y: lerp(q.y, p.y, alpha) };
    });
    const hmap = new Map((prev?.hz || []).filter((h) => h.id).map((h) => [h.id, h]));
    const hz = cur.hz.map((h) => {
      const q = h.id && hmap.get(h.id);
      if (!q) return h;
      return { ...h, x: lerp(q.x, h.x, alpha), y: lerp(q.y, h.y, alpha) };
    });

    this.shakeAmt *= Math.exp(-dt * 8);
    const sx = (Math.random() - 0.5) * this.shakeAmt * 2;
    const sy = (Math.random() - 0.5) * this.shakeAmt * 2;

    ctx.save();
    ctx.translate(this.lay.x + sx, this.lay.y + sy);
    ctx.scale(this.lay.s, this.lay.s);
    this.drawArena(now, dt, cur, players, hz);
    ctx.restore();

    // 全螢幕效果
    if (cur.rev) this.drawReverseTint(now);
    if (cur.po && cur.m === 'playing') this.drawPoisonTint(now);
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${this.flash})`;
      ctx.fillRect(0, 0, VW, VH);
      this.flash = Math.max(0, this.flash - dt * 2.5);
    }

    if (cur.m === 'lobby') this.drawLobbyHud(now, cur);
    else this.drawGameHud(now, cur);
  }

  drawBackground(now, dt) {
    const ctx = this.ctx;
    if (!this.bgGrad) {
      this.bgGrad = ctx.createRadialGradient(VW / 2, VH * 0.45, 100, VW / 2, VH / 2, VW * 0.75);
      this.bgGrad.addColorStop(0, '#3a2470');
      this.bgGrad.addColorStop(0.55, '#1e1240');
      this.bgGrad.addColorStop(1, '#0c0720');
    }
    ctx.fillStyle = this.bgGrad;
    ctx.fillRect(0, 0, VW, VH);
    for (const s of this.stars) {
      ctx.globalAlpha = 0.35 + 0.35 * Math.sin(now * 1.5 + s.p);
      ctx.fillStyle = '#fff';
      ctx.fillRect(s.x, s.y, s.s, s.s);
    }
    ctx.globalAlpha = 1;
    for (const sh of this.shapes) {
      sh.y += sh.vy * dt;
      sh.rot += sh.vr * dt;
      if (sh.y < -150) { sh.y = VH + 150; sh.x = Math.random() * VW; }
      ctx.save();
      ctx.translate(sh.x, sh.y);
      ctx.rotate(sh.rot);
      ctx.globalAlpha = 0.09;
      ctx.fillStyle = sh.col;
      ctx.strokeStyle = sh.col;
      ctx.lineWidth = 10;
      ctx.beginPath();
      if (sh.kind === 0) ctx.arc(0, 0, sh.s / 2, 0, Math.PI * 2);
      else if (sh.kind === 1) { ctx.moveTo(0, -sh.s / 2); ctx.lineTo(sh.s / 2, sh.s / 2); ctx.lineTo(-sh.s / 2, sh.s / 2); ctx.closePath(); }
      else if (sh.kind === 2) roundRect(ctx, -sh.s / 2, -sh.s / 2, sh.s, sh.s, sh.s * 0.2);
      else { ctx.arc(0, 0, sh.s / 2, 0, Math.PI * 2); ctx.globalAlpha = 0.12; ctx.stroke(); ctx.restore(); continue; }
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  isFloor(st) { return st === T_OK || st === T_WARN || st === T_SWARN; }

  // ------------------------------------------------------------------ 場地
  drawArena(now, dt, s, players, hz) {
    const ctx = this.ctx;
    const { T, W, H } = this;

    // 尖刺坑（平台外和洞裡看得到）
    ctx.save();
    ctx.shadowColor = 'rgba(255,60,90,0.35)';
    ctx.shadowBlur = 60;
    ctx.drawImage(this.pit, -PIT_PAD, -PIT_PAD, W + PIT_PAD * 2, H + PIT_PAD * 2 + DEPTH);
    ctx.restore();
    this.drawPitSigns(s);
    this.drawSpikeHits(now);

    this.drawCylinder(now);
    ctx.save();
    this.arenaPath();
    ctx.clip();
    this.drawTiles(now);
    if (s.ice) this.drawIce(now, hz.find((h) => h.k === 'ice'));
    this.drawDecals(now);
    for (const h of hz) if (h.k === 'flood') this.drawFlood(h, now);
    ctx.restore();
    this.drawRingWarn(now);
    this.drawRingFalls(now);
    if (hz.some((h) => h.k === 'storm')) {
      ctx.fillStyle = 'rgba(10,15,50,0.35)';
      ctx.fillRect(0, 0, W, H + DEPTH);
    }

    // 地面層危險提示
    for (const h of hz) {
      if (h.k === 'fire' && h.s === 'w') this.drawFireWarn(h, now);
      else if (h.k === 'meteor') this.drawMeteorTarget(h, now);
      else if (h.k === 'bolt') this.drawBoltMarker(h, now);
      else if (h.k === 'drop') this.drawDropShadow(h, now);
      else if (h.k === 'bomb') this.drawBomb(h, now);
      else if (h.k === 'bwarn') this.drawBoulderWarn(h, now);
      else if (h.k === 'tornado') this.drawTornadoGround(h, now);
    }
    this.drawPickups(s, now);

    // 依 y 排序的物件
    const ents = [];
    for (const i of s.pa) ents.push({ y: (Math.floor(i / this.cols) + 0.5) * T + 4, f: () => this.drawPillar(i) });
    for (const [i, hp] of s.cr) ents.push({ y: (Math.floor(i / this.cols) + 1) * T - 1, f: () => this.drawCrate(i, hp, now) });
    for (const p of players) if (!p.g) ents.push({ y: p.y + (p.fa > 0 ? -100 : 0), f: () => this.drawPlayer(p, now, s) });
    for (const h of hz) {
      if (h.k === 'boulder') ents.push({ y: h.y + 10, f: () => this.drawBoulder(h, now) });
      if (h.k === 'tornado') ents.push({ y: h.y, f: () => this.drawTornado(h, now) });
    }
    ents.sort((a, b) => a.y - b.y);
    for (const e of ents) e.f();

    // 上層
    for (const h of hz) {
      if (h.k === 'fire' && h.s === 'b') this.drawFireBurn(h, now);
      else if (h.k === 'meteor') this.drawMeteorRock(h, now);
      else if (h.k === 'drop') this.drawDropCrate(h, now);
    }
    this.drawStrikes(now);
    for (const p of players) if (p.g) this.drawGhost(p, now, s);
    this.drawParticles(now, dt);
    this.drawRings(now);
    this.drawTexts(now);
  }

  drawTiles(now) {
    const ctx = this.ctx;
    const { T, cols, rows } = this;
    // 洞不畫地板，直接露出下面的尖刺坑
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const a = this.tileAnim[i];
        const st = a.s;
        const x = c * T, y = r * T;
        const age = now - a.t0;
        if (st === T_HOLE || st === T_GONE) {
          if (age < 0.9 && this.isFloor(a.prev)) this.drawFallingTile(x, y, c, r, age);
          continue;
        }
        let ox = 0, oy = 0, alpha = 1;
        if (st === T_OK && a.prev === T_HOLE && age < 0.4) { const k = age / 0.4; oy = (1 - k) * 40; alpha = k; }
        const edge = this.arW && this.tileD[i] > this.arW;
        if (st === T_WARN || st === T_SWARN || edge) {
          const amp = st === T_WARN ? 2.4 : 1.6;
          ox = Math.sin(now * 61 + i) * amp;
          oy += Math.cos(now * 53 + i * 3) * amp * 0.6;
        }
        ctx.globalAlpha = alpha;
        const below = r < rows - 1 ? this.tileAnim[i + cols].s : T_GONE;
        if (!this.isFloor(below)) this.drawTileSide(x + ox, y + oy);
        this.drawTileTop(x + ox, y + oy, c, r);
        if (st === T_WARN) {
          const pulse = 0.5 + 0.5 * Math.sin(now * 14);
          ctx.fillStyle = `rgba(255,140,40,${0.25 + pulse * 0.3})`;
          ctx.fillRect(x + ox, y + oy, T, T);
          this.drawCracks(i, x + ox, y + oy);
        } else if (st === T_SWARN) {
          const pulse = Math.sin(now * 18) > 0 ? 1 : 0;
          ctx.fillStyle = `rgba(255,40,70,${0.25 + pulse * 0.35})`;
          ctx.fillRect(x + ox, y + oy, T, T);
          this.drawCracks(i, x + ox, y + oy);
        } else if (edge) this.drawCracks(i, x + ox, y + oy);
        ctx.globalAlpha = 1;
      }
    }
  }

  drawTileTop(x, y, c, r) {
    const ctx = this.ctx;
    const T = this.T;
    ctx.fillStyle = (c + r) % 2 ? '#fbf5ea' : '#efe4d3';
    ctx.fillRect(x, y, T + 0.5, T + 0.5);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillRect(x, y, T, 2);
    ctx.fillStyle = 'rgba(120,90,60,0.08)';
    ctx.fillRect(x, y + T - 2, T, 2);
    ctx.fillRect(x + T - 2, y, 2, T);
  }

  drawTileSide(x, y) {
    const ctx = this.ctx;
    const T = this.T;
    const g = ctx.createLinearGradient(0, y + T, 0, y + T + DEPTH);
    g.addColorStop(0, '#c4b398');
    g.addColorStop(1, '#7d6b55');
    ctx.fillStyle = g;
    ctx.fillRect(x, y + T, T + 0.5, DEPTH);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(x + T - 1, y + T, 1, DEPTH);
  }

  drawCracks(i, x, y) {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(90,50,20,0.75)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (const seg of this.cracks[i]) {
      ctx.moveTo(x + seg[0][0], y + seg[0][1]);
      for (let k = 1; k < seg.length; k++) ctx.lineTo(x + seg[k][0], y + seg[k][1]);
    }
    ctx.stroke();
  }

  drawFallingTile(x, y, c, r, age) {
    const ctx = this.ctx;
    const k = age / 0.9;
    const T = this.T;
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.translate(x + T / 2, y + T / 2 + k * k * 380);
    ctx.rotate((hash(c * 31 + r) - 0.5) * k * 1.2);
    ctx.scale(1 - k * 0.4, 1 - k * 0.4);
    this.drawTileSide(-T / 2, -T / 2);
    this.drawTileTop(-T / 2, -T / 2, c, r);
    ctx.restore();
  }

  drawDecals(now) {
    const ctx = this.ctx;
    this.decals = this.decals.filter((d) => now - d.t0 < d.life);
    for (const d of this.decals) {
      const a = 1 - (now - d.t0) / d.life;
      ctx.globalAlpha = a * 0.55;
      ctx.drawImage(this.sprites.smoke, d.x - d.r, d.y - d.r * 0.8, d.r * 2, d.r * 1.6);
    }
    ctx.globalAlpha = 1;
  }

  drawPillar(i) {
    const ctx = this.ctx;
    const T = this.T;
    const cx = ((i % this.cols) + 0.5) * T, cy = (Math.floor(i / this.cols) + 0.5) * T;
    const r = PILLAR_R, h = PILLAR_H;
    ctx.fillStyle = 'rgba(30,10,60,0.28)';
    ctx.beginPath();
    ctx.ellipse(cx + 5, cy + 5, r + 3, (r + 3) * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();
    // 柱身：左右暗、中間亮，看起來是圓的
    const g = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
    g.addColorStop(0, '#3a2d6c');
    g.addColorStop(0.4, '#7d6cc8');
    g.addColorStop(0.65, '#6a59b4');
    g.addColorStop(1, '#2f2459');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - h);
    ctx.lineTo(cx - r, cy);
    ctx.arc(cx, cy, r, Math.PI, 0, true);
    ctx.lineTo(cx + r, cy - h);
    ctx.closePath();
    ctx.fill();
    // 頂面
    ctx.fillStyle = '#a597e6';
    ctx.beginPath();
    ctx.arc(cx, cy - h, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#bfb3f5';
    ctx.beginPath();
    ctx.arc(cx, cy - h, r - 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8f80d6';
    ctx.font = `900 26px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', cx, cy - h + 1);
    ctx.textBaseline = 'alphabetic';
  }

  // ------------------------------------------------------------------ 圓柱平台
  arenaPath(r = this.arR) {
    const { W, H } = this;
    this.ctx.beginPath();
    this.ctx.ellipse(W / 2, H / 2, (W / 2) * r, (H / 2) * r, 0, 0, Math.PI * 2);
  }

  // 圓柱側面：從頂面下緣往下延伸 DEPTH
  drawCylinder(now) {
    const ctx = this.ctx;
    const { W, H } = this;
    const cx = W / 2, cy = H / 2, A = (W / 2) * this.arR, B = (H / 2) * this.arR;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + DEPTH + 16, A + 4, B + 4, 0, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createLinearGradient(cx - A, 0, cx + A, 0);
    g.addColorStop(0, '#5b4a37');
    g.addColorStop(0.3, '#a8957a');
    g.addColorStop(0.5, '#c9b89b');
    g.addColorStop(0.72, '#a08d72');
    g.addColorStop(1, '#4f4030');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx + A, cy);
    ctx.lineTo(cx + A, cy + DEPTH);
    ctx.ellipse(cx, cy + DEPTH, A, B, 0, 0, Math.PI);
    ctx.lineTo(cx - A, cy);
    ctx.ellipse(cx, cy, A, B, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,20,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy + DEPTH * 0.55, A, B, 0, 0.05, Math.PI - 0.05);
    ctx.stroke();
    // 頂面邊緣亮線
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, A - 1, B - 1, 0, 0.02, Math.PI - 0.02);
    ctx.stroke();
  }

  // 快掉的外圈：紅色閃爍
  drawRingWarn(now) {
    if (!this.arW) return;
    const ctx = this.ctx;
    const { W, H } = this;
    const pulse = Math.sin(now * 16) > 0 ? 1 : 0;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(W / 2, H / 2, (W / 2) * this.arR, (H / 2) * this.arR, 0, 0, Math.PI * 2);
    ctx.ellipse(W / 2, H / 2, (W / 2) * this.arW, (H / 2) * this.arW, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,40,70,${0.22 + pulse * 0.3})`;
    ctx.fill('evenodd');
    ctx.setLineDash([14, 9]);
    ctx.lineDashOffset = -now * 40;
    ctx.strokeStyle = 'rgba(255,230,90,0.95)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(W / 2, H / 2, (W / 2) * this.arW, (H / 2) * this.arW, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 外圈格子一塊一塊掉下去
  drawRingFalls(now) {
    const { T, cols } = this;
    this.ringFalls = this.ringFalls.filter((f) => now - f.t0 < 1.4);
    for (const f of this.ringFalls) {
      for (let i = 0; i < this.tileD.length; i++) {
        const d = this.tileD[i];
        if (d <= f.to || d > f.from + 0.04) continue;
        const st = this.tileAnim[i].s;
        if (st === T_HOLE || st === T_GONE) continue;
        const age = now - f.t0 - hash(i * 3.7) * 0.45;
        if (age < 0 || age > 0.9) continue;
        this.drawRingPiece(i, f, age);
      }
    }
  }

  // 一塊外圈碎片：只保留這格原本在「掉落那一圈」裡的部分，跟著往下掉
  drawRingPiece(i, f, age) {
    const ctx = this.ctx;
    const { T, cols, W, H } = this;
    const c = i % cols, r = Math.floor(i / cols);
    const tx = (c + 0.5) * T, ty = (r + 0.5) * T;
    const k = age / 0.9;
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.translate(tx, ty + k * k * 380);
    ctx.rotate((hash(c * 31 + r) - 0.5) * k * 1.2);
    ctx.scale(1 - k * 0.4, 1 - k * 0.4);
    ctx.beginPath();
    ctx.ellipse(W / 2 - tx, H / 2 - ty, (W / 2) * f.from, (H / 2) * f.from, 0, 0, Math.PI * 2);
    ctx.ellipse(W / 2 - tx, H / 2 - ty, (W / 2) * f.to, (H / 2) * f.to, 0, 0, Math.PI * 2);
    ctx.clip('evenodd');
    this.drawTileTop(-T / 2, -T / 2, c, r);
    ctx.fillStyle = 'rgba(255,40,70,0.25)';
    ctx.fillRect(-T / 2, -T / 2, T, T);
    this.drawCracks(i, -T / 2, -T / 2);
    ctx.restore();
  }

  // 掉下去的地方冒出尖刺
  drawSpikeHits(now) {
    const ctx = this.ctx;
    this.spikeHits = this.spikeHits.filter((h) => now - h.t0 < 0.8);
    for (const h of this.spikeHits) {
      const k = (now - h.t0) / 0.8;
      const up = Math.min(1, k * 5);
      ctx.save();
      ctx.globalAlpha = 1 - Math.max(0, k - 0.6) / 0.4;
      for (let j = -2; j <= 2; j++) {
        const x = h.x + j * 13, hh = (30 - Math.abs(j) * 6) * up;
        const g = ctx.createLinearGradient(x - 7, 0, x + 7, 0);
        g.addColorStop(0, '#5a5d73'); g.addColorStop(0.45, '#f0f2fa'); g.addColorStop(1, '#4a4c60');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(x - 7, h.y + 6); ctx.lineTo(x, h.y + 6 - hh); ctx.lineTo(x + 7, h.y + 6); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#ff3b55';
        ctx.beginPath(); ctx.moveTo(x - 2.5, h.y + 6 - hh + 7); ctx.lineTo(x, h.y + 6 - hh); ctx.lineTo(x + 2.5, h.y + 6 - hh + 7); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
  }

  // 四個角落的警告牌：掉下去會扣血
  drawPitSigns(s) {
    if (this.arR < 0.999 && s.m === 'playing') return; // 平台縮小後坑很明顯，就不擋畫面
    const ctx = this.ctx;
    const { W, H } = this;
    ctx.textAlign = 'center';
    for (const [x, y] of [[62, 26], [W - 62, 26], [62, H - 6], [W - 62, H - 6]]) {
      outlinedText(ctx, '☠️ 尖刺坑', x, y, 20, '#ffd6dc', '#3a0812', 900, 5);
      outlinedText(ctx, '掉下去 -1 ❤', x, y + 22, 16, '#ff8597', '#3a0812', 800, 4);
    }
  }

  drawCrate(i, hp, now) {
    const ctx = this.ctx;
    const T = this.T;
    const x = (i % this.cols) * T + 4, y = Math.floor(i / this.cols) * T + 4;
    const w = T - 8;
    ctx.fillStyle = 'rgba(40,20,10,0.25)';
    ctx.fillRect(x + 3, y + w - 4, w, 8);
    ctx.fillStyle = '#a8692e';
    ctx.fillRect(x, y + w - CRATE_H, w, CRATE_H);
    ctx.fillStyle = '#e0a458';
    ctx.fillRect(x, y - CRATE_H, w, w);
    ctx.strokeStyle = '#8a531f';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, y - CRATE_H + 1.5, w - 3, w - 3);
    ctx.beginPath();
    ctx.moveTo(x + 4, y - CRATE_H + 4); ctx.lineTo(x + w - 4, y - CRATE_H + w - 4);
    ctx.moveTo(x + w - 4, y - CRATE_H + 4); ctx.lineTo(x + 4, y - CRATE_H + w - 4);
    ctx.stroke();
    ctx.strokeStyle = '#7a4518';
    ctx.beginPath();
    ctx.moveTo(x, y + w - CRATE_H + 12); ctx.lineTo(x + w, y + w - CRATE_H + 12);
    ctx.stroke();
    if (hp < 2) {
      ctx.strokeStyle = '#3d1f08';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.3, y - CRATE_H + 6); ctx.lineTo(x + w * 0.45, y - CRATE_H + w * 0.4); ctx.lineTo(x + w * 0.35, y - CRATE_H + w * 0.7);
      ctx.stroke();
    }
  }

  drawPlayer(p, now, s) {
    const ctx = this.ctx;
    const col = this.colors[p.s];
    if (p.fa > 0) {
      const k = p.fa;
      ctx.save();
      ctx.translate(p.x, p.y + k * k * 120);
      ctx.rotate(k * 4);
      ctx.scale(1 - k * 0.7, 1 - k * 0.7);
      drawBlob(ctx, 0, 0, R, col, { face: 'ouch', alpha: 1 - k * 0.7, t: now, seed: p.s });
      ctx.restore();
      return;
    }
    // 衝刺殘影
    let trail = this.trails.get(p.id);
    if (!trail) { trail = []; this.trails.set(p.id, trail); }
    if (p.da) trail.push({ x: p.x, y: p.y, t: now });
    while (trail.length && now - trail[0].t > 0.18) trail.shift();
    for (const tr of trail) {
      drawBlob(ctx, tr.x, tr.y, R, col, { alpha: 0.25 * (1 - (now - tr.t) / 0.18), fx: p.fx, fy: p.fy, t: now, noFeet: true, seed: p.s });
    }

    ctx.fillStyle = 'rgba(40,20,60,0.28)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 2, R * 0.95, R * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    if (p.wet) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      const rr = R * (1.1 + (now * 2 % 1) * 0.6);
      ctx.globalAlpha = 1 - (now * 2 % 1);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, rr, rr * 0.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const blink = p.iv && Math.floor(now * 14) % 2 === 0;
    const winner = s.m !== 'playing' && s.m !== 'countdown' && p.pl === 1;
    drawBlob(ctx, p.x, p.y, R, col, {
      fx: p.fx, fy: p.fy, t: now, moving: !!p.mv, seed: p.s,
      face: p.hf ? 'ouch' : winner ? 'happy' : 'normal',
      alpha: blink ? 0.45 : 1, flash: p.hf ? 0.45 : 0,
    });
    if (p.pu) {
      const fxx = p.x + p.fx * 36, fyy = p.y - 20 + p.fy * 26;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const a = Math.atan2(p.fy, p.fx);
      ctx.arc(p.x, p.y - 20, 40, a - 0.7, a + 0.7);
      ctx.stroke();
      ctx.fillStyle = shade(col, 0.15);
      ctx.strokeStyle = shade(col, -0.5);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(fxx, fyy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // 名牌
    ctx.textAlign = 'center';
    outlinedText(ctx, p.n, p.x, p.y - 70, 17, '#ffffff', shade(col, -0.55), 800, 5);
    if (s.m !== 'lobby') drawHearts(ctx, p.x, p.y - 58, 11, p.hp, this.maxHp, 1.3);
    if (!p.on && !p.b) outlinedText(ctx, '📵', p.x + 30, p.y - 40, 18);
  }

  drawGhost(p, now, s) {
    const ctx = this.ctx;
    const col = this.colors[p.s];
    drawBlob(ctx, p.x, p.y, 19, col, { ghost: true, t: now, fx: p.fx, fy: p.fy, seed: p.s });
    ctx.textAlign = 'center';
    ctx.globalAlpha = 0.8;
    outlinedText(ctx, p.n, p.x, p.y - 58, 15, '#ffffff', shade(col, -0.55), 800, 4);
    ctx.globalAlpha = 1;
    if (s.m === 'playing') {
      if (p.bc <= 0) outlinedText(ctx, '💣', p.x + 22, p.y - 34, 18);
      else {
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(p.x + 22, p.y - 40, 7, -Math.PI / 2, -Math.PI / 2 + (1 - p.bc) * Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  drawPickups(s, now) {
    const ctx = this.ctx;
    for (const [x, y, life] of s.pk) {
      if (life < 3 && Math.floor(now * 8) % 2 === 0) continue;
      const bob = Math.sin(now * 4 + x) * 5;
      ctx.globalAlpha = 0.6;
      ctx.drawImage(this.sprites.glow, x - 30, y - 50 + bob, 60, 60);
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(40,20,60,0.25)';
      ctx.beginPath();
      ctx.ellipse(x, y + 4, 12, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      drawHeart(ctx, x, y - 22 + bob, 26, 1);
    }
  }

  // ------------------------------------------------------------------ 危險物
  fireRect(h) {
    const { T, W, H } = this;
    return h.o === 'h' ? [-24, h.i * T, W + 48, T] : [h.i * T, -24, T, H + 48];
  }

  drawFireWarn(h, now) {
    const ctx = this.ctx;
    const [x, y, w, hh] = this.fireRect(h);
    const pulse = 0.5 + 0.5 * Math.sin(now * (10 + h.p * 20));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, hh);
    ctx.clip();
    ctx.fillStyle = `rgba(255,50,40,${0.14 + pulse * 0.22 + h.p * 0.15})`;
    ctx.fillRect(x, y, w, hh);
    // 斜紋
    ctx.strokeStyle = `rgba(255,220,80,${0.35 + h.p * 0.3})`;
    ctx.lineWidth = 10;
    const off = (now * 60) % 40;
    ctx.beginPath();
    for (let k = -80; k < Math.max(w, hh) + 80; k += 40) {
      if (h.o === 'h') { ctx.moveTo(x + k + off, y); ctx.lineTo(x + k + off - hh, y + hh); }
      else { ctx.moveTo(x, y + k + off); ctx.lineTo(x + w, y + k + off - w); }
    }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,60,60,0.9)';
    ctx.setLineDash([12, 8]);
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, hh);
    ctx.setLineDash([]);
    // 兩端噴火口
    this.drawNozzle(h, now, true);
  }

  drawNozzle(h, now, warn) {
    const ctx = this.ctx;
    const { T, W, H } = this;
    const ends = h.o === 'h'
      ? [[-30, (h.i + 0.5) * T, 0], [W + 30, (h.i + 0.5) * T, Math.PI]]
      : [[(h.i + 0.5) * T, -30, Math.PI / 2], [(h.i + 0.5) * T, H + 30, -Math.PI / 2]];
    for (const [x, y, rot] of ends) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = '#3a3150';
      roundRect(ctx, -16, -20, 32, 40, 8);
      ctx.fill();
      ctx.fillStyle = warn ? `rgba(255,${80 + Math.sin(now * 20) * 60},40,1)` : '#ffd24a';
      ctx.fillRect(10, -12, 8, 24);
      ctx.restore();
    }
  }

  drawFireBurn(h, now) {
    const ctx = this.ctx;
    const [x, y, w, hh] = this.fireRect(h);
    const fade = h.p > 0.85 ? (1 - h.p) / 0.15 : Math.min(1, h.p * 6);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.fillStyle = 'rgba(255,110,30,0.45)';
    ctx.fillRect(x, y, w, hh);
    ctx.globalCompositeOperation = 'lighter';
    const len = h.o === 'h' ? w : hh;
    const step = 16;
    for (let k = 0; k < len; k += step) {
      const seed = k * 0.37 + h.i * 11;
      const flick = Math.sin(now * 25 + seed * 3) * 0.5 + 0.5;
      const size = 46 + flick * 34;
      const across = (hash(seed + Math.floor(now * 12)) - 0.5) * this.T * 0.6;
      const lift = -flick * 18;
      const cx = h.o === 'h' ? x + k : x + this.T / 2 + across;
      const cy = h.o === 'h' ? y + this.T / 2 + across + lift : y + k + lift;
      ctx.drawImage(this.sprites.flame, cx - size / 2, cy - size / 2 - 10, size, size);
    }
    ctx.restore();
    this.drawNozzle(h, now, false);
  }

  drawMeteorTarget(h, now) {
    const ctx = this.ctx;
    const p = clamp(h.p, 0, 1);
    ctx.fillStyle = `rgba(30,10,30,${0.15 + p * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(h.x, h.y, h.r * (0.3 + p * 0.7), h.r * (0.3 + p * 0.7) * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,60,60,${0.6 + 0.4 * Math.sin(now * 20)})`;
    ctx.lineWidth = 4;
    ctx.setLineDash([14, 10]);
    ctx.lineDashOffset = -now * 40;
    ctx.beginPath();
    ctx.ellipse(h.x, h.y, h.r, h.r * 0.8, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(h.x - 12, h.y); ctx.lineTo(h.x + 12, h.y);
    ctx.moveTo(h.x, h.y - 10); ctx.lineTo(h.x, h.y + 10);
    ctx.stroke();
  }

  drawMeteorRock(h, now) {
    const ctx = this.ctx;
    const p = clamp(h.p, 0, 1);
    const fall = 1 - p;
    const x = h.x + fall * 260, y = h.y - fall * 760 - 20;
    const size = 18 + p * 14 + h.r * 0.1;
    // 尾焰
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 1; k <= 6; k++) {
      const tx = x + k * 18, ty = y - k * 52;
      const sz = size * 2.4 * (1 - k / 8);
      ctx.globalAlpha = 0.5 * (1 - k / 7);
      ctx.drawImage(this.sprites.flame, tx - sz / 2, ty - sz / 2, sz, sz);
    }
    ctx.restore();
    ctx.fillStyle = '#5a4a5e';
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7d6b80';
    ctx.beginPath();
    ctx.arc(x - size * 0.25, y - size * 0.25, size * 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ff9a3c';
    ctx.beginPath();
    ctx.arc(x + size * 0.3, y + size * 0.2, size * 0.22, 0, Math.PI * 2);
    ctx.arc(x - size * 0.35, y + size * 0.35, size * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }

  drawBoltMarker(h, now) {
    const ctx = this.ctx;
    const locked = h.lock;
    const spin = now * (locked ? 8 : 3);
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.fillStyle = locked ? `rgba(255,240,90,${0.25 + h.p * 0.4})` : 'rgba(255,240,90,0.12)';
    ctx.beginPath();
    ctx.ellipse(0, 0, h.r, h.r * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = locked && Math.floor(now * 16) % 2 ? '#ffffff' : '#ffe94a';
    ctx.lineWidth = locked ? 5 : 3;
    ctx.setLineDash([18, 10]);
    ctx.lineDashOffset = -spin * 20;
    ctx.beginPath();
    ctx.ellipse(0, 0, h.r, h.r * 0.8, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${locked ? 34 : 26}px ${FONT}`;
    ctx.fillText('⚡', 0, -2);
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  drawStrikes(now) {
    const ctx = this.ctx;
    this.strikes = this.strikes.filter((s) => now - s.t0 < 0.35);
    for (const s of this.strikes) {
      const a = 1 - (now - s.t0) / 0.35;
      const pts = [];
      let x = s.x + (hash(s.seed) - 0.5) * 200, y = -600;
      const steps = 12;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        pts.push([lerp(x, s.x, t) + (k < steps ? (hash(s.seed + k) - 0.5) * 70 : 0), lerp(y, s.y - 10, t)]);
      }
      ctx.save();
      ctx.globalAlpha = a;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [lw, col] of [[22, 'rgba(140,220,255,0.35)'], [10, 'rgba(255,250,170,0.9)'], [4, '#ffffff']]) {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        pts.forEach(([px, py], k) => (k ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.sprites.glow, s.x - 90, s.y - 80, 180, 160);
      ctx.restore();
    }
  }

  drawFlood(h, now) {
    const ctx = this.ctx;
    const { W, H } = this;
    const horiz = h.side === 'l' || h.side === 'r';
    // 預告：邊緣閃爍 + 虛線標出淹到哪
    if (h.warn) {
      const lineAt = h.side === 'l' ? h.mw : h.side === 'r' ? W - h.mw : h.side === 't' ? h.mw : H - h.mw;
      ctx.strokeStyle = `rgba(80,180,255,${0.5 + 0.5 * Math.sin(now * 14)})`;
      ctx.lineWidth = 4;
      ctx.setLineDash([16, 10]);
      ctx.beginPath();
      if (horiz) { ctx.moveTo(lineAt, 0); ctx.lineTo(lineAt, H); } else { ctx.moveTo(0, lineAt); ctx.lineTo(W, lineAt); }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(60,150,255,${0.08 + 0.1 * h.p})`;
      if (h.side === 'l') ctx.fillRect(0, 0, h.mw, H);
      else if (h.side === 'r') ctx.fillRect(W - h.mw, 0, h.mw, H);
      else if (h.side === 't') ctx.fillRect(0, 0, W, h.mw);
      else ctx.fillRect(0, H - h.mw, W, h.mw);
      ctx.textAlign = 'center';
      ctx.font = `900 40px ${FONT}`;
      const cx = h.side === 'l' ? h.mw / 2 : h.side === 'r' ? W - h.mw / 2 : W / 2;
      const cy = h.side === 't' ? h.mw / 2 : h.side === 'b' ? H - h.mw / 2 : H / 2;
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(now * 10);
      ctx.fillText('🌊', cx, cy + 14);
      ctx.globalAlpha = 1;
      return;
    }
    const w = h.w;
    if (w <= 0) return;
    ctx.save();
    let x0, y0, ww, hh;
    if (h.side === 'l') [x0, y0, ww, hh] = [0, 0, w, H];
    else if (h.side === 'r') [x0, y0, ww, hh] = [W - w, 0, w, H];
    else if (h.side === 't') [x0, y0, ww, hh] = [0, 0, W, w];
    else [x0, y0, ww, hh] = [0, H - w, W, w];
    const g = horiz
      ? ctx.createLinearGradient(h.side === 'l' ? 0 : W, 0, h.side === 'l' ? w : W - w, 0)
      : ctx.createLinearGradient(0, h.side === 't' ? 0 : H, 0, h.side === 't' ? w : H - w);
    g.addColorStop(0, 'rgba(20,90,220,0.78)');
    g.addColorStop(1, 'rgba(60,170,255,0.55)');
    ctx.fillStyle = g;
    // 波浪前緣
    ctx.beginPath();
    const waveAmp = 8;
    if (h.side === 'l' || h.side === 'r') {
      const edge = h.side === 'l' ? w : W - w;
      const base = h.side === 'l' ? 0 : W;
      ctx.moveTo(base, 0);
      for (let y = 0; y <= H; y += 20) ctx.lineTo(edge + Math.sin(y * 0.05 + now * 5) * waveAmp, y);
      ctx.lineTo(base, H);
    } else {
      const edge = h.side === 't' ? w : H - w;
      const base = h.side === 't' ? 0 : H;
      ctx.moveTo(0, base);
      for (let x = 0; x <= W; x += 20) ctx.lineTo(x, edge + Math.sin(x * 0.05 + now * 5) * waveAmp);
      ctx.lineTo(W, base);
    }
    ctx.closePath();
    ctx.fill();
    ctx.clip();
    // 水流線（往懸崖方向流）
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const dir = { l: [-1, 0], r: [1, 0], t: [0, -1], b: [0, 1] }[h.side];
    for (let k = 0; k < 40; k++) {
      const u = hash(k * 2.3);
      const v = (hash(k * 5.1) * 400 + now * 160) % 400 / 400;
      let px, py;
      if (horiz) { px = h.side === 'l' ? w * (1 - v) : W - w + w * v; py = u * H; }
      else { py = h.side === 't' ? w * (1 - v) : H - w + w * v; px = u * W; }
      ctx.moveTo(px, py);
      ctx.lineTo(px + dir[0] * 24, py + dir[1] * 24);
    }
    ctx.stroke();
    ctx.restore();
    // 前緣泡沫
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    if (horiz) {
      const edge = h.side === 'l' ? w : W - w;
      for (let y = 0; y <= H; y += 20) {
        const xx = edge + Math.sin(y * 0.05 + now * 5) * waveAmp;
        y ? ctx.lineTo(xx, y) : ctx.moveTo(xx, y);
      }
    } else {
      const edge = h.side === 't' ? w : H - w;
      for (let x = 0; x <= W; x += 20) {
        const yy = edge + Math.sin(x * 0.05 + now * 5) * waveAmp;
        x ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy);
      }
    }
    ctx.stroke();
    // 瀑布（流出平台邊緣）
    ctx.fillStyle = 'rgba(80,170,255,0.5)';
    if (h.side === 'l') ctx.fillRect(-26, 0, 26, H);
    else if (h.side === 'r') ctx.fillRect(W, 0, 26, H);
    else if (h.side === 't') ctx.fillRect(0, -26, W, 26);
    else ctx.fillRect(0, H + DEPTH, W, 40);
  }

  drawBoulderWarn(h, now) {
    const ctx = this.ctx;
    const { T, W, H } = this;
    const c = (h.lane + 0.5) * T;
    ctx.fillStyle = `rgba(255,80,60,${0.08 + 0.08 * Math.sin(now * 12)})`;
    if (h.o === 'h') ctx.fillRect(0, h.lane * T, W, T); else ctx.fillRect(h.lane * T, 0, T, H);
    const on = Math.floor(now * 8) % 2 === 0;
    ctx.save();
    const sx = h.o === 'h' ? (h.dir > 0 ? -10 : W + 10) : c;
    const sy = h.o === 'v' ? (h.dir > 0 ? -10 : H + 10) : c;
    ctx.translate(sx, sy);
    ctx.rotate(h.o === 'h' ? (h.dir > 0 ? 0 : Math.PI) : (h.dir > 0 ? Math.PI / 2 : -Math.PI / 2));
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = on ? (k === Math.floor(now * 8) % 3 ? '#ffffff' : '#ff5a4a') : '#ff9a4a';
      ctx.beginPath();
      const ax = 22 + k * 30;
      ctx.moveTo(ax, -18); ctx.lineTo(ax + 20, 0); ctx.lineTo(ax, 18); ctx.lineTo(ax + 8, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  drawBoulder(h, now) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(30,15,50,0.3)';
    ctx.beginPath();
    ctx.ellipse(h.x, h.y + 4, h.r, h.r * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    const cy = h.y - h.r + 6;
    const g = ctx.createRadialGradient(h.x - h.r * 0.3, cy - h.r * 0.3, 4, h.x, cy, h.r);
    g.addColorStop(0, '#b4aac2');
    g.addColorStop(1, '#5d5470');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(h.x, cy, h.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#463d57';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.arc(h.x, cy, h.r, 0, Math.PI * 2);
    ctx.clip();
    const rot = h.rot * (h.dir || 1);
    ctx.strokeStyle = 'rgba(60,50,80,0.6)';
    ctx.lineWidth = 3;
    for (let k = 0; k < 3; k++) {
      const a = rot + k * 2.1;
      const off = Math.sin(a) * h.r;
      ctx.beginPath();
      if (h.o === 'h') { ctx.moveTo(h.x + off, cy - h.r); ctx.lineTo(h.x + off * 0.8, cy + h.r); }
      else { ctx.moveTo(h.x - h.r, cy + off); ctx.lineTo(h.x + h.r, cy + off * 0.8); }
      ctx.stroke();
    }
    ctx.restore();
    if (Math.random() < 0.5) {
      this.particles.push({ x: h.x + (Math.random() - 0.5) * 20, y: h.y, vx: (Math.random() - 0.5) * 40, vy: -10, z: 0, vz: 30, life: 0.5, max: 0.5, size: 14, smoke: true, g: 0 });
    }
  }

  drawTornadoGround(h, now) {
    const ctx = this.ctx;
    ctx.strokeStyle = `rgba(200,210,255,${0.25 * h.g})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 12]);
    ctx.lineDashOffset = now * 40;
    ctx.beginPath();
    ctx.ellipse(h.x, h.y, h.R, h.R * 0.75, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // 地面被捲起的旋渦
    ctx.strokeStyle = `rgba(120,110,150,${0.35 * h.g})`;
    ctx.lineWidth = 3;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      const a0 = now * 4 + k * 2.1;
      ctx.ellipse(h.x, h.y, 40 + k * 30, (40 + k * 30) * 0.6, 0, a0, a0 + 1.6);
      ctx.stroke();
    }
  }

  drawTornado(h, now) {
    const ctx = this.ctx;
    const g = h.g;
    if (g <= 0) return;
    ctx.fillStyle = `rgba(30,20,50,${0.3 * g})`;
    ctx.beginPath();
    ctx.ellipse(h.x, h.y, 34, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    const layers = 11;
    for (let k = 0; k < layers; k++) {
      const t = k / (layers - 1);
      const rx = (12 + t * 52) * g;
      const sway = Math.sin(now * 5 + k * 0.6) * (6 + t * 18);
      const cy = h.y - 8 - t * 150 * g;
      ctx.strokeStyle = `rgba(${200 - t * 40},${205 - t * 30},${235},${0.55 + 0.3 * (1 - t)})`;
      ctx.lineWidth = 5 + t * 3;
      ctx.beginPath();
      const a0 = now * 9 + k;
      ctx.ellipse(h.x + sway, cy, rx, rx * 0.32, 0, a0, a0 + Math.PI * 1.6);
      ctx.stroke();
    }
    // 碎片
    ctx.fillStyle = '#8d7f9e';
    for (let k = 0; k < 6; k++) {
      const a = now * 6 + k * 1.05;
      const rr = 30 + (k % 3) * 18;
      ctx.fillRect(h.x + Math.cos(a) * rr * g, h.y - 30 - k * 18 * g + Math.sin(a) * rr * 0.3, 6, 6);
    }
  }

  drawDropShadow(h, now) {
    const ctx = this.ctx;
    const T = this.T;
    const p = clamp(h.p, 0, 1);
    const s = (0.3 + p * 0.7) * (T - 8);
    ctx.fillStyle = `rgba(30,10,40,${0.2 + p * 0.35})`;
    ctx.fillRect(h.x - s / 2, h.y - s / 2, s, s);
    ctx.strokeStyle = `rgba(255,170,60,${0.6 + 0.4 * Math.sin(now * 16)})`;
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(h.x - T / 2 + 4, h.y - T / 2 + 4, T - 8, T - 8);
    ctx.setLineDash([]);
  }

  drawDropCrate(h, now) {
    const ctx = this.ctx;
    const T = this.T;
    const p = clamp(h.p, 0, 1);
    const y = h.y - (1 - p) * 620 - CRATE_H;
    const w = T - 8;
    // 降落傘
    if (p < 0.92) {
      ctx.fillStyle = '#ff6fcf';
      ctx.beginPath();
      ctx.arc(h.x, y - 70, 40, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(h.x, y - 70, 40, Math.PI * 1.33, Math.PI * 1.66);
      ctx.lineTo(h.x, y - 70);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(h.x - 38, y - 70); ctx.lineTo(h.x - w / 2, y - w / 2 + 4);
      ctx.moveTo(h.x + 38, y - 70); ctx.lineTo(h.x + w / 2, y - w / 2 + 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#e0a458';
    ctx.fillRect(h.x - w / 2, y - w / 2, w, w);
    ctx.strokeStyle = '#8a531f';
    ctx.lineWidth = 3;
    ctx.strokeRect(h.x - w / 2 + 1.5, y - w / 2 + 1.5, w - 3, w - 3);
    ctx.beginPath();
    ctx.moveTo(h.x - w / 2 + 4, y - w / 2 + 4); ctx.lineTo(h.x + w / 2 - 4, y + w / 2 - 4);
    ctx.stroke();
  }

  drawBomb(h, now) {
    const ctx = this.ctx;
    const col = this.colors[h.c] || '#fff';
    const speed = 6 + h.p * 30;
    ctx.fillStyle = rgba(col, 0.12 + h.p * 0.3);
    ctx.beginPath();
    ctx.ellipse(h.x, h.y, h.r, h.r * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = Math.sin(now * speed) > 0 ? '#ffffff' : col;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(h.x, h.y, h.r, h.r * 0.8, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(h.x, h.y - 34, 22, -Math.PI / 2, -Math.PI / 2 + h.p * Math.PI * 2);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 30px ${FONT}`;
    ctx.fillText('💣', h.x, h.y - 34);
    ctx.textBaseline = 'alphabetic';
  }

  drawIce(now, h) {
    const ctx = this.ctx;
    const { W, H } = this;
    const g = h ? h.g : 1;
    ctx.save();
    // 只蓋在還有地板的格子上，洞要保持清楚
    ctx.beginPath();
    for (let i = 0; i < this.tileAnim.length; i++) {
      if (!this.isFloor(this.tileAnim[i].s)) continue;
      ctx.rect((i % this.cols) * this.T, Math.floor(i / this.cols) * this.T, this.T, this.T);
    }
    ctx.clip();
    ctx.fillStyle = `rgba(170,225,255,${0.38 * g})`;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = 0.35 * g;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 18;
    for (let k = 0; k < 6; k++) {
      const x = ((k * 260 + now * 30) % (W + 400)) - 200;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x - 200, H);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = `rgba(255,255,255,${0.9 * g})`;
    for (let k = 0; k < 30; k++) {
      const tw = Math.sin(now * 4 + k * 1.7);
      if (tw < 0.6) continue;
      const x = hash(k * 1.9) * W, y = hash(k * 4.3) * H;
      const s = 3 + tw * 3;
      ctx.fillRect(x - s, y - 0.75, s * 2, 1.5);
      ctx.fillRect(x - 0.75, y - s, 1.5, s * 2);
    }
    ctx.restore();
  }

  drawReverseTint(now) {
    const ctx = this.ctx;
    ctx.save();
    const g = ctx.createRadialGradient(VW / 2, VH / 2, VH * 0.3, VW / 2, VH / 2, VW * 0.65);
    g.addColorStop(0, 'rgba(255,80,200,0)');
    g.addColorStop(1, `rgba(255,80,200,${0.28 + 0.1 * Math.sin(now * 6)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
  }

  drawPoisonTint(now) {
    const ctx = this.ctx;
    ctx.save();
    const g = ctx.createRadialGradient(VW / 2, VH / 2, VH * 0.25, VW / 2, VH / 2, VW * 0.62);
    g.addColorStop(0, 'rgba(90,220,80,0)');
    g.addColorStop(1, `rgba(90,220,80,${0.32 + 0.08 * Math.sin(now * 4)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
  }

  // ------------------------------------------------------------------ 粒子
  drawParticles(now, dt) {
    const ctx = this.ctx;
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.smoke) { p.size += dt * 30; continue; }
      p.z += p.vz * dt;
      p.vz -= p.g * dt;
      if (p.z < 0) { p.z = 0; p.vz *= -0.4; p.vx *= 0.7; p.vy *= 0.7; }
      p.vx *= 0.98; p.vy *= 0.98;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 900) this.particles.splice(0, this.particles.length - 900);
    for (const p of this.particles) {
      const a = clamp(p.life / p.max, 0, 1);
      if (p.smoke) {
        ctx.globalAlpha = a * 0.7;
        ctx.drawImage(this.sprites.smoke, p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        continue;
      }
      ctx.globalAlpha = a;
      ctx.fillStyle = p.col;
      ctx.fillRect(p.x - p.size / 2, p.y - p.z - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }

  drawRings(now) {
    const ctx = this.ctx;
    this.rings = this.rings.filter((r) => now - r.t0 < 0.45);
    for (const r of this.rings) {
      const k = (now - r.t0) / 0.45;
      ctx.strokeStyle = r.col;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = 8 * (1 - k) + 1;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.r * (0.3 + k), r.r * (0.3 + k) * 0.75, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  drawTexts(now) {
    const ctx = this.ctx;
    this.texts = this.texts.filter((t) => now - t.t0 < t.life);
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      const k = (now - t.t0) / t.life;
      const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      outlinedText(ctx, t.text, t.x, t.y - k * 40, t.size * pop, t.col);
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ HUD
  drawLobbyHud(now, s) {
    const ctx = this.ctx;
    const L = LAYOUT.lobby;
    ctx.textAlign = 'center';
    outlinedText(ctx, '🎮 練習場：加入後先走走看（掉進尖刺坑練習時不扣血）', L.x + (this.W * L.s) / 2, L.y - 40, 30, '#ffffff', '#1a1033', 800, 6);
    // 每個顏色一個位置
    const n = this.colors.length;
    const y = L.y + (this.H + DEPTH) * L.s + 40;
    const gap = 8, w = Math.floor((this.W * L.s - (n - 1) * gap) / n);
    const x0 = L.x + (this.W * L.s - (n * w + (n - 1) * gap)) / 2;
    for (let k = 0; k < n; k++) {
      const x = x0 + k * (w + gap);
      const p = s.pl.find((q) => q.s === k);
      const col = this.colors[k];
      ctx.fillStyle = p ? rgba(col, 0.9) : 'rgba(255,255,255,0.06)';
      roundRect(ctx, x, y, w, 92, 16);
      ctx.fill();
      ctx.strokeStyle = p ? '#ffffff' : rgba(col, 0.6);
      ctx.lineWidth = 3;
      ctx.setLineDash(p ? [] : [8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (p) {
        drawBlob(ctx, x + w / 2, y + 56, 20, col, { t: now, seed: k, fy: 0.4 });
        ctx.textAlign = 'center';
        const label = (p.b ? '🤖' : '') + p.n;
        outlinedText(ctx, label, x + w / 2, y + 84, fitSize(ctx, label, 18, w - 10), '#fff', shade(col, -0.6), 800, 5);
        if (s.vip === k) outlinedText(ctx, '👑', x + w - 16, y + 22, 20);
      } else {
        ctx.fillStyle = rgba(col, 0.8);
        ctx.font = `800 20px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText('空位', x + w / 2, y + 54);
      }
    }
  }

  drawGameHud(now, s) {
    const ctx = this.ctx;
    // 計時器
    const rt = Math.ceil(s.rt);
    const mm = Math.floor(rt / 60), ss = String(rt % 60).padStart(2, '0');
    const urgent = rt <= 10 && s.m === 'playing';
    ctx.fillStyle = 'rgba(15,8,35,0.85)';
    roundRect(ctx, 270, 26, 230, 100, 24);
    ctx.fill();
    ctx.strokeStyle = urgent && Math.floor(now * 4) % 2 ? '#ff4d5e' : 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.textAlign = 'center';
    outlinedText(ctx, `⏱ ${mm}:${ss}`, 385, 96, 52, urgent ? '#ff6b7a' : '#ffffff', '#1a1033', 900, 0.1);
    if (s.po && s.m === 'playing') outlinedText(ctx, '☠️ 毒霧驟死', 385, 172, 34, Math.floor(now * 3) % 2 ? '#7dff6b' : '#c6ffb8', '#1a1033', 900, 0.1);
    const alive = s.pl.filter((p) => p.a).length;
    ctx.fillStyle = 'rgba(15,8,35,0.85)';
    roundRect(ctx, 1420, 26, 230, 100, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.stroke();
    outlinedText(ctx, `存活 ${alive}/${s.pl.length}`, 1535, 88, 38, '#3ddc84', '#1a1033', 900, 0.1);

    this.drawBanner(now);
    for (const p of s.pl) this.drawCard(p, now, s);
    for (let k = 0; k < this.colors.length; k++) if (!s.pl.some((p) => p.s === k)) this.drawEmptyCard(k);
    this.drawFeed(now);
    this.drawBig(now);
  }

  cardPos(slot) {
    const perSide = Math.ceil(this.colors.length / 2);
    const left = slot < perSide;
    const k = slot % perSide;
    const pitch = Math.floor((VH - 40) / perSide);
    return { x: left ? 14 : VW - 14 - 232, y: 22 + k * pitch, w: 232, h: pitch - 12 };
  }

  drawEmptyCard(slot) {
    const ctx = this.ctx;
    const { x, y, w, h } = this.cardPos(slot);
    ctx.strokeStyle = rgba(this.colors[slot], 0.3);
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    roundRect(ctx, x, y, w, h, 22);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawCard(p, now, s) {
    const ctx = this.ctx;
    const col = this.colors[p.s];
    let { x, y, w, h } = this.cardPos(p.s);
    const hitAt = this.cardHit.get(p.s);
    const hitAge = hitAt ? now - hitAt : 9;
    if (hitAge < 0.4) x += Math.sin(hitAge * 70) * 8 * (1 - hitAge / 0.4);
    const dead = !p.a;
    ctx.save();
    ctx.fillStyle = dead ? 'rgba(25,20,40,0.85)' : 'rgba(18,10,42,0.9)';
    roundRect(ctx, x, y, w, h, 22);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = dead ? 'rgba(160,150,180,0.5)' : col;
    ctx.stroke();
    if (hitAge < 0.4) {
      ctx.fillStyle = `rgba(255,60,80,${0.5 * (1 - hitAge / 0.4)})`;
      roundRect(ctx, x, y, w, h, 22);
      ctx.fill();
    }
    // 頂部色條
    ctx.save();
    roundRect(ctx, x, y, w, h, 22);
    ctx.clip();
    ctx.fillStyle = dead ? 'rgba(120,110,140,0.4)' : rgba(col, 0.35);
    ctx.fillRect(x, y, w, 80);
    ctx.restore();

    if (dead) {
      drawBlob(ctx, x + 52, y + 70, 26, col, { ghost: true, t: now, seed: p.s });
    } else {
      drawBlob(ctx, x + 52, y + 72, 26, col, { t: now, seed: p.s, face: p.hf ? 'ouch' : 'normal', fy: 0.4 });
    }
    ctx.textAlign = 'left';
    const name = (p.b ? '🤖' : '') + p.n;
    outlinedText(ctx, name, x + 92, y + 44, fitSize(ctx, name, 28, w - 102, 900), '#ffffff', '#1a1033', 900, 5);
    if (!p.on && !p.b) outlinedText(ctx, '📵 斷線', x + 92, y + 72, 19, '#ffb3b3', '#1a1033', 800, 4);
    else outlinedText(ctx, `⚔️ ${p.k}`, x + 92, y + 73, 22, '#ffe066', '#1a1033', 900, 4);

    if (dead) {
      ctx.textAlign = 'center';
      outlinedText(ctx, `第 ${p.pl} 名`, x + w / 2, y + 128, 36, '#c9c2d9', '#1a1033', 900, 6);
      outlinedText(ctx, '👻 幽靈搗蛋中', x + w / 2, y + h - 18, 20, '#a99fc0', '#1a1033', 800, 4);
    } else {
      drawHearts(ctx, x + w / 2, y + 122, 34, p.hp, this.maxHp, 1.25);
      ctx.textAlign = 'center';
      const st = p.fa > 0 ? '😱 掉下去了！' : p.iv ? '✨ 無敵中' : '💪 存活中';
      outlinedText(ctx, st, x + w / 2, y + h - 18, 20, p.fa > 0 ? '#ff9aa8' : '#b8f5cf', '#1a1033', 800, 4);
    }
    ctx.restore();
  }

  drawBanner(now) {
    const ctx = this.ctx;
    const b = this.banner;
    const cx = VW / 2;
    if (!b) {
      ctx.textAlign = 'center';
      ctx.globalAlpha = 0.85;
      outlinedText(ctx, '混亂派對', cx, 92, 54, '#ffffff', '#1a1033', 900, 8);
      ctx.globalAlpha = 1;
      return;
    }
    const age = now - b.t0;
    const life = 3.0;
    if (age > life) { this.banner = null; return; }
    const inK = easeOutBack(clamp(age / 0.35, 0, 1));
    const outK = age > life - 0.35 ? (age - (life - 0.35)) / 0.35 : 0;
    const w = 860, h = 128;
    const y = 16 - (1 - inK) * 160 - outK * 160;
    ctx.save();
    ctx.globalAlpha = 1 - outK;
    const isPhase = b.kind === 'phase';
    ctx.fillStyle = isPhase ? '#ff4d5e' : '#ffd93b';
    roundRect(ctx, cx - w / 2, y, w, h, 28);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#1a1033';
    ctx.stroke();
    // 警示斜紋
    ctx.save();
    roundRect(ctx, cx - w / 2, y, w, h, 28);
    ctx.clip();
    ctx.fillStyle = 'rgba(26,16,51,0.12)';
    for (let k = -200; k < w + 200; k += 60) {
      ctx.beginPath();
      const ox = (now * 80) % 60;
      ctx.moveTo(cx - w / 2 + k + ox, y);
      ctx.lineTo(cx - w / 2 + k + ox + 30, y);
      ctx.lineTo(cx - w / 2 + k + ox + 30 - h, y + h);
      ctx.lineTo(cx - w / 2 + k + ox - h, y + h);
      ctx.fill();
    }
    ctx.restore();
    ctx.textAlign = 'center';
    const wob = Math.sin(age * 18) * 4 * Math.max(0, 1 - age);
    ctx.font = `900 76px ${FONT}`;
    ctx.fillText(b.icon, cx - w / 2 + 80, y + 92 + wob);
    ctx.textAlign = 'left';
    const tc = isPhase ? '#ffffff' : '#1a1033';
    ctx.fillStyle = tc;
    ctx.font = `900 50px ${FONT}`;
    ctx.fillText(b.name, cx - w / 2 + 150, y + (b.desc ? 64 : 82));
    if (b.desc) {
      ctx.font = `800 28px ${FONT}`;
      ctx.fillStyle = isPhase ? 'rgba(255,255,255,0.9)' : 'rgba(26,16,51,0.85)';
      ctx.fillText(b.desc, cx - w / 2 + 152, y + 106);
    }
    ctx.restore();
  }

  drawFeed(now) {
    const ctx = this.ctx;
    this.feed = this.feed.filter((f) => now - f.t0 < 6);
    ctx.textAlign = 'center';
    this.feed.forEach((f, k) => {
      const age = now - f.t0;
      const a = age > 5 ? 6 - age : 1;
      const y = 1030 - k * 44;
      ctx.globalAlpha = a * (k === 0 ? 1 : 0.7);
      ctx.font = `800 ${k === 0 ? 32 : 26}px ${FONT}`;
      const w = ctx.measureText(f.msg).width + 70;
      ctx.fillStyle = 'rgba(15,8,35,0.85)';
      roundRect(ctx, VW / 2 - w / 2, y - 34, w, 46, 23);
      ctx.fill();
      ctx.fillStyle = this.colors[f.c] || '#fff';
      ctx.beginPath();
      ctx.arc(VW / 2 - w / 2 + 26, y - 11, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(f.msg, VW / 2 + 12, y);
    });
    ctx.globalAlpha = 1;
  }

  drawBig(now) {
    const ctx = this.ctx;
    const b = this.big;
    if (!b) return;
    const age = now - b.t0;
    const life = b.long ? 3.2 : 0.95;
    if (age > life) { this.big = null; return; }
    const k = easeOutBack(clamp(age / 0.3, 0, 1));
    const a = age > life - 0.3 ? (life - age) / 0.3 : 1;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(VW / 2, 540);
    ctx.scale(k, k);
    ctx.textAlign = 'center';
    outlinedText(ctx, b.text, 0, 40, b.text.length > 3 ? 130 : 220, b.color, '#1a1033', 900, 22);
    if (b.sub) outlinedText(ctx, b.sub, 0, 150, 64, '#ffffff', '#1a1033', 900, 12);
    ctx.restore();
  }
}
