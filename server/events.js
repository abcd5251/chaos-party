// 隨機災難事件。每個事件都有：
//   update(dt, game)  推進時間並對玩家造成效果
//   prims()           給大螢幕繪圖用的資料
//   danger(x, y)      給電腦玩家判斷危險用（0 = 安全）
//   done              事件結束時設為 true

import { TILE, COLS, ROWS, WORLD_W, WORLD_H, PLAYER } from './config.js';

const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const shuffle = (arr) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

let nextId = 1;

export const EVENT_INFO = {
  fire: { name: '噴火陷阱', icon: '🔥', desc: '火焰即將噴發，快離開紅色警示區！' },
  meteor: { name: '隕石雨', icon: '☄️', desc: '看到陰影就快閃！' },
  collapse: { name: '地板崩塌', icon: '🕳️', desc: '發抖的地板要掉下去了！' },
  flood: { name: '大淹水', icon: '🌊', desc: '水流會把你沖下懸崖！' },
  boulder: { name: '滾石來襲', icon: '🪨', desc: '注意箭頭方向！' },
  lightning: { name: '雷擊', icon: '⚡', desc: '閃電正在鎖定你！快跑！' },
  tornado: { name: '龍捲風', icon: '🌪️', desc: '別被吸進去！' },
  crates: { name: '空投障礙', icon: '📦', desc: '小心被砸到！落地後會擋路' },
  ice: { name: '冰凍地板', icon: '🧊', desc: '超滑！小心煞不住！' },
  reverse: { name: '控制反轉', icon: '🔄', desc: '上下左右全部顛倒！' },
  shrink: { name: '平台崩落', icon: '💀', desc: '最外圈閃紅就要掉了，往中間走！' },
  poison: { name: '毒霧驟死', icon: '☠️', desc: '每 2.5 秒全員扣半顆心，撐到最後的人贏！' },
};

// 傷害來源的中文名稱（擊殺訊息用）
export const SOURCE_NAME = {
  punch: '拳頭', fall: '尖刺坑', fire: '火焰', meteor: '隕石', boulder: '滾石',
  lightning: '雷電', tornado: '龍捲風', crates: '空投箱', bomb: '幽靈炸彈', poison: '毒霧',
};

class BaseEvent {
  constructor(type) {
    this.id = nextId++;
    this.type = type;
    this.t = 0;
    this.done = false;
    this.major = true; // 是否計入同時事件上限
  }
  prims() { return []; }
  danger() { return 0; }
}

// ---------- 🔥 噴火：整排 / 整列的火焰帶 ----------
export class FireEvent extends BaseEvent {
  constructor(game, intensity) {
    super('fire');
    const vertical = Math.random() < 0.5;
    const n = vertical ? COLS : ROWS;
    const count = vertical ? [3, 4, 5][intensity - 1] : [2, 3, 3][intensity - 1];
    // 選不相鄰的線
    const candidates = shuffle([...Array(n).keys()]);
    const chosen = [];
    for (const i of candidates) {
      if (chosen.length >= count) break;
      if (chosen.some((c) => Math.abs(c - i) <= 1)) continue;
      chosen.push(i);
    }
    chosen.sort((a, b) => a - b);
    if (Math.random() < 0.5) chosen.reverse();
    const stagger = intensity >= 2 ? 0.45 : 0;
    this.warn = intensity >= 3 ? 1.3 : 1.6;
    this.burn = 1.4;
    this.lines = chosen.map((i, k) => ({ o: vertical ? 'v' : 'h', i, delay: k * stagger }));
    this.end = Math.max(...this.lines.map((l) => l.delay)) + this.warn + this.burn;
  }
  lineState(l) {
    const lt = this.t - l.delay;
    if (lt < 0) return null;
    if (lt < this.warn) return { s: 'w', p: lt / this.warn };
    if (lt < this.warn + this.burn) return { s: 'b', p: (lt - this.warn) / this.burn };
    return null;
  }
  inLine(l, x, y, pad) {
    const c = (l.i + 0.5) * TILE;
    return l.o === 'h' ? Math.abs(y - c) < TILE / 2 + pad : Math.abs(x - c) < TILE / 2 + pad;
  }
  update(dt, game) {
    this.t += dt;
    for (const l of this.lines) {
      const st = this.lineState(l);
      if (!st || st.s !== 'b') continue;
      for (const p of game.activePlayers()) {
        if (this.inLine(l, p.x, p.y, PLAYER.radius * 0.4)) {
          const kx = l.o === 'v' ? Math.sign(p.x - (l.i + 0.5) * TILE || 1) * 260 : 0;
          const ky = l.o === 'h' ? Math.sign(p.y - (l.i + 0.5) * TILE || 1) * 260 : 0;
          game.hurt(p, 'fire', kx, ky, null);
        }
      }
    }
    if (this.t >= this.end) this.done = true;
  }
  prims() {
    const out = [];
    for (const l of this.lines) {
      const st = this.lineState(l);
      if (st) out.push({ k: 'fire', o: l.o, i: l.i, s: st.s, p: +st.p.toFixed(2) });
    }
    return out;
  }
  danger(x, y) {
    for (const l of this.lines) {
      const lt = this.t - l.delay;
      if (lt < this.warn + this.burn && lt > -0.6 && this.inLine(l, x, y, PLAYER.radius + 8)) return 1;
    }
    return 0;
  }
}

// ---------- ☄️ 隕石雨 ----------
export class MeteorEvent extends BaseEvent {
  constructor(game, intensity) {
    super('meteor');
    const count = 3 + intensity * 2;
    const targets = game.activePlayers();
    this.rocks = [];
    for (let k = 0; k < count; k++) {
      let x, y;
      if (targets.length && Math.random() < 0.45) {
        const p = pick(targets);
        x = p.x + rand(-40, 40);
        y = p.y + rand(-40, 40);
      } else {
        x = rand(40, WORLD_W - 40);
        y = rand(40, WORLD_H - 40);
      }
      this.rocks.push({ x, y, r: rand(50, 78), delay: rand(0, 2.4), warn: 1.5, hit: false });
    }
    this.end = Math.max(...this.rocks.map((r) => r.delay + r.warn)) + 0.2;
  }
  update(dt, game) {
    this.t += dt;
    for (const r of this.rocks) {
      if (r.hit || this.t < r.delay + r.warn) continue;
      r.hit = true;
      game.fx({ k: 'boom', x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.r) });
      for (const p of game.activePlayers()) {
        const d = dist(p.x, p.y, r.x, r.y);
        if (d < r.r + PLAYER.radius * 0.5) {
          const a = Math.atan2(p.y - r.y, p.x - r.x);
          game.hurt(p, 'meteor', Math.cos(a) * 480, Math.sin(a) * 480, null);
        }
      }
      // 大顆隕石會砸出坑洞
      if (r.r > 66 && Math.random() < 0.5) {
        const i = game.tileIndexAt(r.x, r.y);
        if (i >= 0) game.crackTile(i, 0, 5);
      }
    }
    if (this.t >= this.end) this.done = true;
  }
  prims() {
    const out = [];
    for (const r of this.rocks) {
      const lt = this.t - r.delay;
      if (r.hit || lt < 0) continue;
      out.push({ k: 'meteor', id: this.id * 100 + this.rocks.indexOf(r), x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.r), p: +(lt / r.warn).toFixed(2) });
    }
    return out;
  }
  danger(x, y) {
    for (const r of this.rocks) {
      if (!r.hit && this.t > r.delay - 0.3 && dist(x, y, r.x, r.y) < r.r + PLAYER.radius + 6) return 1;
    }
    return 0;
  }
}

// ---------- 🕳️ 地板崩塌 ----------
export class CollapseEvent extends BaseEvent {
  constructor(game, intensity) {
    super('collapse');
    const warn = intensity >= 3 ? 1.7 : 2.1;
    const hole = 4.2 + intensity * 0.3;
    const pattern = pick(['checker', 'blobs', 'half', 'stripes', 'ring', 'blobs']);
    const parity = Math.random() < 0.5 ? 0 : 1;
    const set = new Set();
    if (pattern === 'checker') {
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        if ((Math.floor(c / 2) + Math.floor(r / 2)) % 2 === parity) set.add(r * COLS + c);
      }
    } else if (pattern === 'half') {
      const side = pick(['l', 'r', 't', 'b']);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        if ((side === 'l' && c < COLS / 2) || (side === 'r' && c >= COLS / 2) ||
            (side === 't' && r < ROWS / 2) || (side === 'b' && r >= ROWS / 2)) set.add(r * COLS + c);
      }
    } else if (pattern === 'stripes') {
      const vertical = Math.random() < 0.5;
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const v = vertical ? c : r;
        if (Math.floor(v / 2) % 2 === parity) set.add(r * COLS + c);
      }
    } else if (pattern === 'ring') {
      const keep = pick([[0, 2], [1, 3]]);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const ring = Math.min(c, r, COLS - 1 - c, ROWS - 1 - r);
        if (keep.includes(ring)) set.add(r * COLS + c);
      }
    } else {
      // blobs：隨機幾團
      const seeds = 4 + intensity * 2;
      for (let s = 0; s < seeds; s++) {
        const sc = randInt(0, COLS - 1), sr = randInt(0, ROWS - 1);
        const rad = rand(0.8, 1.9);
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
          if (Math.hypot(c - sc, r - sr) <= rad) set.add(r * COLS + c);
        }
      }
    }
    for (const i of set) game.crackTile(i, warn, hole);
    this.end = warn + hole + 0.3;
  }
  update(dt) {
    this.t += dt;
    if (this.t >= this.end) this.done = true;
  }
}

// ---------- 🌊 淹水：水從一邊淹進來，水流把人往懸崖沖 ----------
export class FloodEvent extends BaseEvent {
  constructor(game, intensity) {
    super('flood');
    this.side = pick(['l', 'r', 't', 'b']);
    const span = this.side === 'l' || this.side === 'r' ? WORLD_W : WORLD_H;
    this.maxW = span * rand(0.38, 0.52);
    this.warnT = 1.6;
    this.riseT = 1.3;
    this.holdT = 4.5 + intensity * 0.5;
    this.fallT = 1.0;
    this.current = 70 + intensity * 12;
    this.w = 0;
    this.end = this.warnT + this.riseT + this.holdT + this.fallT;
  }
  inWater(x, y, w = this.w) {
    switch (this.side) {
      case 'l': return x < w;
      case 'r': return x > WORLD_W - w;
      case 't': return y < w;
      default: return y > WORLD_H - w;
    }
  }
  update(dt, game) {
    this.t += dt;
    const t = this.t;
    if (t < this.warnT) this.w = 0;
    else if (t < this.warnT + this.riseT) this.w = this.maxW * ((t - this.warnT) / this.riseT);
    else if (t < this.warnT + this.riseT + this.holdT) this.w = this.maxW;
    else this.w = this.maxW * Math.max(0, 1 - (t - this.warnT - this.riseT - this.holdT) / this.fallT);
    const dir = { l: [-1, 0], r: [1, 0], t: [0, -1], b: [0, 1] }[this.side];
    for (const p of game.activePlayers()) {
      if (this.w > 0 && this.inWater(p.x, p.y)) {
        p.slow = Math.min(p.slow, 0.68);
        p.flowX += dir[0] * this.current;
        p.flowY += dir[1] * this.current;
        p.wet = true;
      }
    }
    if (t >= this.end) this.done = true;
  }
  prims() {
    return [{ k: 'flood', side: this.side, w: Math.round(this.w), mw: Math.round(this.maxW), warn: this.t < this.warnT ? 1 : 0, p: +Math.min(1, this.t / this.warnT).toFixed(2) }];
  }
  danger(x, y) {
    return this.inWater(x, y, this.maxW + 30) ? 0.7 : 0;
  }
}

// ---------- 🪨 滾石 ----------
export class BoulderEvent extends BaseEvent {
  constructor(game, intensity) {
    super('boulder');
    const count = 1 + intensity;
    this.warn = 1.3;
    this.speed = 470 + intensity * 40;
    this.r = 30;
    const usedLanes = new Set();
    this.rocks = [];
    for (let k = 0; k < count; k++) {
      const horiz = Math.random() < 0.6;
      let lane;
      let guard = 0;
      do { lane = horiz ? randInt(0, ROWS - 1) : randInt(0, COLS - 1); guard++; }
      while (usedLanes.has((horiz ? 'h' : 'v') + lane) && guard < 20);
      usedLanes.add((horiz ? 'h' : 'v') + lane);
      const dir = Math.random() < 0.5 ? 1 : -1;
      const pos = (lane + 0.5) * TILE;
      const rock = {
        id: this.id * 100 + k,
        o: horiz ? 'h' : 'v', lane, dir,
        delay: k * 0.55,
        x: horiz ? (dir > 0 ? -this.r : WORLD_W + this.r) : pos,
        y: horiz ? pos : (dir > 0 ? -this.r : WORLD_H + this.r),
        rolling: false, gone: false, rot: 0, hits: new Set(),
      };
      this.rocks.push(rock);
    }
  }
  update(dt, game) {
    this.t += dt;
    let alive = 0;
    for (const b of this.rocks) {
      if (b.gone) continue;
      alive++;
      const lt = this.t - b.delay;
      if (lt < this.warn) continue;
      b.rolling = true;
      const dx = b.o === 'h' ? b.dir : 0;
      const dy = b.o === 'v' ? b.dir : 0;
      b.x += dx * this.speed * dt;
      b.y += dy * this.speed * dt;
      b.rot += (this.speed * dt) / this.r;
      // 撞到柱子 / 箱子
      const c = Math.floor(b.x / TILE), r = Math.floor(b.y / TILE);
      if (c >= 0 && c < COLS && r >= 0 && r < ROWS) {
        const i = r * COLS + c;
        if (game.isPillar(i)) {
          b.gone = true;
          game.fx({ k: 'shatter', x: Math.round(b.x), y: Math.round(b.y) });
          continue;
        }
        if (game.crates.has(i)) game.breakCrate(i, false);
        if (game.isHole(i) && Math.abs(b.x - (c + 0.5) * TILE) < 18 && Math.abs(b.y - (r + 0.5) * TILE) < 18) {
          b.gone = true;
          game.fx({ k: 'bfall', x: Math.round(b.x), y: Math.round(b.y) });
          continue;
        }
      }
      for (const p of game.activePlayers()) {
        if (b.hits.has(p.id)) continue;
        if (dist(p.x, p.y, b.x, b.y) < this.r + PLAYER.radius) {
          b.hits.add(p.id);
          const side = b.o === 'h' ? Math.sign(p.y - b.y) || 1 : Math.sign(p.x - b.x) || 1;
          const kx = b.o === 'h' ? dx * 420 : side * 320;
          const ky = b.o === 'v' ? dy * 420 : side * 320;
          game.hurt(p, 'boulder', kx, ky, null);
        }
      }
      if (b.x < -100 || b.x > WORLD_W + 100 || b.y < -100 || b.y > WORLD_H + 100) b.gone = true;
    }
    if (alive === 0) this.done = true;
  }
  prims() {
    const out = [];
    for (const b of this.rocks) {
      if (b.gone) continue;
      const lt = this.t - b.delay;
      if (lt < 0) continue;
      if (!b.rolling) out.push({ k: 'bwarn', o: b.o, lane: b.lane, dir: b.dir, p: +(lt / this.warn).toFixed(2) });
      else out.push({ k: 'boulder', id: b.id, x: Math.round(b.x), y: Math.round(b.y), r: this.r, rot: +b.rot.toFixed(2), o: b.o, dir: b.dir });
    }
    return out;
  }
  danger(x, y) {
    for (const b of this.rocks) {
      if (b.gone || this.t < b.delay - 0.3) continue;
      const along = b.o === 'h' ? (x - b.x) * b.dir : (y - b.y) * b.dir;
      const off = b.o === 'h' ? Math.abs(y - b.y) : Math.abs(x - b.x);
      if (along > -this.r && off < this.r + PLAYER.radius + 10) return 1;
    }
    return 0;
  }
}

// ---------- ⚡ 雷擊：鎖定每個玩家 ----------
export class LightningEvent extends BaseEvent {
  constructor(game, intensity) {
    super('lightning');
    this.bolts = [];
    const waves = intensity >= 3 ? 2 : 1;
    for (let w = 0; w < waves; w++) {
      for (const p of game.activePlayers()) {
        this.bolts.push({
          id: this.id * 100 + this.bolts.length,
          target: p.id, x: p.x, y: p.y, r: 52,
          delay: w * 1.6 + rand(0, 0.5), track: intensity >= 2 ? 1.2 : 1.4, lock: 0.55, hit: false,
        });
      }
    }
    this.end = Math.max(0, ...this.bolts.map((b) => b.delay + b.track + b.lock)) + 0.3;
  }
  update(dt, game) {
    this.t += dt;
    for (const b of this.bolts) {
      if (b.hit) continue;
      const lt = this.t - b.delay;
      if (lt < 0) continue;
      if (lt < b.track) {
        const p = game.playerById(b.target);
        if (p && p.alive && !p.fallT) {
          const k = 1 - Math.exp(-6 * dt);
          b.x += (p.x - b.x) * k;
          b.y += (p.y - b.y) * k;
        }
      } else if (lt >= b.track + b.lock) {
        b.hit = true;
        game.fx({ k: 'bolt', x: Math.round(b.x), y: Math.round(b.y) });
        for (const p of game.activePlayers()) {
          const d = dist(p.x, p.y, b.x, b.y);
          if (d < b.r + PLAYER.radius * 0.5) {
            const a = Math.atan2(p.y - b.y, p.x - b.x);
            game.hurt(p, 'lightning', Math.cos(a) * 300, Math.sin(a) * 300, null);
          }
        }
      }
    }
    if (this.t >= this.end) this.done = true;
  }
  prims() {
    const out = [];
    for (const b of this.bolts) {
      const lt = this.t - b.delay;
      if (b.hit || lt < 0) continue;
      const locked = lt >= b.track;
      out.push({ k: 'bolt', id: b.id, x: Math.round(b.x), y: Math.round(b.y), r: b.r, lock: locked ? 1 : 0, p: +(locked ? (lt - b.track) / b.lock : lt / b.track).toFixed(2) });
    }
    if (out.length) out.unshift({ k: 'storm', p: 1 });
    return out;
  }
  danger(x, y) {
    for (const b of this.bolts) {
      if (!b.hit && this.t >= b.delay && dist(x, y, b.x, b.y) < b.r + PLAYER.radius + 20) return 1;
    }
    return 0;
  }
}

// ---------- 🌪️ 龍捲風 ----------
export class TornadoEvent extends BaseEvent {
  constructor(game, intensity) {
    super('tornado');
    const count = intensity >= 3 ? 2 : 1;
    this.life = 8.5;
    this.pullR = 175;
    this.storms = [];
    for (let k = 0; k < count; k++) {
      const side = pick(['l', 'r', 't', 'b']);
      const x = side === 'l' ? 70 : side === 'r' ? WORLD_W - 70 : rand(120, WORLD_W - 120);
      const y = side === 't' ? 70 : side === 'b' ? WORLD_H - 70 : rand(100, WORLD_H - 100);
      this.storms.push({ id: this.id * 100 + k, x, y, a: Math.atan2(WORLD_H / 2 - y, WORLD_W / 2 - x), turn: 0 });
    }
  }
  update(dt, game) {
    this.t += dt;
    const grow = Math.min(1, this.t / 0.8) * Math.min(1, (this.life - this.t) / 0.6);
    for (const s of this.storms) {
      s.turn += rand(-3, 3) * dt;
      s.turn *= 0.98;
      s.a += s.turn * dt;
      // 偶爾朝玩家飄過去
      const ps = game.activePlayers();
      if (ps.length && Math.random() < dt * 0.6) {
        const p = pick(ps);
        s.a = Math.atan2(p.y - s.y, p.x - s.x);
      }
      s.x += Math.cos(s.a) * 115 * dt;
      s.y += Math.sin(s.a) * 115 * dt;
      if (s.x < 60 || s.x > WORLD_W - 60) { s.a = Math.PI - s.a; s.x = Math.max(60, Math.min(WORLD_W - 60, s.x)); }
      if (s.y < 60 || s.y > WORLD_H - 60) { s.a = -s.a; s.y = Math.max(60, Math.min(WORLD_H - 60, s.y)); }
      if (grow <= 0.2) continue;
      for (const p of ps) {
        const d = dist(p.x, p.y, s.x, s.y);
        if (d < this.pullR) {
          const f = 230 * (1 - d / this.pullR) * grow;
          const a = Math.atan2(s.y - p.y, s.x - p.x);
          // 往中心吸 + 一點旋轉
          p.flowX += Math.cos(a) * f + Math.cos(a + Math.PI / 2) * f * 0.5;
          p.flowY += Math.sin(a) * f + Math.sin(a + Math.PI / 2) * f * 0.5;
        }
        if (d < 34 && !p.invuln) {
          const fa = rand(0, Math.PI * 2);
          game.hurt(p, 'tornado', Math.cos(fa) * 820, Math.sin(fa) * 820, null);
        }
      }
    }
    if (this.t >= this.life) this.done = true;
  }
  prims() {
    const g = Math.max(0, Math.min(1, this.t / 0.8) * Math.min(1, (this.life - this.t) / 0.6));
    return this.storms.map((s) => ({ k: 'tornado', id: s.id, x: Math.round(s.x), y: Math.round(s.y), g: +g.toFixed(2), R: this.pullR }));
  }
  danger(x, y) {
    for (const s of this.storms) if (dist(x, y, s.x, s.y) < this.pullR + 20) return 0.9;
    return 0;
  }
}

// ---------- 📦 空投障礙 ----------
export class CratesEvent extends BaseEvent {
  constructor(game, intensity) {
    super('crates');
    const count = 3 + intensity * 2;
    const free = [];
    for (let i = 0; i < COLS * ROWS; i++) if (game.isFloor(i) && !game.isSolid(i)) free.push(i);
    shuffle(free);
    // 一半瞄準玩家附近
    const near = [];
    for (const p of game.activePlayers()) {
      const i = game.tileIndexAt(p.x + rand(-50, 50), p.y + rand(-50, 50));
      if (i >= 0 && game.isFloor(i) && !game.isSolid(i)) near.push(i);
    }
    const chosen = new Set();
    for (const i of shuffle(near)) { if (chosen.size >= Math.ceil(count / 2)) break; chosen.add(i); }
    for (const i of free) { if (chosen.size >= count) break; chosen.add(i); }
    this.drops = [...chosen].map((i, k) => ({ i, delay: rand(0, 1.0) + k * 0.05, warn: 1.4, landed: false }));
    this.end = Math.max(...this.drops.map((d) => d.delay + d.warn)) + 0.1;
  }
  update(dt, game) {
    this.t += dt;
    for (const d of this.drops) {
      if (d.landed || this.t < d.delay + d.warn) continue;
      d.landed = true;
      const cx = (d.i % COLS + 0.5) * TILE, cy = (Math.floor(d.i / COLS) + 0.5) * TILE;
      if (!game.isFloor(d.i)) { game.fx({ k: 'bfall', x: cx, y: cy }); continue; }
      game.fx({ k: 'thud', x: cx, y: cy });
      for (const p of game.activePlayers()) {
        if (Math.abs(p.x - cx) < TILE / 2 + PLAYER.radius * 0.6 && Math.abs(p.y - cy) < TILE / 2 + PLAYER.radius * 0.6) {
          const a = Math.atan2(p.y - cy, p.x - cx);
          game.hurt(p, 'crates', Math.cos(a) * 460, Math.sin(a) * 460, null);
        }
      }
      game.placeCrate(d.i);
    }
    if (this.t >= this.end) this.done = true;
  }
  prims() {
    const out = [];
    for (const d of this.drops) {
      const lt = this.t - d.delay;
      if (d.landed || lt < 0) continue;
      out.push({ k: 'drop', x: (d.i % COLS + 0.5) * TILE, y: (Math.floor(d.i / COLS) + 0.5) * TILE, p: +(lt / d.warn).toFixed(2) });
    }
    return out;
  }
  danger(x, y) {
    for (const d of this.drops) {
      if (d.landed) continue;
      const cx = (d.i % COLS + 0.5) * TILE, cy = (Math.floor(d.i / COLS) + 0.5) * TILE;
      if (Math.abs(x - cx) < TILE / 2 + PLAYER.radius + 4 && Math.abs(y - cy) < TILE / 2 + PLAYER.radius + 4) return 1;
    }
    return 0;
  }
}

// ---------- 🧊 冰凍地板（狀態） ----------
export class IceEvent extends BaseEvent {
  constructor() {
    super('ice');
    this.life = 8;
    this.modifier = true;
  }
  update(dt, game) {
    this.t += dt;
    game.ice = true;
    if (this.t >= this.life) this.done = true;
  }
  prims() {
    return [{ k: 'ice', g: +Math.min(1, this.t / 0.6, (this.life - this.t) / 0.6).toFixed(2) }];
  }
}

// ---------- 🔄 控制反轉（狀態） ----------
export class ReverseEvent extends BaseEvent {
  constructor() {
    super('reverse');
    this.life = 6.5;
    this.modifier = true;
  }
  update(dt, game) {
    this.t += dt;
    game.reverse = true;
    if (this.t >= this.life) this.done = true;
  }
  prims() {
    return [{ k: 'rev', g: +Math.min(1, this.t / 0.4, (this.life - this.t) / 0.4).toFixed(2) }];
  }
}

// ---------- 👻 幽靈炸彈（被淘汰的玩家丟的） ----------
export class GhostBomb extends BaseEvent {
  constructor(owner) {
    super('bomb');
    this.major = false;
    this.owner = owner.id;
    this.slot = owner.slot;
    this.x = owner.x;
    this.y = owner.y;
    this.r = 56;
    this.warn = 1.4;
  }
  update(dt, game) {
    this.t += dt;
    if (this.t < this.warn) return;
    this.done = true;
    game.fx({ k: 'boom', x: Math.round(this.x), y: Math.round(this.y), r: this.r, ghost: this.slot });
    const owner = game.playerById(this.owner);
    for (const p of game.activePlayers()) {
      const d = dist(p.x, p.y, this.x, this.y);
      if (d < this.r + PLAYER.radius * 0.5) {
        const a = Math.atan2(p.y - this.y, p.x - this.x);
        game.hurt(p, 'bomb', Math.cos(a) * 450, Math.sin(a) * 450, owner);
      }
    }
  }
  prims() {
    return [{ k: 'bomb', x: Math.round(this.x), y: Math.round(this.y), r: this.r, p: +(this.t / this.warn).toFixed(2), c: this.slot }];
  }
  danger(x, y) {
    return dist(x, y, this.x, this.y) < this.r + PLAYER.radius + 6 ? 1 : 0;
  }
}

export const EVENT_CLASSES = {
  fire: FireEvent,
  meteor: MeteorEvent,
  collapse: CollapseEvent,
  flood: FloodEvent,
  boulder: BoulderEvent,
  lightning: LightningEvent,
  tornado: TornadoEvent,
  crates: CratesEvent,
  ice: IceEvent,
  reverse: ReverseEvent,
};

// 各階段可出現的事件與權重
export const EVENT_WEIGHTS = [
  { fire: 3, meteor: 3, collapse: 2, boulder: 2, crates: 2, flood: 1.5, lightning: 1.2 },
  { fire: 3, meteor: 3, collapse: 2.5, boulder: 2, crates: 1.5, flood: 2, lightning: 2, tornado: 2, ice: 1.4, reverse: 1 },
  { fire: 3, meteor: 3, collapse: 3, boulder: 2.5, crates: 1.5, flood: 2, lightning: 2.5, tornado: 2.5, ice: 1.5, reverse: 1.2 },
  { fire: 2.5, meteor: 3, boulder: 2, lightning: 3, tornado: 1.5, ice: 1 },
];
