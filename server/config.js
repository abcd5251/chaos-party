// 遊戲參數集中在這裡，想調整難度或時間就改這個檔案。

export const PORT = Number(process.env.PORT) || 3000;

// 地圖：COLS x ROWS 格，每格 TILE 單位
export const TILE = 60;
export const COLS = 18;
export const ROWS = 10;
export const WORLD_W = COLS * TILE;
export const WORLD_H = ROWS * TILE;

// 一局最長秒數（保險上限）。加上倒數 3.5 秒、結算 3 秒，整局一定在 3 分鐘內結束。
// 實際上「毒霧」會在上限之前分出勝負，見下面的 POISON。
export const ROUND_TIME = 150;
export const COUNTDOWN = 3.5;

// 各階段開始的「已經過秒數」：越後面災難越頻繁、越多個同時發生
export const PHASES = [
  { at: 0, name: '暖身', interval: 4.6, maxActive: 1, intensity: 1 },
  { at: 25, name: '混亂升級', interval: 3.8, maxActive: 2, intensity: 2 },
  { at: 60, name: '大災難', interval: 3.2, maxActive: 3, intensity: 3 },
  { at: 95, name: '最終決戰', interval: 3.6, maxActive: 2, intensity: 3 }, // 地圖從邊緣開始崩塌
];

// 毒霧驟死：時間一到，所有存活玩家每隔 every 秒掉 damage（半顆心為單位），
// 無敵也擋不住，而且不再出現愛心。滿血 6 格最多撐 6 次，所以一定在 ROUND_TIME 前分出勝負。
export const POISON = { at: 130, delay: 1.5, every: 2.5, damage: 1 };

export const MIN_PLAYERS = 2; // 至少 2 人才能開始（電腦玩家也算）
export const MAX_PLAYERS = 10; // 最多人數＝顏色數量
// 血量以「半顆心」為單位：6 = 3 顆心。
// 被揍掉半顆心，被災難打到或掉下去掉一顆心。
export const MAX_HP = 6;
export const DAMAGE = { punch: 1, bomb: 1, default: 2 };

export const PLAYER = {
  radius: 22,
  speed: 250,
  accel: 14, // 越大越靈敏
  iceAccel: 1.6,
  kbDecay: 5, // 擊退衰減
  iceKbDecay: 1.4,
  punchCd: 0.5,
  punchReach: 32,
  punchRadius: 30,
  punchKnock: 560,
  dashTime: 0.18,
  dashSpeed: 760,
  dashCd: 2.0,
  dashBump: 430,
  hurtInvuln: 1.1,
  punchInvuln: 0.4,
  punchShield: 3.0, // 被揍扣血後，這段時間內拳頭只會擊退、不扣血
  respawnInvuln: 2.0,
  fallTime: 0.75,
  ghostSpeed: 320,
  bombCd: 9,
};

// 10 種顏色（同時也是 10 個玩家位置）
export const COLORS = [
  { id: 'red', name: '紅', hex: '#ff4d5e' },
  { id: 'orange', name: '橘', hex: '#ff9a2e' },
  { id: 'yellow', name: '黃', hex: '#ffd93b' },
  { id: 'green', name: '綠', hex: '#3ddc84' },
  { id: 'cyan', name: '青', hex: '#2fd3f5' },
  { id: 'blue', name: '藍', hex: '#5b6cff' },
  { id: 'purple', name: '紫', hex: '#b06bff' },
  { id: 'pink', name: '粉', hex: '#ff6fcf' },
  { id: 'lime', name: '萊姆', hex: '#a3e635' },
  { id: 'brown', name: '棕', hex: '#b0703f' },
];

// 固定的柱子（可當掩體）
export const PILLARS = [
  [4, 2], [13, 2], [4, 7], [13, 7],
];

export const BOT_NAMES = ['阿呆', '小胖', '咪咪', '皮皮', '豆豆', '球球', '嘟嘟', '麻糬', '湯圓', '布丁'];
