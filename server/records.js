// 成績紀錄：每打完一局就把真人玩家的名次、存活時間記到本機的 data/records.json。
// 總排名規則（跟活動簡報一致）：先比組內名次，同名次再比存活時間，再比擊殺數。
// 同一個人（同一支手機）打很多場時，只算最好的一次。
// 清除紀錄時，舊檔會先備份到 data/backup/，按錯還救得回來。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');

// 比較兩筆成績：負數代表 a 排在前面
export function compareEntries(a, b) {
  return a.pl - b.pl || b.tm - a.tm || b.k - a.k || b.hp - a.hp;
}

export class Records {
  constructor(dir = DATA_DIR) {
    this.dir = dir;
    this.file = path.join(dir, 'records.json');
    this.rounds = this.load();
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(data.rounds) ? data.rounds : [];
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('讀取成績紀錄失敗，先從空白開始：', e.message);
      return [];
    }
  }

  save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, rounds: this.rounds }, null, 2));
    fs.renameSync(tmp, this.file); // 先寫暫存檔再改名，斷電也不會寫壞
  }

  // players: [{ id, n, c, pl, tm, k, hp }]，size：這一局總人數（含電腦）
  addRound(players, size) {
    const no = (this.rounds.at(-1)?.no ?? 0) + 1;
    this.rounds.push({ no, at: new Date().toISOString(), size, players });
    this.save();
  }

  clear() {
    if (!this.rounds.length) return;
    const d = new Date();
    const two = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
    const backupDir = path.join(this.dir, 'backup');
    fs.mkdirSync(backupDir, { recursive: true });
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, path.join(backupDir, `records-${stamp}.json`));
    this.rounds = [];
    this.save();
  }

  // 總排名：每個人取最好的一次，再全部排序（完全同分就並列）
  board() {
    const best = new Map();
    for (const r of this.rounds) {
      for (const p of r.players) {
        const entry = { ...p, round: r.no, size: r.size };
        const prev = best.get(p.id);
        const plays = (prev?.plays ?? 0) + 1;
        if (!prev || compareEntries(entry, prev) < 0) best.set(p.id, { ...entry, plays });
        else prev.plays = plays;
      }
    }
    const rows = [...best.values()].sort(compareEntries);
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      r.rank = prev && compareEntries(prev, r) === 0 ? prev.rank : i + 1;
    });
    return {
      rounds: this.rounds.length,
      rows: rows.map(({ rank, n, c, pl, tm, k, round, size, plays }) => ({ rank, n, c, pl, tm, k, round, size, plays })),
    };
  }
}
