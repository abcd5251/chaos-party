// 電腦玩家：人數不夠時補位，也方便一個人測試。
// 策略很簡單：危險就躲、安全就去追人揍、血少就去撿愛心。

import { WORLD_W, WORLD_H, MAX_HP } from './config.js';

const rand = (a, b) => a + Math.random() * (b - a);

function steer(p, dx, dy) {
  const m = Math.hypot(dx, dy);
  if (m < 1) { p.inX = 0; p.inY = 0; return; }
  p.inX = dx / m;
  p.inY = dy / m;
}

// 找出往哪個方向走最安全
function safestDirection(p, g, prefer = null) {
  let best = null, bestScore = Infinity;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const cx = Math.cos(a), cy = Math.sin(a);
    let score = g.dangerAt(p.x + cx * 60, p.y + cy * 60) * 2 +
                g.dangerAt(p.x + cx * 120, p.y + cy * 120) +
                g.dangerAt(p.x + cx * 30, p.y + cy * 30) * 3;
    // 稍微偏好往中間
    score += Math.hypot(p.x + cx * 100 - WORLD_W / 2, p.y + cy * 100 - WORLD_H / 2) * 0.0015;
    if (prefer) score -= (cx * prefer[0] + cy * prefer[1]) * 0.3;
    if (score < bestScore) { bestScore = score; best = [cx, cy]; }
  }
  return best;
}

export function updateBot(p, g, dt) {
  const ai = p.ai;
  ai.think -= dt;
  if (ai.think > 0) return;
  ai.think = rand(0.08, 0.17);

  if (g.mode === 'countdown') { p.inX = p.inY = 0; return; }
  // 反轉時電腦也會被整到：先算好方向再反過來送
  const flip = g.reverse ? -1 : 1;
  const go = (dx, dy) => { steer(p, dx * flip, dy * flip); };

  if (p.ghost) {
    const targets = g.activePlayers();
    if (!targets.length) { go(WORLD_W / 2 - p.x, WORLD_H / 2 - p.y); return; }
    let t = targets[0], td = Infinity;
    for (const q of targets) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < td) { td = d; t = q; }
    }
    go(t.x - p.x, t.y - p.y);
    if (td < 50 && p.bombCd <= 0 && Math.random() < 0.3) g.onAttack(p);
    return;
  }
  if (!p.alive || p.fallT > 0) { p.inX = p.inY = 0; return; }

  // 反應不會太完美：要一點時間才會發現危險，發現後會持續逃一下
  ai.flee = Math.max(0, (ai.flee || 0) - 0.12);
  const here = g.dangerAt(p.x, p.y);
  const notices = ai.flee > 0 || Math.random() < ai.skill * 0.4;

  // 1) 躲危險
  if (here > 0.3 && notices) {
    ai.flee = 0.5;
    const dir = safestDirection(p, g);
    if (dir) {
      go(dir[0], dir[1]);
      if (here >= 1 && p.dashCd <= 0 && Math.random() < 0.3 * ai.skill) {
        p.inX = dir[0] * flip; p.inY = dir[1] * flip;
        g.onDash(p);
      }
    }
    return;
  }

  // 2) 血少就撿愛心
  if (p.hp < MAX_HP && g.pickups.length) {
    let h = null, hd = Infinity;
    for (const k of g.pickups) {
      const d = Math.hypot(k.x - p.x, k.y - p.y);
      if (d < hd) { hd = d; h = k; }
    }
    if (h && hd < 450) { moveSafely(p, g, h.x - p.x, h.y - p.y, go); return; }
  }

  // 3) 追人揍
  let target = null, tdist = Infinity;
  for (const q of g.activePlayers()) {
    if (q === p) continue;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < tdist) { tdist = d; target = q; }
  }
  // 心情：一陣子想打架、一陣子只想閒晃
  ai.mood -= 0.12;
  if (ai.mood <= 0) {
    ai.mood = rand(2, 5);
    ai.hunting = Math.random() < (g.mode === 'lobby' ? 0.25 : 0.35);
  }
  if (target && tdist < ai.aggro && ai.hunting) {
    const dx = target.x - p.x, dy = target.y - p.y;
    if (tdist < 62 && p.punchCd <= 0 && Math.random() < 0.25) {
      p.fx = dx / tdist; p.fy = dy / tdist;
      g.onAttack(p);
    }
    if (tdist > 40) moveSafely(p, g, dx, dy, go);
    else go(dx * 0.2, dy * 0.2);
    // 偶爾衝刺撞人
    if (tdist < 160 && tdist > 70 && p.dashCd <= 0 && Math.random() < 0.06) g.onDash(p);
    return;
  }

  // 4) 閒晃
  if (Math.hypot(ai.wx - p.x, ai.wy - p.y) < 40 || Math.random() < 0.02) {
    ai.wx = rand(120, WORLD_W - 120);
    ai.wy = rand(100, WORLD_H - 100);
  }
  moveSafely(p, g, ai.wx - p.x, ai.wy - p.y, go);
}

function moveSafely(p, g, dx, dy, go) {
  const m = Math.hypot(dx, dy) || 1;
  const ux = dx / m, uy = dy / m;
  if (g.dangerAt(p.x + ux * 50, p.y + uy * 50) >= 1 || g.dangerAt(p.x + ux * 25, p.y + uy * 25) >= 1) {
    const dir = safestDirection(p, g, [ux, uy]);
    if (dir) { go(dir[0], dir[1]); return; }
  }
  go(ux, uy);
}
