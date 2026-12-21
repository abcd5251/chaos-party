// 外網模式：npm run online
// 自動開一條 Cloudflare 免費臨時通道，把網址放進大螢幕的 QR Code。
// 手機用任何網路（Wi-Fi、自己的熱點、4G/5G）都能加入，不用跟電腦連同一個 Wi-Fi。
// 需要先安裝 cloudflared（macOS：brew install cloudflared）。
// 加上 --no-open 就不會自動打開大螢幕頁面。

import { spawn } from 'node:child_process';
import dns from 'node:dns';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NO_OPEN = process.argv.includes('--no-open');
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

let tunnel = null;
let server = null;
let stopping = false;

function log(msg = '') { console.log(msg ? `  ${msg}` : ''); }

function stopAll(code = 0) {
  process.exitCode = code;
  if (stopping) return;
  stopping = true;
  for (const child of [server, tunnel]) {
    if (child && child.exitCode === null) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 300).unref();
}

process.on('SIGINT', () => { log(); log('👋 正在關閉遊戲和外網通道…'); stopAll(0); });
process.on('SIGTERM', () => stopAll(0));

// 1. 開通道，等它給網址、並連上 Cloudflare
function openTunnelOnce() {
  return new Promise((resolve, reject) => {
    let url = null;
    let done = false;
    let recent = '';
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve(url);
    };
    const timer = setTimeout(() => finish(new Error(
      url ? '通道一直連不上 Cloudflare，請確認這台電腦可以上網。' : '等太久都沒有拿到外網網址，請確認這台電腦可以上網。',
    )), 45000);

    // 用 http2（TCP）連 Cloudflare：場地 Wi-Fi 常常擋或丟 UDP，比預設的 QUIC 穩
    tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${PORT}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    tunnel.on('error', (err) => {
      if (err.code === 'ENOENT') {
        finish(new Error('找不到 cloudflared，請先安裝：\n\n      brew install cloudflared\n\n  （沒有 Homebrew 的話，到 https://developers.cloudflare.com/cloudflared/ 下載）'));
      } else finish(err);
    });
    tunnel.on('exit', (code) => {
      if (!done) {
        const err = new Error(/status 429|Too Many Requests/i.test(recent)
          ? 'Cloudflare 暫時拒絕建立臨時通道（請求太頻繁，HTTP 429）。'
          : `cloudflared 意外結束（代碼 ${code}）。\n  最後的訊息：\n${recent.trim().split('\n').slice(-4).map((l) => '    ' + l.slice(0, 200)).join('\n')}`);
        err.retry = true;
        finish(err);
      }
      else if (!stopping) { log(); log('⚠️  外網通道斷了，遊戲一起關閉。重新執行 npm run online 即可（網址會換新的）。'); stopAll(1); }
    });
    const onData = (buf) => {
      const text = buf.toString();
      recent = (recent + text).slice(-4000);
      if (!url) {
        const m = text.match(URL_RE);
        if (m) url = m[0];
      }
      // 至少一條連線註冊成功，網址才真的能用
      if (url && /Registered tunnel connection/i.test(text)) finish();
    };
    tunnel.stdout.on('data', onData);
    tunnel.stderr.on('data', onData);
  });
}

// Cloudflare 免費通道偶爾會暫時拒絕（429），自動多試幾次
async function openTunnel() {
  const waits = [5, 15, 30];
  for (let attempt = 0; ; attempt++) {
    try {
      return await openTunnelOnce();
    } catch (err) {
      if (tunnel && tunnel.exitCode === null) tunnel.kill('SIGTERM');
      if (!err.retry || attempt >= waits.length || stopping) {
        if (err.retry) err.message += '\n  已經重試好幾次了，請過幾分鐘再執行 npm run online。';
        throw err;
      }
      log(`⚠️  ${err.message.split('\n')[0]} ${waits[attempt]} 秒後重試（第 ${attempt + 2} 次）…`);
      await new Promise((r) => setTimeout(r, waits[attempt] * 1000));
    }
  }
}

// 2. 用這個網址啟動遊戲伺服器
function startServer(url) {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
      env: { ...process.env, PUBLIC_URL: url, CP_ONLINE: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let ready = false;
    server.stdout.on('data', (buf) => {
      process.stdout.write(buf);
      if (!ready && buf.toString().includes('已啟動')) { ready = true; resolve(); }
    });
    server.on('error', reject);
    server.on('exit', (code) => {
      if (!ready) reject(new Error(`遊戲伺服器啟動失敗（代碼 ${code}）。如果是 port ${PORT} 被占用，先關掉另一個正在跑的遊戲，或用 PORT=3001 npm run online。`));
      else if (!stopping) { log('⚠️  遊戲伺服器停止了，外網通道一起關閉。'); stopAll(code || 1); }
    });
  });
}

// 3. 從外網實際連一次，確定手機打得開。
// 用公共 DNS（1.1.1.1／8.8.8.8）查網址，不碰這台電腦和路由器的 DNS 快取：
// 太早查到「找不到」會被快取一陣子，同一個 Wi-Fi 的手機反而打不開。
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resolver = new dns.Resolver({ timeout: 3000, tries: 1 });
resolver.setServers(['1.1.1.1', '8.8.8.8']);
function publicLookup(hostname, opts, cb) {
  resolver.resolve4(hostname, (err, addrs) => {
    if (err) return cb(err);
    if (opts && opts.all) return cb(null, addrs.map((address) => ({ address, family: 4 })));
    cb(null, addrs[0], 4);
  });
}
function fetchOk(url) {
  return new Promise((resolve) => {
    const req = https.get(url, { lookup: publicLookup, timeout: 6000 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}
async function checkPublic(url) {
  await sleep(3000); // 先讓 Cloudflare 把網址生效
  for (let i = 0; i < 15; i++) {
    if (await fetchOk(`${url}/play`)) return true;
    await sleep(2000);
  }
  return false;
}

function openBrowser(target) {
  const cmd = process.platform === 'darwin' ? ['open', [target]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', target]]
      : ['xdg-open', [target]];
  try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
}

log();
log('🌐 外網模式：正在開啟 Cloudflare 臨時通道（約 5～15 秒）…');
try {
  const url = await openTunnel();
  await startServer(url);
  log('🔎 正在從外網測試連線…');
  const ok = await checkPublic(url);
  log();
  if (ok) log('✅ 外網連線正常！手機用任何網路（Wi-Fi／熱點／4G／5G）掃 QR Code 都能加入。');
  else log('⚠️  暫時從外網連不到，通常再等幾十秒就好；手機打不開的話，稍後再掃一次。');
  log(`📱 手機網址：${url}/play`);
  log('🛑 玩完按 Ctrl+C 關閉（遊戲和通道會一起關掉）。');
  log('🔒 拿到網址的人都能加入，所以只把 QR Code 給現場的人；每次啟動網址都會換新的。');
  log();
  if (!NO_OPEN) openBrowser(`http://localhost:${PORT}`);
} catch (err) {
  log();
  log(`❌ ${err.message}`);
  log();
  log(`（大家連同一個 Wi-Fi 的話，也可以直接用 npm start，不需要外網通道。）`);
  log();
  stopAll(1);
}
