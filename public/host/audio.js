// 全部用 WebAudio 即時合成，不需要任何音效檔。

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('cp-muted') === '1';
    this.phase = -1; // -1 = 大廳
    this.mode = 'lobby';
    this.step = 0;
    this.lastPlay = {};
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.8;
      this.master.connect(this.ctx.destination);
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.7;
      this.sfxBus.connect(this.master);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.22;
      this.musicBus.connect(this.master);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.nextTime = this.ctx.currentTime + 0.1;
      setInterval(() => this.schedule(), 25);
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('cp-muted', this.muted ? '1' : '0');
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.8;
    return this.muted;
  }

  setMode(mode) { this.mode = mode; }
  setPhase(i) { this.phase = i; }

  // ---------- 基本音色 ----------
  tone(freq, dur, { type = 'square', vol = 0.2, slide = null, when = 0, attack = 0.005, bus = this.sfxBus, filter = null } = {}) {
    const c = this.ctx;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o;
    if (filter) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      o.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise(dur, { vol = 0.3, freq = 1200, type = 'lowpass', slide = null, when = 0, q = 0.8, bus = this.sfxBus } = {}) {
    const c = this.ctx;
    const t = c.currentTime + when;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q;
    if (slide) f.frequency.exponentialRampToValueAtTime(slide, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(bus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  play(name) {
    if (!this.ready || this.muted) return;
    // 同一種音效太密集時節流
    const now = this.ctx.currentTime;
    const minGap = { punchHit: 0.04, whoosh: 0.05, hurt: 0.05, boing: 0.06, dash: 0.05, bump: 0.06, tick: 0.05, pop: 0.05, knock: 0.05 }[name] ?? 0.02;
    if (now - (this.lastPlay[name] || 0) < minGap) return;
    this.lastPlay[name] = now;
    switch (name) {
      case 'whoosh': this.noise(0.12, { vol: 0.12, freq: 2500, type: 'bandpass', slide: 800, q: 2 }); break;
      case 'punchHit':
        this.noise(0.08, { vol: 0.35, freq: 1800 });
        this.tone(180, 0.12, { type: 'sine', vol: 0.4, slide: 60 });
        break;
      case 'hurt':
        this.tone(520, 0.18, { type: 'square', vol: 0.12, slide: 180, filter: 2500 });
        break;
      case 'boing': this.tone(300, 0.18, { type: 'sine', vol: 0.18, slide: 600 }); break;
      case 'ko':
        this.tone(660, 0.12, { type: 'square', vol: 0.12, filter: 3000 });
        this.tone(440, 0.12, { type: 'square', vol: 0.12, when: 0.1, filter: 3000 });
        this.tone(220, 0.4, { type: 'square', vol: 0.14, when: 0.2, slide: 90, filter: 2000 });
        this.noise(0.3, { vol: 0.3, freq: 900 });
        break;
      case 'fall': this.tone(900, 0.7, { type: 'sine', vol: 0.2, slide: 120 }); break;
      case 'fallSmall': this.tone(500, 0.4, { type: 'sine', vol: 0.1, slide: 100 }); break;
      case 'pop': this.tone(500, 0.1, { type: 'sine', vol: 0.2, slide: 1200 }); break;
      case 'dash': this.noise(0.2, { vol: 0.2, freq: 600, type: 'bandpass', slide: 3000, q: 1.5 }); break;
      case 'bump': this.tone(150, 0.1, { type: 'sine', vol: 0.3, slide: 80 }); break;
      case 'boom':
        this.noise(0.7, { vol: 0.6, freq: 1500, slide: 100 });
        this.tone(110, 0.5, { type: 'sine', vol: 0.5, slide: 35 });
        break;
      case 'thunder':
        this.noise(0.12, { vol: 0.6, freq: 6000, type: 'highpass' });
        this.noise(1.0, { vol: 0.45, freq: 600, slide: 80, when: 0.05 });
        break;
      case 'crash': this.noise(0.4, { vol: 0.4, freq: 2500, slide: 300 }); break;
      case 'thud':
        this.tone(90, 0.25, { type: 'sine', vol: 0.5, slide: 40 });
        this.noise(0.15, { vol: 0.25, freq: 500 });
        break;
      case 'crack': this.noise(0.25, { vol: 0.4, freq: 3000, type: 'bandpass', slide: 700, q: 3 }); break;
      case 'knock': this.tone(320, 0.06, { type: 'triangle', vol: 0.3 }); break;
      case 'heal':
        [0, 4, 7, 12].forEach((n, k) => this.tone(mtof(72 + n), 0.15, { type: 'triangle', vol: 0.18, when: k * 0.06 }));
        break;
      case 'ding': this.tone(1320, 0.3, { type: 'sine', vol: 0.12 }); break;
      case 'tick': this.tone(1000, 0.05, { type: 'square', vol: 0.06 }); break;
      case 'alarm':
        for (let k = 0; k < 3; k++) {
          this.tone(880, 0.12, { type: 'square', vol: 0.08, when: k * 0.24, filter: 3000 });
          this.tone(660, 0.12, { type: 'square', vol: 0.08, when: k * 0.24 + 0.12, filter: 3000 });
        }
        break;
      case 'phase':
        [0, 3, 7, 12, 15].forEach((n, k) => this.tone(mtof(57 + n), 0.2, { type: 'sawtooth', vol: 0.08, when: k * 0.08, filter: 2500 }));
        break;
      case 'beep': this.tone(660, 0.15, { type: 'square', vol: 0.12, filter: 3000 }); break;
      case 'go':
        this.tone(990, 0.35, { type: 'square', vol: 0.14, filter: 4000 });
        this.tone(1320, 0.35, { type: 'square', vol: 0.1, when: 0.05, filter: 4000 });
        break;
      case 'win':
        [0, 4, 7, 12, 7, 12, 16].forEach((n, k) => this.tone(mtof(67 + n), k === 6 ? 0.6 : 0.16, { type: 'square', vol: 0.1, when: k * 0.12, filter: 3500 }));
        break;
      default: break;
    }
  }

  // ---------- 背景音樂：簡單的步進編曲 ----------
  schedule() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    while (this.nextTime < this.ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime - this.ctx.currentTime);
      const bpm = this.mode === 'playing' ? [124, 132, 140, 152][Math.max(0, this.phase)] : this.mode === 'results' ? 100 : 108;
      this.nextTime += 60 / bpm / 4;
      this.step++;
    }
  }

  playStep(step, when) {
    if (this.muted || when < 0) return;
    const s = step % 16;
    const bar = Math.floor(step / 16) % 4;
    const chords = [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [7, 11, 14]]; // C Am F G
    const ch = chords[bar];
    const root = 48 + ch[0];
    const bus = this.musicBus;
    const playing = this.mode === 'playing' || this.mode === 'countdown';
    const ph = playing ? Math.max(0, this.phase) : -1;

    // 鼓
    if (playing) {
      if (s % 4 === 0) this.tone(150, 0.18, { type: 'sine', vol: 0.9, slide: 45, when, bus });
      if (s === 4 || s === 12) this.noise(0.14, { vol: 0.35, freq: 2500, type: 'bandpass', q: 0.7, when, bus });
      if (s % 2 === 1) this.noise(0.04, { vol: ph >= 2 ? 0.2 : 0.12, freq: 8000, type: 'highpass', when, bus });
      if (ph >= 3 && s % 2 === 0) this.noise(0.03, { vol: 0.1, freq: 9000, type: 'highpass', when, bus });
    } else {
      if (s === 0 || s === 10) this.tone(120, 0.2, { type: 'sine', vol: 0.6, slide: 50, when, bus });
      if (s % 4 === 2) this.noise(0.03, { vol: 0.08, freq: 8000, type: 'highpass', when, bus });
    }

    // 貝斯
    if (playing) {
      if (s % 2 === 0) this.tone(mtof(root - 12 + (s % 8 === 6 ? 12 : 0)), 0.14, { type: 'square', vol: 0.22, when, bus, filter: 700 + ph * 250 });
    } else if (s === 0 || s === 6 || s === 10) {
      this.tone(mtof(root - 12), 0.3, { type: 'triangle', vol: 0.35, when, bus });
    }

    // 琶音
    const arpEvery = playing ? (ph >= 1 ? 1 : 2) : 2;
    if (s % arpEvery === 0) {
      const n = ch[(s / arpEvery) % 3 | 0] + 60 + (Math.floor(s / 6) % 2 ? 12 : 0);
      this.tone(mtof(n), 0.1, { type: playing ? 'square' : 'triangle', vol: playing ? 0.06 : 0.09, when, bus, filter: 3000 });
    }
    // 主旋律（遊戲中）
    if (playing && ph >= 2 && (s === 0 || s === 3 || s === 6 || s === 10)) {
      const mel = [12, 14, 16, 19][(s / 3 | 0) % 4] + ch[0];
      this.tone(mtof(60 + mel), 0.18, { type: 'sawtooth', vol: 0.05, when, bus, filter: 2200 });
    }
  }
}
