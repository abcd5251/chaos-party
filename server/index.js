// 啟動：npm start
// 大螢幕開 http://localhost:3000 ，手機掃畫面上的 QR Code 加入。
// 外網模式（手機不用連同一個 Wi-Fi）：npm run online，見 online.js。

import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { PORT } from './config.js';
import { Game } from './game.js';
import { Records } from './records.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '..', 'public');

function lanAddress() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' || n.internal) continue;
      let score = 0;
      if (/^(en0|wlan|wl|Wi-Fi|eth0|en1)/i.test(name)) score += 2;
      if (/^192\.168\./.test(n.address)) score += 3;
      else if (/^10\./.test(n.address)) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(n.address)) score += 1;
      if (/^(utun|bridge|vboxnet|vmnet|docker|llw|awdl)/i.test(name)) score -= 5;
      candidates.push({ address: n.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || 'localhost';
}

const base = (process.env.PUBLIC_URL || `http://${lanAddress()}:${PORT}`).replace(/\/$/, '');
const playUrl = `${base}/play`;
const qrSvg = await QRCode.toString(playUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1a1033', light: '#ffffff' } });

const online = process.env.CP_ONLINE === '1';
const records = new Records(); // 成績存在 data/records.json
const game = new Game({ url: playUrl, qrSvg, online, records });

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  else if (p === '/play' || p === '/play/') p = '/play.html';
  const file = path.resolve(PUBLIC, '.' + p);
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('找不到頁面'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  game.onConnect(ws);
  ws.on('message', (data) => game.onMessage(ws, data.toString()));
  ws.on('close', () => game.onClose(ws));
  ws.on('error', () => {});
});

// 清掉斷線但沒送 close 的連線（手機鎖屏常發生）
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 5000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  🎉 混亂派對 Chaos Party 已啟動');
  console.log('');
  console.log(`  大螢幕（主機）：http://localhost:${PORT}`);
  console.log(`  手機加入網址  ：${playUrl}`);
  console.log('');
  console.log(online
    ? '  外網模式：手機用任何網路都能掃大螢幕上的 QR Code 加入。'
    : '  手機要跟這台電腦連同一個 Wi-Fi，掃大螢幕上的 QR Code 即可加入。\n  （大家網路不同的話改用 npm run online）');
  console.log('');
});
