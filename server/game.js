// 遊戲主邏輯：伺服器端權威模擬（60Hz），大螢幕只負責畫面，手機只送操作。

import {
  TILE, COLS, ROWS, WORLD_W, WORLD_H, ROUND_TIME, COUNTDOWN, PHASES, POISON, ARENA,
  MIN_PLAYERS, MAX_PLAYERS, MAX_HP, DAMAGE, PLAYER, COLORS, PILLARS, PILLAR_R, BOT_NAMES,
} from './config.js';
import { EVENT_CLASSES, EVENT_WEIGHTS, EVENT_INFO, SOURCE_NAME, GhostBomb } from './events.js';
import { updateBot } from './bots.js';

export const TILE_OK = 0;
export const TILE_WARN = 1; // 裂開中，即將掉落
export const TILE_HOLE = 2; // 暫時的洞
export const TILE_GONE = 3; // 永久消失（最終縮圈）
export const TILE_SWARN = 4; // 縮圈警告

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const now = () => performance.now() / 1000;

export class Game {
  constructor(info) {
    this.info = info; // { url, qrSvg, online, records }
    this.records = info.records || null; // 成績紀錄（存在本機 data/records.json）
    this.hosts = new Set();
    this.phones = new Set(); // 所有手機連線（含還沒加入的）
    this.players = [];
    this.nextPlayerId = 1;
    this.mode = 'lobby'; // lobby | countdown | playing | ending | results
    this.elapsed = 0;
    this.countT = 0;
    this.endT = 0;
    this.startCount = 0;
    this.results = null;
    this.fxQueue = [];
    this.deaths = [];
    this.tickN = 0;
    this.resetArena();
    this.lastTick = now();
    setInterval(() => this.tick(), 1000 / 60);
  }

  // ------------------------------------------------------------------ 地圖
  resetArena() {
    this.tiles = new Uint8Array(COLS * ROWS);
    this.tileT = new Float32Array(COLS * ROWS);
    this.tileHole = new Float32Array(COLS * ROWS);
    this.pillars = new Set(PILLARS.map(([c, r]) => r * COLS + c));
    this.crates = new Map();
    this.events = [];
    this.pickups = [];
    this.ice = false;
    this.reverse = false;
    this.phase = 0;
    this.nextEventAt = 2;
    this.lastTypes = [];
    this.arenaR = 1; // 圓柱平台目前的半徑（比例）
    this.warnR = 0; // 正在閃紅、等一下要縮到的半徑（0 = 沒有）
    this.warnEnd = 0;
    this.shrinkCount = 0;
    this.nextShrinkAt = ARENA.start;
    this.heartAt = 12;
    this.lastEvent = null;
    this.poisonOn = false;
    this.nextPoisonAt = Infinity;
  }

  tileIndexAt(x, y) {
    if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return -1;
    return Math.floor(y / TILE) * COLS + Math.floor(x / TILE);
  }
  isPillar(i) { return this.pillars.has(i); }
  isSolid(i) { return this.pillars.has(i) || this.crates.has(i); }
  isHole(i) { return this.tiles[i] === TILE_HOLE || this.tiles[i] === TILE_GONE; }
  // 圓柱平台：世界座標裡的橢圓（從斜上方看圓柱頂面）
  inArena(x, y, r = this.arenaR) {
    const dx = (x - WORLD_W / 2) / (WORLD_W / 2), dy = (y - WORLD_H / 2) / (WORLD_H / 2);
    return dx * dx + dy * dy <= r * r;
  }
  tileCenter(i) { return [(i % COLS + 0.5) * TILE, (Math.floor(i / COLS) + 0.5) * TILE]; }
  tileInArena(i, margin = 0) { const [x, y] = this.tileCenter(i); return this.inArena(x, y, this.arenaR - margin); }
  isFloor(i) { return i >= 0 && !this.isHole(i) && this.tileInArena(i); }
  isFloorAt(x, y) {
    const i = this.tileIndexAt(x, y);
    return i >= 0 && !this.isHole(i) && this.inArena(x, y);
  }
  randomPointInArena(scale = 0.8) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * this.arenaR * scale;
    return [WORLD_W / 2 + Math.cos(a) * r * WORLD_W / 2, WORLD_H / 2 + Math.sin(a) * r * WORLD_H / 2];
  }

  // 外圈開始閃紅，warn 秒後掉下去
  beginShrink() {
    if (this.warnR || this.arenaR <= ARENA.minR + 0.001) return false;
    this.warnR = Math.max(ARENA.minR, this.arenaR - ARENA.step);
    this.warnEnd = this.elapsed + ARENA.warn;
    if (this.shrinkCount === 0) this.announce('shrink');
    else this.fx({ k: 'alarm' });
    this.shrinkCount++;
    return true;
  }

  finishShrink() {
    const from = this.arenaR;
    this.arenaR = this.warnR;
    this.warnR = 0;
    // 掉出平台的圓柱、箱子一起掉下去
    for (const i of [...this.pillars]) {
      if (this.tileInArena(i, 0.07)) continue;
      this.pillars.delete(i);
      const [x, y] = this.tileCenter(i);
      this.fx({ k: 'bfall', x, y });
    }
    for (const i of [...this.crates.keys()]) {
      if (this.tileInArena(i, 0.03)) continue;
      this.crates.delete(i);
      const [x, y] = this.tileCenter(i);
      this.fx({ k: 'bfall', x, y });
    }
    this.fx({ k: 'ringfall', from: +from.toFixed(3), to: +this.arenaR.toFixed(3) });
  }

  crackTile(i, warn, hole) {
    if (i < 0 || this.pillars.has(i)) return;
    const s = this.tiles[i];
    if (s === TILE_GONE || s === TILE_SWARN) return;
    if (s === TILE_OK) {
      this.tileHole[i] = hole;
      if (warn <= 0) this.makeHole(i, hole);
      else { this.tiles[i] = TILE_WARN; this.tileT[i] = warn; }
    } else if (s === TILE_WARN) {
      this.tileHole[i] = Math.max(this.tileHole[i], hole);
    } else if (s === TILE_HOLE) {
      this.tileT[i] = Math.max(this.tileT[i], hole);
    }
  }

  makeHole(i, dur) {
    this.tiles[i] = TILE_HOLE;
    this.tileT[i] = dur;
    if (this.crates.has(i)) {
      this.crates.delete(i);
      this.fx({ k: 'bfall', x: (i % COLS + 0.5) * TILE, y: (Math.floor(i / COLS) + 0.5) * TILE });
    }
  }

  updateTiles(dt) {
    for (let i = 0; i < this.tiles.length; i++) {
      const s = this.tiles[i];
      if (s === TILE_OK || s === TILE_GONE) continue;
      this.tileT[i] -= dt;
      if (this.tileT[i] > 0) continue;
      if (s === TILE_WARN) this.makeHole(i, this.tileHole[i]);
      else if (s === TILE_HOLE) this.tiles[i] = TILE_OK;
      else if (s === TILE_SWARN) {
        this.tiles[i] = TILE_GONE;
        this.pillars.delete(i);
        this.crates.delete(i);
      }
    }
  }

  placeCrate(i) {
    if (!this.isFloor(i) || this.isSolid(i)) return;
    this.crates.set(i, { hp: 2, life: 14 });
  }

  breakCrate(i, canDrop) {
    if (!this.crates.has(i)) return;
    this.crates.delete(i);
    const x = (i % COLS + 0.5) * TILE, y = (Math.floor(i / COLS) + 0.5) * TILE;
    this.fx({ k: 'crate', x, y });
    if (canDrop && !this.poisonOn && Math.random() < 0.4) this.pickups.push({ id: Math.random(), x, y, life: 10 });
  }

  updateCrates(dt) {
    for (const [i, c] of this.crates) {
      c.life -= dt;
      if (c.life <= 0) this.breakCrate(i, false);
    }
  }

  // ------------------------------------------------------------------ 危險評估（電腦玩家用）
  dangerAt(x, y) {
    const i = this.tileIndexAt(x, y);
    if (i < 0 || !this.inArena(x, y)) return 3;
    const s = this.tiles[i];
    if (s === TILE_HOLE || s === TILE_GONE) return 3;
    if (this.isSolid(i)) return 3;
    let d = s === TILE_WARN || s === TILE_SWARN ? 1.5 : 0;
    if (this.warnR && !this.inArena(x, y, this.warnR)) d += 1.5; // 快掉的外圈
    else if (!this.inArena(x, y, this.arenaR - 0.06)) d += 0.4; // 太靠邊
    for (const ev of this.events) d += ev.danger(x, y);
    return d;
  }

  // ------------------------------------------------------------------ 玩家
  activePlayers() {
    return this.players.filter((p) => p.alive && !p.ghost && p.fallT <= 0);
  }
  playerById(id) { return this.players.find((p) => p.id === id); }
  vip() { return this.players.find((p) => !p.bot && p.connected); }

  makePlayer({ name, slot, bot = false, clientId = null }) {
    const p = {
      id: this.nextPlayerId++, clientId, name, slot, bot,
      ws: null, connected: !bot, discAt: 0,
      x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, kvx: 0, kvy: 0,
      fx: 1, fy: 0, inX: 0, inY: 0,
      hp: MAX_HP, alive: true, ghost: false, invuln: 0, punchShield: 0, hitFlash: 0,
      punchCd: 0, punchT: 0, dashT: 0, dashCd: 0, dashX: 1, dashY: 0, dashHits: new Set(),
      fallT: 0, bombCd: 0, kills: 0, dealt: 0, place: null, deathTime: null,
      lastHitBy: null, lastHitAt: -99,
      slow: 1, flowX: 0, flowY: 0, moving: false,
      ai: bot ? { think: 0, skill: rand(0.55, 0.85), wx: WORLD_W / 2, wy: WORLD_H / 2, aggro: rand(140, 300), mood: 0, hunting: false } : null,
    };
    return p;
  }

  freeSlot() {
    for (let s = 0; s < MAX_PLAYERS; s++) if (!this.players.some((p) => p.slot === s)) return s;
    return -1;
  }

  addBot() {
    if (!['lobby', 'results'].includes(this.mode)) return;
    const slot = this.freeSlot();
    if (slot < 0) return;
    const used = new Set(this.players.map((p) => p.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || `電腦${slot + 1}`;
    const p = this.makePlayer({ name, slot, bot: true });
    this.players.push(p);
    this.respawn(p, true);
    this.rosterChanged();
  }

  removeBot(slot = null) {
    if (!['lobby', 'results'].includes(this.mode)) return;
    const bots = this.players.filter((p) => p.bot && (slot === null || p.slot === slot));
    const b = bots[bots.length - 1];
    if (!b) return;
    this.players = this.players.filter((p) => p !== b);
    this.rosterChanged();
  }

  respawn(p, quiet = false) {
    // 找一個安全、靠近中間、沒人的格子
    let best = null, bestScore = Infinity;
    for (let i = 0; i < COLS * ROWS; i++) {
      if (!this.isFloor(i) || this.isSolid(i) || this.tiles[i] !== TILE_OK) continue;
      const x = (i % COLS + 0.5) * TILE, y = (Math.floor(i / COLS) + 0.5) * TILE;
      if (!this.inArena(x, y, (this.warnR || this.arenaR) - 0.08)) continue;
      let score = this.dangerAt(x, y) * 10 + Math.hypot(x - WORLD_W / 2, y - WORLD_H / 2) * 0.004 + Math.random() * 1.2;
      for (const q of this.players) if (q !== p && q.alive && !q.ghost && Math.hypot(q.x - x, q.y - y) < 60) score += 2;
      if (score < bestScore) { bestScore = score; best = { x, y }; }
    }
    if (!best) best = { x: WORLD_W / 2, y: WORLD_H / 2 };
    p.x = best.x; p.y = best.y;
    p.vx = p.vy = p.kvx = p.kvy = 0;
    p.fallT = 0; p.dashT = 0;
    p.invuln = PLAYER.respawnInvuln;
    if (!quiet) this.fx({ k: 'spawn', x: Math.round(p.x), y: Math.round(p.y), c: p.slot });
  }

  // ------------------------------------------------------------------ 戰鬥
  hurt(p, src, kx, ky, attacker) {
    if (!p.alive || p.ghost || p.fallT > 0) return false;
    if (p.invuln > 0) {
      p.kvx += kx * 0.4; p.kvy += ky * 0.4;
      return false;
    }
    if (src === 'punch' && p.punchShield > 0 && this.mode === 'playing') {
      p.kvx += kx; p.kvy += ky;
      if (attacker) { p.lastHitBy = attacker.id; p.lastHitAt = this.elapsed; }
      this.fx({ k: 'hit', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, soft: 1 });
      return false;
    }
    p.kvx += kx; p.kvy += ky;
    if (attacker && attacker !== p) { p.lastHitBy = attacker.id; p.lastHitAt = this.elapsed; }
    if (this.mode !== 'playing') {
      p.hitFlash = 0.2;
      p.invuln = 0.35;
      this.fx({ k: 'hit', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, soft: 1 });
      return false;
    }
    const dmg = DAMAGE[src] ?? DAMAGE.default;
    p.hp -= dmg;
    if (attacker && attacker !== p) attacker.dealt += dmg; // 打出的傷害（同時淘汰時拿來比）
    p.invuln = src === 'punch' ? PLAYER.punchInvuln : PLAYER.hurtInvuln;
    if (src === 'punch') p.punchShield = PLAYER.punchShield;
    p.hitFlash = 0.3;
    this.fx({ k: 'hit', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, src });
    this.buzz(p, p.hp <= 0 ? [300, 80, 300] : [120]);
    if (p.hp <= 0) this.kill(p, src, attacker);
    return true;
  }

  kill(p, src, attacker) {
    let killer = attacker && attacker !== p ? attacker : null;
    if (!killer && p.lastHitBy && this.elapsed - p.lastHitAt < 4) {
      const k = this.playerById(p.lastHitBy);
      if (k && k !== p) killer = k;
    }
    if (killer) killer.kills++;
    p.alive = false;
    p.ghost = true;
    p.hp = 0;
    p.deathTime = this.elapsed;
    p.bombCd = 3;
    p.fallT = 0;
    p.x = clamp(p.x, 20, WORLD_W - 20);
    p.y = clamp(p.y, 20, WORLD_H - 20);
    p.vx = p.vy = p.kvx = p.kvy = 0;
    this.deaths.push(p);
    const vn = p.name, kn = killer?.name;
    let msg;
    if (src === 'punch') msg = `${kn} 一拳 KO 了 ${vn}！`;
    else if (src === 'fall') msg = killer ? `${kn} 把 ${vn} 推進尖刺坑！` : `${vn} 掉進尖刺坑了…`;
    else if (src === 'bomb') msg = killer ? `👻 ${kn} 的幽靈炸彈炸飛了 ${vn}！` : `${vn} 被幽靈炸彈炸飛了！`;
    else msg = killer ? `${kn} 把 ${vn} 推進了${SOURCE_NAME[src] || '災難'}！` : `${vn} 被${SOURCE_NAME[src] || '災難'}淘汰了！`;
    this.fx({ k: 'ko', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, kc: killer ? killer.slot : -1, msg });
  }

  onAttack(p) {
    if (!['lobby', 'playing', 'ending', 'results'].includes(this.mode)) return;
    if (p.ghost) {
      if (this.mode !== 'playing' || p.bombCd > 0) return;
      p.bombCd = PLAYER.bombCd;
      this.events.push(new GhostBomb(p));
      this.fx({ k: 'bombDrop', x: Math.round(p.x), y: Math.round(p.y), c: p.slot });
      return;
    }
    // 純走位閃避：活著的玩家不能揍人（下面的揍人程式保留，之後想加回來把這行拿掉即可）
    if (!PLAYER.canPunch) return;
    if (!p.alive || p.fallT > 0 || p.punchCd > 0) return;
    p.punchCd = PLAYER.punchCd;
    p.punchT = 0.16;
    const hx = p.x + p.fx * PLAYER.punchReach;
    const hy = p.y + p.fy * PLAYER.punchReach;
    let hit = false;
    for (const q of this.activePlayers()) {
      if (q === p) continue;
      if (Math.hypot(q.x - hx, q.y - hy) < PLAYER.punchRadius + PLAYER.radius) {
        const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const nx = (q.x - p.x) / d, ny = (q.y - p.y) / d;
        this.hurt(q, 'punch', nx * PLAYER.punchKnock, ny * PLAYER.punchKnock, p);
        hit = true;
      }
    }
    // 打箱子
    const ci = this.tileIndexAt(hx + p.fx * 10, hy + p.fy * 10);
    if (ci >= 0 && this.crates.has(ci)) {
      const c = this.crates.get(ci);
      c.hp -= 1;
      hit = true;
      if (c.hp <= 0) this.breakCrate(ci, this.mode === 'playing');
      else this.fx({ k: 'crateHit', x: (ci % COLS + 0.5) * TILE, y: (Math.floor(ci / COLS) + 0.5) * TILE });
    }
    this.fx({ k: 'punch', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, hit: hit ? 1 : 0 });
  }

  onDash(p) {
    if (!PLAYER.canDash) return; // 純走位閃避：沒有衝刺
    if (!['lobby', 'playing', 'ending', 'results'].includes(this.mode)) return;
    if (!p.alive || p.ghost || p.fallT > 0 || p.dashCd > 0) return;
    let dx = p.inX, dy = p.inY;
    if (this.reverse) { dx = -dx; dy = -dy; }
    const m = Math.hypot(dx, dy);
    if (m > 0.2) { dx /= m; dy /= m; } else { dx = p.fx; dy = p.fy; }
    p.dashX = dx; p.dashY = dy;
    p.fx = dx; p.fy = dy;
    p.dashT = PLAYER.dashTime;
    p.dashCd = PLAYER.dashCd;
    p.dashHits.clear();
    this.fx({ k: 'dash', x: Math.round(p.x), y: Math.round(p.y), c: p.slot });
  }

  startFall(p) {
    p.fallT = PLAYER.fallTime;
    p.vx = p.vy = p.kvx = p.kvy = 0;
    p.dashT = 0;
    this.fx({ k: 'fall', x: Math.round(p.x), y: Math.round(p.y), c: p.slot });
    this.buzz(p, [60, 40, 60]);
  }

  finishFall(p) {
    p.fallT = 0;
    const hurt = this.mode === 'playing';
    this.fx({ k: 'spike', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, d: hurt ? 1 : 0 });
    if (hurt) {
      p.hp -= DAMAGE.default;
      p.hitFlash = 0.3;
      this.buzz(p, [200, 60, 200]);
      if (p.hp <= 0) { this.kill(p, 'fall', null); return; }
    }
    this.respawn(p);
  }

  updatePlayer(p, dt) {
    p.punchCd = Math.max(0, p.punchCd - dt);
    p.punchT = Math.max(0, p.punchT - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    p.punchShield = Math.max(0, p.punchShield - dt);
    p.hitFlash = Math.max(0, p.hitFlash - dt);
    p.bombCd = Math.max(0, p.bombCd - dt);

    if (p.fallT > 0) {
      p.fallT -= dt;
      if (p.fallT <= 0) this.finishFall(p);
      return;
    }
    if (this.mode === 'countdown') { p.moving = false; return; }

    let ix = p.inX, iy = p.inY;
    if (this.reverse) { ix = -ix; iy = -iy; }
    const mag = Math.hypot(ix, iy);
    if (mag > 1) { ix /= mag; iy /= mag; }

    if (p.ghost) {
      p.x = clamp(p.x + ix * PLAYER.ghostSpeed * dt, 10, WORLD_W - 10);
      p.y = clamp(p.y + iy * PLAYER.ghostSpeed * dt, 10, WORLD_H - 10);
      if (mag > 0.25) { const m = Math.hypot(ix, iy); p.fx = ix / m; p.fy = iy / m; }
      p.moving = mag > 0.25;
      return;
    }
    if (!p.alive) return;

    if (mag > 0.25 && p.dashT <= 0) {
      const m = Math.hypot(ix, iy);
      p.fx = ix / m; p.fy = iy / m;
    }

    if (p.dashT > 0) {
      p.dashT -= dt;
      p.vx = p.dashX * PLAYER.dashSpeed;
      p.vy = p.dashY * PLAYER.dashSpeed;
      for (const q of this.activePlayers()) {
        if (q === p || p.dashHits.has(q.id)) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < PLAYER.radius * 2.1) {
          p.dashHits.add(q.id);
          const nx = (q.x - p.x) / (d || 1), ny = (q.y - p.y) / (d || 1);
          q.kvx += nx * PLAYER.dashBump; q.kvy += ny * PLAYER.dashBump;
          q.lastHitBy = p.id; q.lastHitAt = this.elapsed;
          this.fx({ k: 'bump', x: Math.round((p.x + q.x) / 2), y: Math.round((p.y + q.y) / 2) });
        }
      }
      if (p.dashT <= 0) { p.vx *= 0.35; p.vy *= 0.35; }
    } else {
      const sp = PLAYER.speed * p.slow;
      const k = this.ice ? PLAYER.iceAccel : PLAYER.accel;
      const a = 1 - Math.exp(-k * dt);
      p.vx += (ix * sp - p.vx) * a;
      p.vy += (iy * sp - p.vy) * a;
    }
    const kd = Math.exp(-(this.ice ? PLAYER.iceKbDecay : PLAYER.kbDecay) * dt);
    p.kvx *= kd; p.kvy *= kd;

    p.x += (p.vx + p.kvx + p.flowX) * dt;
    p.y += (p.vy + p.kvy + p.flowY) * dt;
    this.collideSolids(p);
    p.moving = Math.hypot(p.vx, p.vy) > 40;

    // 衝刺時可以飛越小洞；落地才判定
    if (p.dashT <= 0 && !this.isFloorAt(p.x, p.y)) this.startFall(p);
  }

  collideSolids(p) {
    const R = PLAYER.radius;
    const c0 = Math.floor(p.x / TILE), r0 = Math.floor(p.y / TILE);
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      for (let c = c0 - 1; c <= c0 + 1; c++) {
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
        const ti = r * COLS + c;
        if (this.pillars.has(ti)) { this.collidePillar(p, (c + 0.5) * TILE, (r + 0.5) * TILE); continue; }
        if (!this.crates.has(ti)) continue;
        const rx = c * TILE, ry = r * TILE;
        const nx = clamp(p.x, rx, rx + TILE), ny = clamp(p.y, ry, ry + TILE);
        let dx = p.x - nx, dy = p.y - ny;
        let d = Math.hypot(dx, dy);
        if (d >= R) continue;
        if (d === 0) {
          // 圓心在方塊內：從最近的邊推出去
          const l = p.x - rx, rr = rx + TILE - p.x, t = p.y - ry, b = ry + TILE - p.y;
          const m = Math.min(l, rr, t, b);
          if (m === l) { dx = -1; dy = 0; } else if (m === rr) { dx = 1; dy = 0; } else if (m === t) { dx = 0; dy = -1; } else { dx = 0; dy = 1; }
          p.x += dx * (m + R); p.y += dy * (m + R);
          continue;
        }
        dx /= d; dy /= d;
        p.x += dx * (R - d); p.y += dy * (R - d);
        const vn = p.vx * dx + p.vy * dy;
        if (vn < 0) { p.vx -= vn * dx; p.vy -= vn * dy; }
        const kn = p.kvx * dx + p.kvy * dy;
        if (kn < 0) { p.kvx -= 1.5 * kn * dx; p.kvy -= 1.5 * kn * dy; } // 撞牆反彈
      }
    }
  }

  collidePillar(p, cx, cy) {
    let dx = p.x - cx, dy = p.y - cy;
    let d = Math.hypot(dx, dy);
    const min = PLAYER.radius + PILLAR_R;
    if (d >= min) return;
    if (d === 0) { dx = 1; dy = 0; d = 1; }
    dx /= d; dy /= d;
    p.x = cx + dx * min; p.y = cy + dy * min;
    const vn = p.vx * dx + p.vy * dy;
    if (vn < 0) { p.vx -= vn * dx; p.vy -= vn * dy; }
    const kn = p.kvx * dx + p.kvy * dy;
    if (kn < 0) { p.kvx -= 1.5 * kn * dx; p.kvy -= 1.5 * kn * dy; }
  }

  separatePlayers() {
    const ps = this.activePlayers();
    const D = PLAYER.radius * 2;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], b = ps[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= D) continue;
        if (d === 0) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d = Math.hypot(dx, dy); }
        const push = (D - d) / 2;
        dx /= d; dy /= d;
        a.x -= dx * push; a.y -= dy * push;
        b.x += dx * push; b.y += dy * push;
      }
    }
  }

  // ------------------------------------------------------------------ 愛心
  spawnHeart() {
    if (this.pickups.length >= 2) return;
    const options = [];
    for (let i = 0; i < COLS * ROWS; i++) {
      if (this.tiles[i] !== TILE_OK || this.isSolid(i)) continue;
      const x = (i % COLS + 0.5) * TILE, y = (Math.floor(i / COLS) + 0.5) * TILE;
      if (!this.inArena(x, y, (this.warnR || this.arenaR) - 0.1)) continue;
      if (this.dangerAt(x, y) < 0.5) options.push({ x, y });
    }
    if (!options.length) return;
    const o = options[Math.floor(Math.random() * options.length)];
    this.pickups.push({ id: Math.random(), x: o.x, y: o.y, life: 12 });
    this.fx({ k: 'heartSpawn', x: o.x, y: o.y });
  }

  updatePickups(dt) {
    for (const h of this.pickups) {
      h.life -= dt;
      if (!this.isFloorAt(h.x, h.y)) h.life = 0;
      if (h.life <= 0) continue;
      for (const p of this.activePlayers()) {
        if (p.hp >= MAX_HP) continue;
        if (Math.hypot(p.x - h.x, p.y - h.y) < PLAYER.radius + 18) {
          p.hp = Math.min(MAX_HP, p.hp + 2);
          h.life = 0;
          this.fx({ k: 'heal', x: Math.round(h.x), y: Math.round(h.y), c: p.slot });
          this.buzz(p, [40, 40, 40]);
          break;
        }
      }
    }
    this.pickups = this.pickups.filter((h) => h.life > 0);
  }

  // ------------------------------------------------------------------ 事件導演
  phaseIndexFor(t) {
    let idx = 0;
    PHASES.forEach((ph, i) => { if (t >= ph.at) idx = i; });
    return idx;
  }

  director() {
    const ph = this.phaseIndexFor(this.elapsed);
    if (ph !== this.phase) {
      this.phase = ph;
      this.fx({ k: 'phase', i: ph, name: PHASES[ph].name });
      this.nextEventAt = Math.max(this.nextEventAt, this.elapsed + 2.5);
    }
    if (this.warnR && this.elapsed >= this.warnEnd) this.finishShrink();
    if (!this.warnR && this.elapsed >= this.nextShrinkAt) {
      this.beginShrink();
      this.nextShrinkAt = this.elapsed + ARENA.every;
    }
    if (this.elapsed >= this.nextEventAt) {
      const ok = this.spawnRandomEvent();
      const P = PHASES[this.phase];
      this.nextEventAt = this.elapsed + (ok ? P.interval * rand(0.85, 1.15) : 0.8);
    }
    if (!this.poisonOn && this.elapsed >= this.heartAt) {
      this.spawnHeart();
      this.heartAt = this.elapsed + rand(13, 19);
    }
    if (!this.poisonOn && this.elapsed >= POISON.at) this.startPoison();
    if (this.poisonOn && this.elapsed >= this.nextPoisonAt) {
      this.nextPoisonAt += POISON.every;
      this.poisonTick();
    }
  }

  startPoison() {
    this.poisonOn = true;
    this.pickups = [];
    this.nextPoisonAt = this.elapsed + POISON.delay;
    this.announce('poison');
  }

  // 毒霧：所有存活玩家一起掉血，無敵也擋不住，保證這一局一定會分出勝負
  poisonTick() {
    this.fx({ k: 'poison' });
    for (const p of this.players) {
      if (!p.alive || p.ghost || p.fallT > 0) continue;
      p.hp -= POISON.damage;
      p.hitFlash = 0.3;
      this.fx({ k: 'hit', x: Math.round(p.x), y: Math.round(p.y), c: p.slot, src: 'poison' });
      this.buzz(p, p.hp <= 0 ? [300, 80, 300] : [60]);
      if (p.hp <= 0) this.kill(p, 'poison', null);
    }
  }

  spawnRandomEvent() {
    const P = PHASES[this.phase];
    const majors = this.events.filter((e) => e.major && !e.done);
    if (majors.length >= P.maxActive) return false;
    const active = new Set(majors.map((e) => e.type));
    const modifierActive = majors.some((e) => e.modifier);
    const pool = Object.entries(EVENT_WEIGHTS[this.phase]).filter(([t]) =>
      !active.has(t) && !this.lastTypes.includes(t) &&
      !(modifierActive && (t === 'ice' || t === 'reverse')) &&
      !(t === 'collapse' && active.has('flood')) && !(t === 'flood' && active.has('collapse')));
    if (!pool.length) return false;
    const total = pool.reduce((s, [, w]) => s + w, 0);
    let r = Math.random() * total;
    let type = pool[0][0];
    for (const [t, w] of pool) { r -= w; if (r <= 0) { type = t; break; } }
    const ev = new EVENT_CLASSES[type](this, P.intensity);
    this.events.push(ev);
    this.lastTypes = [type, ...this.lastTypes].slice(0, 2);
    this.announce(type);
    return true;
  }

  // 主持人測試用：大螢幕網址加 ?debug，按數字鍵直接觸發災難
  debugEvent(type) {
    if (this.mode !== 'playing') return;
    if (type === 'shrink') { this.beginShrink(); return; }
    if (type === 'poison') { if (!this.poisonOn) this.startPoison(); return; }
    const C = EVENT_CLASSES[type];
    if (!C) return;
    this.events.push(new C(this, PHASES[this.phase].intensity));
    this.announce(type);
  }

  announce(type) {
    const info = EVENT_INFO[type];
    this.lastEvent = { type, at: this.elapsed };
    this.fx({ k: 'event', type, name: info.name, icon: info.icon, desc: info.desc });
  }

  // ------------------------------------------------------------------ 流程
  startGame() {
    if (this.mode !== 'lobby' || this.players.length < MIN_PLAYERS) return;
    this.resetArena();
    this.mode = 'countdown';
    this.countT = COUNTDOWN;
    this.elapsed = 0;
    this.results = null;
    this.startCount = this.players.length;
    const n = this.players.length;
    const order = [...this.players].sort((a, b) => a.slot - b.slot);
    order.forEach((p, k) => {
      const a = (k / n) * Math.PI * 2 - Math.PI / 2;
      p.x = WORLD_W / 2 + Math.cos(a) * 300;
      p.y = WORLD_H / 2 + Math.sin(a) * 170;
      p.vx = p.vy = p.kvx = p.kvy = 0;
      p.fx = -Math.cos(a); p.fy = -Math.sin(a);
      p.hp = MAX_HP; p.alive = true; p.ghost = false;
      p.kills = 0; p.dealt = 0; p.place = null; p.deathTime = null;
      p.invuln = 0; p.punchShield = 0; p.fallT = 0; p.dashT = 0; p.dashCd = 0; p.punchCd = 0; p.bombCd = 0;
      p.lastHitBy = null; p.lastHitAt = -99;
      this.collideSolids(p);
    });
    this.fx({ k: 'countdown' });
    this.rosterChanged();
  }

  checkEnd() {
    const alive = this.players.filter((p) => p.alive);
    const lastStanding = alive.length <= 1;
    if (lastStanding || this.elapsed >= ROUND_TIME) {
      this.finish(alive, this.elapsed >= ROUND_TIME && !lastStanding);
    }
  }

  finish(alive, timeUp) {
    // 存活者依血量、擊殺數、打出的傷害排名（全部一樣才並列）
    alive.sort((a, b) => b.hp - a.hp || b.kills - a.kills || b.dealt - a.dealt);
    alive.forEach((p, k) => {
      const prev = alive[k - 1];
      p.place = prev && prev.hp === p.hp && prev.kills === p.kills && prev.dealt === p.dealt ? prev.place : k + 1;
    });
    this.mode = 'ending';
    this.endT = 3;
    const winners = this.players.filter((p) => p.place === 1).map((p) => ({ n: p.name, c: p.slot }));
    this.fx({ k: 'end', timeUp: timeUp ? 1 : 0, winners });
    for (const p of this.players) this.buzz(p, p.place === 1 ? [100, 50, 100, 50, 300] : [80]);
  }

  showResults() {
    this.mode = 'results';
    this.results = [...this.players]
      .sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || b.kills - a.kills)
      .map((p) => ({
        c: p.slot, n: p.name, b: p.bot ? 1 : 0, pl: p.place, k: p.kills,
        tm: Math.round(p.deathTime ?? this.elapsed), hp: Math.max(0, p.hp),
      }));
    this.events = [];
    this.recordRound();
    this.rosterChanged();
  }

  // 把這一局真人玩家的名次和存活時間記下來（電腦玩家不算）
  recordRound() {
    if (!this.records) return;
    const humans = this.players.filter((p) => !p.bot).map((p) => ({
      id: p.clientId || `name:${p.name}`, n: p.name, c: p.slot, pl: p.place ?? this.players.length,
      tm: Math.round((p.deathTime ?? this.elapsed) * 10) / 10, k: p.kills, hp: Math.max(0, p.hp),
    }));
    if (!humans.length) return;
    try {
      this.records.addRound(humans, this.players.length);
    } catch (e) {
      console.error('成績寫入失敗：', e.message);
    }
    this.broadcastBoard();
  }

  boardMsg() {
    return { t: 'board', ...(this.records ? this.records.board() : { rounds: 0, rows: [] }) };
  }

  broadcastBoard() {
    const msg = JSON.stringify(this.boardMsg());
    for (const ws of this.hosts) this.send(ws, msg);
  }

  backToLobby() {
    if (this.mode !== 'results') return;
    this.players = this.players.filter((p) => p.bot || p.connected);
    this.resetArena();
    this.mode = 'lobby';
    this.results = null;
    for (const p of this.players) {
      p.hp = MAX_HP; p.alive = true; p.ghost = false; p.place = null; p.deathTime = null; p.kills = 0; p.dealt = 0;
      this.respawn(p, true);
    }
    this.rosterChanged();
  }

  // ------------------------------------------------------------------ 主迴圈
  tick() {
    const t = now();
    const dt = Math.min(0.05, t - this.lastTick);
    this.lastTick = t;
    this.tickN++;
    this.update(dt);
    if (this.tickN % 2 === 0) this.broadcastHosts();
    if (this.tickN % 6 === 0) this.broadcastPhones();
    if (this.tickN % 60 === 0) this.sendLobbyAll();
  }

  update(dt) {
    this.ice = false;
    this.reverse = false;
    for (const p of this.players) { p.slow = 1; p.flowX = 0; p.flowY = 0; }

    if (this.mode === 'lobby') {
      const before = this.players.length;
      const tnow = now();
      this.players = this.players.filter((p) => p.bot || p.connected || tnow - p.discAt < 10);
      if (this.players.length !== before) this.rosterChanged();
    }
    if (this.mode === 'countdown') {
      const prev = Math.ceil(this.countT);
      this.countT -= dt;
      if (Math.ceil(this.countT) !== prev && this.countT > 0) this.fx({ k: 'tick', n: Math.ceil(this.countT) });
      if (this.countT <= 0) {
        this.mode = 'playing';
        this.fx({ k: 'go' });
        for (const p of this.players) this.buzz(p, [150]);
      }
    }
    if (this.mode === 'playing') {
      this.elapsed += dt;
      this.director(dt);
    }
    if (this.mode === 'playing' || this.mode === 'ending') {
      for (const ev of this.events) ev.update(dt, this);
      this.events = this.events.filter((e) => !e.done);
    }
    this.updateTiles(dt);
    this.updateCrates(dt);
    this.updatePickups(dt);

    for (const p of this.players) {
      if (p.bot) updateBot(p, this, dt);
      this.updatePlayer(p, dt);
    }
    this.separatePlayers();

    if (this.deaths.length) {
      // 同一瞬間被淘汰的人：擊殺多、打出傷害多的排前面，全部一樣才並列
      const aliveCount = this.players.filter((p) => p.alive).length;
      const ds = [...this.deaths].sort((a, b) => b.kills - a.kills || b.dealt - a.dealt);
      ds.forEach((d, i) => {
        const prev = ds[i - 1];
        d.place = prev && prev.kills === d.kills && prev.dealt === d.dealt ? prev.place : aliveCount + 1 + i;
      });
      this.deaths = [];
    }
    if (this.mode === 'playing') this.checkEnd();
    if (this.mode === 'ending') {
      this.endT -= dt;
      if (this.endT <= 0) this.showResults();
    }
  }

  fx(e) { this.fxQueue.push(e); }

  // ------------------------------------------------------------------ 網路
  send(ws, msg) {
    if (ws && ws.readyState === 1) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  buzz(p, pattern) {
    if (!p.bot && p.ws) this.send(p.ws, { t: 'buzz', v: pattern });
  }

  initMsg() {
    return {
      t: 'init', tile: TILE, cols: COLS, rows: ROWS, colors: COLORS,
      roundTime: ROUND_TIME, url: this.info.url, qr: this.info.qrSvg, online: !!this.info.online, maxHp: MAX_HP,
      minPlayers: MIN_PLAYERS, maxPlayers: MAX_PLAYERS,
    };
  }

  hostState() {
    const vip = this.vip();
    let tiles = '';
    for (let i = 0; i < this.tiles.length; i++) tiles += this.tiles[i];
    return {
      t: 's',
      m: this.mode,
      rt: Math.max(0, ROUND_TIME - this.elapsed),
      el: this.elapsed,
      ph: this.phase,
      cd: this.countT,
      vip: vip ? vip.slot : -1,
      pl: this.players.map((p) => ({
        id: p.id, s: p.slot, n: p.name, b: p.bot ? 1 : 0, on: p.connected ? 1 : 0,
        x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10,
        fx: +p.fx.toFixed(2), fy: +p.fy.toFixed(2),
        hp: p.hp, a: p.alive ? 1 : 0, g: p.ghost ? 1 : 0,
        iv: p.invuln > 0 ? 1 : 0, hf: p.hitFlash > 0 ? 1 : 0,
        pu: p.punchT > 0 ? 1 : 0, da: p.dashT > 0 ? 1 : 0,
        fa: p.fallT > 0 ? +(1 - p.fallT / PLAYER.fallTime).toFixed(2) : 0,
        mv: p.moving ? 1 : 0, k: p.kills, pl: p.place, wet: p.slow < 1 ? 1 : 0,
        bc: p.ghost ? +(p.bombCd / PLAYER.bombCd).toFixed(2) : 0,
      })),
      ti: tiles,
      pa: [...this.pillars],
      cr: [...this.crates.entries()].map(([i, c]) => [i, c.hp]),
      hz: this.events.flatMap((e) => e.prims()),
      pk: this.pickups.map((h) => [Math.round(h.x), Math.round(h.y), +h.life.toFixed(1)]),
      ice: this.ice ? 1 : 0,
      rev: this.reverse ? 1 : 0,
      po: this.poisonOn ? 1 : 0,
      ar: +this.arenaR.toFixed(3),
      aw: this.warnR ? +this.warnR.toFixed(3) : 0,
      fx: this.fxQueue,
      res: this.mode === 'results' ? this.results : null,
    };
  }

  broadcastHosts() {
    const msg = JSON.stringify(this.hostState());
    this.fxQueue = [];
    for (const ws of this.hosts) this.send(ws, msg);
  }

  youMsg(p) {
    const ev = this.lastEvent && this.elapsed - this.lastEvent.at < 3.5 && this.mode === 'playing'
      ? EVENT_INFO[this.lastEvent.type] : null;
    return {
      t: 'you', m: this.mode, j: 1, s: p.slot, n: p.name,
      hp: p.hp, a: p.alive ? 1 : 0, g: p.ghost ? 1 : 0, f: p.fallT > 0 ? 1 : 0,
      pl: p.place, k: p.kills, tot: this.startCount,
      cnt: this.players.length, min: MIN_PLAYERS, max: MAX_PLAYERS,
      pc: +(p.punchCd / PLAYER.punchCd).toFixed(2),
      dc: +(p.dashCd / PLAYER.dashCd).toFixed(2),
      bc: +(p.bombCd / PLAYER.bombCd).toFixed(2),
      rev: this.reverse ? 1 : 0, ice: this.ice ? 1 : 0, po: this.poisonOn ? 1 : 0,
      eg: this.warnR && p.alive && !p.ghost && !this.inArena(p.x, p.y, this.warnR) ? 1 : 0, // 站在快掉的外圈
      rt: Math.ceil(Math.max(0, ROUND_TIME - this.elapsed)),
      cd: Math.ceil(this.countT),
      ev: ev ? { n: ev.name, i: ev.icon } : null,
      vip: this.vip() === p ? 1 : 0,
      alive: this.players.filter((q) => q.alive).length,
    };
  }

  broadcastPhones() {
    for (const p of this.players) if (!p.bot && p.ws) this.send(p.ws, this.youMsg(p));
  }

  lobbyMsg() {
    return {
      t: 'lobby', m: this.mode, cols: COLORS.map((c) => c.hex), names: COLORS.map((c) => c.name),
      taken: this.players.map((p) => ({ s: p.slot, n: p.name, b: p.bot ? 1 : 0 })),
    };
  }

  sendLobbyAll() {
    const msg = JSON.stringify(this.lobbyMsg());
    for (const ws of this.phones) this.send(ws, msg);
  }

  rosterChanged() {
    this.sendLobbyAll();
    this.broadcastPhones();
  }

  onConnect(ws) {
    ws.role = null;
  }

  onClose(ws) {
    if (ws.role === 'host') this.hosts.delete(ws);
    if (ws.role === 'phone') {
      this.phones.delete(ws);
      const p = ws.player;
      if (p && p.ws === ws) {
        p.ws = null;
        p.connected = false;
        p.discAt = now();
        p.inX = p.inY = 0;
        this.rosterChanged();
      }
    }
  }

  onMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'hello') {
      if (msg.role === 'host') {
        ws.role = 'host';
        this.hosts.add(ws);
        this.send(ws, this.initMsg());
        this.send(ws, this.boardMsg());
      } else {
        ws.role = 'phone';
        this.phones.add(ws);
        const cid = String(msg.id || '').slice(0, 40);
        ws.clientId = cid;
        const p = cid && this.players.find((q) => q.clientId === cid);
        if (p) {
          if (p.ws && p.ws !== ws) this.send(p.ws, { t: 'kicked' });
          p.ws = ws; p.connected = true; ws.player = p;
        }
        this.send(ws, this.lobbyMsg());
        if (p) this.send(ws, this.youMsg(p));
        else this.send(ws, { t: 'you', m: this.mode, j: 0 });
      }
      return;
    }

    if (ws.role === 'host') {
      if (msg.t === 'start') this.startGame();
      else if (msg.t === 'again') this.backToLobby();
      else if (msg.t === 'bot+') this.addBot();
      else if (msg.t === 'bot-') this.removeBot();
      else if (msg.t === 'debug') this.debugEvent(String(msg.type));
      else if (msg.t === 'board') this.send(ws, this.boardMsg());
      else if (msg.t === 'clearBoard' && this.records) {
        try { this.records.clear(); } catch (e) { console.error('清除紀錄失敗：', e.message); }
        this.broadcastBoard();
      }
      return;
    }

    if (ws.role !== 'phone') return;
    const p = ws.player;

    switch (msg.t) {
      case 'join': this.handleJoin(ws, msg); break;
      case 'leave':
        if (p && ['lobby', 'results'].includes(this.mode)) {
          this.players = this.players.filter((q) => q !== p);
          ws.player = null;
          this.send(ws, { t: 'you', m: this.mode, j: 0 });
          this.rosterChanged();
        }
        break;
      case 'in':
        if (p) {
          p.inX = clamp(Number(msg.x) || 0, -1, 1);
          p.inY = clamp(Number(msg.y) || 0, -1, 1);
        }
        break;
      case 'a': if (p) this.onAttack(p); break;
      case 'd': if (p) this.onDash(p); break;
      case 'start': if (p && this.vip() === p) this.startGame(); break;
      case 'again': if (p && this.vip() === p) this.backToLobby(); break;
      default: break;
    }
  }

  handleJoin(ws, msg) {
    if (!['lobby', 'results'].includes(this.mode)) { this.send(ws, { t: 'err', m: '遊戲進行中，請等這一局結束' }); return; }
    const slot = Number(msg.c);
    if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS) return;
    const name = String(msg.n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 8) || `玩家${slot + 1}`;
    const holder = this.players.find((q) => q.slot === slot);
    const me = ws.player;
    if (holder && holder !== me) {
      if (!holder.bot) { this.send(ws, { t: 'err', m: '這個顏色已經被選走了' }); return; }
      this.players = this.players.filter((q) => q !== holder); // 真人可以搶電腦的顏色
    }
    if (me) {
      me.slot = slot;
      me.name = name;
    } else {
      if (this.players.length >= MAX_PLAYERS) {
        const bot = this.players.find((q) => q.bot);
        if (!bot) { this.send(ws, { t: 'err', m: `人數已滿（最多 ${MAX_PLAYERS} 人）` }); return; }
        this.players = this.players.filter((q) => q !== bot);
      }
      // 同一支手機重複加入時沿用舊角色
      const p = this.makePlayer({ name, slot, clientId: ws.clientId });
      p.ws = ws;
      ws.player = p;
      this.players.push(p);
      if (this.mode === 'lobby') this.respawn(p);
      else { p.alive = true; p.ghost = false; p.x = -999; p.y = -999; this.respawn(p, true); }
    }
    this.rosterChanged();
  }
}
