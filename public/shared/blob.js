// 角色「糰糰」的繪製，主機和手機共用。

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

// amt > 0 變亮，amt < 0 變暗
export function shade(hex, amt) {
  const [r, g, b] = hexToRgb(hex);
  const t = amt < 0 ? 0 : 255;
  const k = Math.abs(amt);
  const f = (v) => Math.round(v + (t - v) * k);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

export function rgba(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

// 畫一顆愛心，fill: 0 空、0.5 半顆、1 滿
export function drawHeart(ctx, x, y, size, fill = 1) {
  const path = () => {
    ctx.beginPath();
    const s = size;
    ctx.moveTo(x, y + s * 0.35);
    ctx.bezierCurveTo(x, y - s * 0.05, x - s * 0.55, y - s * 0.15, x - s * 0.55, y + s * 0.15);
    ctx.bezierCurveTo(x - s * 0.55, y + s * 0.45, x - s * 0.15, y + s * 0.6, x, y + s * 0.85);
    ctx.bezierCurveTo(x + s * 0.15, y + s * 0.6, x + s * 0.55, y + s * 0.45, x + s * 0.55, y + s * 0.15);
    ctx.bezierCurveTo(x + s * 0.55, y - s * 0.15, x, y - s * 0.05, x, y + s * 0.35);
    ctx.closePath();
  };
  ctx.save();
  ctx.translate(0, -size * 0.4);
  path();
  ctx.fillStyle = 'rgba(30,20,50,0.55)';
  ctx.fill();
  if (fill > 0) {
    ctx.save();
    path();
    ctx.clip();
    ctx.fillStyle = '#ff3b5c';
    const w = size * 1.2;
    ctx.fillRect(x - w / 2, y - size, fill >= 1 ? w : w / 2, size * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(x - size * 0.25, y + size * 0.12, size * 0.12, size * 0.08, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  path();
  ctx.lineWidth = Math.max(1.5, size * 0.1);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
  ctx.restore();
}

// 畫 3 顆心（hp 以半顆心為單位）
export function drawHearts(ctx, cx, y, size, hp, maxHp = 6, gap = 1.25) {
  const n = maxHp / 2;
  const total = (n - 1) * size * gap;
  for (let k = 0; k < n; k++) {
    const v = hp - k * 2;
    drawHeart(ctx, cx - total / 2 + k * size * gap, y, size, v >= 2 ? 1 : v === 1 ? 0.5 : 0);
  }
}

/**
 * 畫角色。座標 (x, y) 是腳底中心。
 * o: { fx, fy 面向, t 時間, moving, ghost, face: 'normal'|'ouch'|'dead'|'happy', alpha, squash }
 */
export function drawBlob(ctx, x, y, r, color, o = {}) {
  const t = o.t ?? 0;
  const fx = o.fx ?? 0, fy = o.fy ?? 0.3;
  const face = o.face ?? 'normal';
  ctx.save();
  ctx.globalAlpha *= o.alpha ?? 1;
  ctx.translate(x, y);

  if (o.ghost) {
    const bob = Math.sin(t * 3 + (o.seed || 0)) * 4;
    ctx.translate(0, -r * 1.2 + bob);
    ctx.globalAlpha *= 0.55;
    ctx.beginPath();
    ctx.arc(0, 0, r, Math.PI, 0);
    const waves = 4;
    for (let k = 0; k <= waves; k++) {
      const wx = r - (k / waves) * 2 * r;
      const wy = r * 0.9 + Math.sin(t * 8 + k * 1.7) * r * 0.12 + (k % 2 ? r * 0.18 : 0);
      ctx.lineTo(wx, wy);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -r, 0, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, shade(color, 0.35));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = r * 0.12;
    ctx.strokeStyle = color;
    ctx.stroke();
    // 眼睛
    ctx.fillStyle = '#2a1b4a';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(s * r * 0.33 + fx * r * 0.15, -r * 0.1 + fy * r * 0.1, r * 0.13, r * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(fx * r * 0.15, r * 0.3, r * 0.14, r * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const bob = o.moving ? Math.abs(Math.sin(t * 14)) * r * 0.18 : Math.sin(t * 3 + (o.seed || 0)) * r * 0.05;
  const squash = o.squash ?? (o.moving ? 1 + Math.sin(t * 28) * 0.04 : 1);

  // 腳
  if (!o.noFeet) {
    const step = o.moving ? Math.sin(t * 14) * r * 0.25 : 0;
    ctx.fillStyle = shade(color, -0.45);
    ctx.beginPath();
    ctx.ellipse(-r * 0.42 + step * 0.3, -r * 0.08 - Math.max(0, step) * 0.3, r * 0.26, r * 0.16, 0, 0, Math.PI * 2);
    ctx.ellipse(r * 0.42 - step * 0.3, -r * 0.08 - Math.max(0, -step) * 0.3, r * 0.26, r * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.translate(0, -r * 0.95 - bob);
  ctx.scale(1 / Math.sqrt(squash), squash);

  // 身體
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.05, r * 0.95, 0, 0, Math.PI * 2);
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.15);
  g.addColorStop(0, shade(color, 0.45));
  g.addColorStop(0.55, color);
  g.addColorStop(1, shade(color, -0.3));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = r * 0.1;
  ctx.strokeStyle = shade(color, -0.45);
  ctx.stroke();

  // 頭上的小芽
  ctx.save();
  ctx.translate(fx * r * 0.1, -r * 0.92);
  ctx.rotate(Math.sin(t * 5 + (o.seed || 0)) * 0.25 - fx * 0.2);
  ctx.strokeStyle = shade(color, -0.45);
  ctx.lineWidth = r * 0.09;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -r * 0.3);
  ctx.stroke();
  ctx.fillStyle = shade(color, -0.2);
  ctx.beginPath();
  ctx.ellipse(-r * 0.17, -r * 0.36, r * 0.2, r * 0.1, -0.5, 0, Math.PI * 2);
  ctx.ellipse(r * 0.17, -r * 0.36, r * 0.2, r * 0.1, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 亮面
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.5, -r * 0.45, r * 0.2, r * 0.12, -0.7, 0, Math.PI * 2);
  ctx.fill();

  // 臉
  const ex = fx * r * 0.22, ey = fy * r * 0.15 - r * 0.08;
  ctx.fillStyle = 'rgba(255,120,150,0.45)';
  ctx.beginPath();
  ctx.ellipse(ex - r * 0.55, ey + r * 0.32, r * 0.16, r * 0.09, 0, 0, Math.PI * 2);
  ctx.ellipse(ex + r * 0.55, ey + r * 0.32, r * 0.16, r * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  if (face === 'ouch' || face === 'dead') {
    ctx.strokeStyle = '#2a1b4a';
    ctx.lineWidth = r * 0.12;
    for (const s of [-1, 1]) {
      const cx = ex + s * r * 0.32, cy = ey;
      const k = r * 0.13;
      ctx.beginPath();
      if (face === 'dead') {
        ctx.moveTo(cx - k, cy - k); ctx.lineTo(cx + k, cy + k);
        ctx.moveTo(cx + k, cy - k); ctx.lineTo(cx - k, cy + k);
      } else {
        ctx.moveTo(cx - s * k, cy - k); ctx.lineTo(cx + s * k, cy); ctx.lineTo(cx - s * k, cy + k);
      }
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(ex, ey + r * 0.38, r * 0.12, r * 0.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#2a1b4a';
    ctx.fill();
  } else if (face === 'happy') {
    ctx.strokeStyle = '#2a1b4a';
    ctx.lineWidth = r * 0.12;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(ex + s * r * 0.32, ey + r * 0.05, r * 0.13, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(ex, ey + r * 0.22, r * 0.2, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.fillStyle = '#2a1b4a';
    ctx.fill();
  } else {
    const blink = (Math.sin(t * 1.3 + (o.seed || 0) * 7) > 0.985);
    for (const s of [-1, 1]) {
      const cx = ex + s * r * 0.32, cy = ey;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.2, blink ? r * 0.04 : r * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      if (!blink) {
        ctx.fillStyle = '#2a1b4a';
        ctx.beginPath();
        ctx.arc(cx + fx * r * 0.07, cy + fy * r * 0.08 + r * 0.03, r * 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(cx + fx * r * 0.07 - r * 0.04, cy + fy * r * 0.08 - r * 0.03, r * 0.04, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = '#2a1b4a';
    ctx.lineWidth = r * 0.08;
    ctx.beginPath();
    ctx.arc(ex, ey + r * 0.3, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  }

  if (o.flash) {
    ctx.fillStyle = `rgba(255,255,255,${o.flash})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.05, r * 0.95, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
