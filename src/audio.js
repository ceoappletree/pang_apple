// 효과음 — 파일 없이 WebAudio로 합성한다
export class Sfx {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  /** 첫 터치에서 호출 (브라우저는 사용자 동작 뒤에만 소리를 허용한다) */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.55;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch { this.ctx = null; }
  }

  play(name, arg) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const fn = SOUNDS[name];
    if (fn) { try { fn(this, arg ?? 0); } catch { /* 소리는 실패해도 게임은 계속 */ } }
  }

  tone(freq, dur, { type = 'sine', vol = 0.2, to = null, delay = 0, attack = 0.005 } = {}) {
    const c = this.ctx, t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  noise(dur, { vol = 0.15, freq = 1200, q = 0.8, delay = 0, type = 'lowpass' } = {}) {
    const c = this.ctx, t0 = c.currentTime + delay;
    const n = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0);
  }
}

const SOUNDS = {
  go: (s) => { s.tone(280, 0.14, { type: 'triangle', vol: 0.16, to: 640 }); s.noise(0.12, { vol: 0.05, freq: 2400 }); },
  board: (s, k) => s.tone(520 + 420 * k, 0.07, { type: 'triangle', vol: 0.13 }),
  pop: (s, k) => s.tone(640 + 260 * k, 0.05, { type: 'sine', vol: 0.07 }),
  full: (s) => { s.tone(880, 0.12, { type: 'triangle', vol: 0.16 }); s.tone(1320, 0.2, { type: 'triangle', vol: 0.16, delay: 0.09 }); },
  leave: (s) => { s.tone(120, 0.4, { type: 'sawtooth', vol: 0.07, to: 230 }); s.noise(0.35, { vol: 0.07, freq: 900 }); },
  arrive: (s) => { s.noise(0.22, { vol: 0.09, freq: 3200, type: 'highpass' }); s.tone(392, 0.12, { type: 'square', vol: 0.045, delay: 0.05 }); },
  bump: (s) => { s.tone(150, 0.14, { vol: 0.3, to: 55 }); s.noise(0.09, { vol: 0.16, freq: 700 }); },
  deny: (s) => s.tone(210, 0.13, { type: 'square', vol: 0.07, to: 150 }),
  reverse: (s) => { for (let i = 0; i < 3; i++) s.tone(1040, 0.085, { type: 'square', vol: 0.045, delay: i * 0.17 }); },
  park: (s) => { s.tone(180, 0.08, { vol: 0.2, to: 110 }); s.tone(560, 0.12, { type: 'triangle', vol: 0.13, to: 820, delay: 0.05 }); },
  honk: (s) => { s.tone(349, 0.2, { type: 'square', vol: 0.06 }); s.tone(440, 0.2, { type: 'square', vol: 0.06 }); },
  unlock: (s) => [523, 659, 784].forEach((f, i) => s.tone(f, 0.12, { type: 'triangle', vol: 0.14, delay: i * 0.07 })),
  win: (s) => [523, 659, 784, 1047, 1319].forEach((f, i) => s.tone(f, 0.22, { type: 'triangle', vol: 0.17, delay: i * 0.1 })),
  fail: (s) => [392, 330, 262].forEach((f, i) => s.tone(f, 0.26, { type: 'triangle', vol: 0.15, delay: i * 0.16 })),
  tap: (s) => s.tone(700, 0.04, { vol: 0.08 }),
  thaw: (s) => { s.noise(0.2, { vol: 0.11, freq: 5200, type: 'highpass' }); [1568, 2093, 2637].forEach((f, i) => s.tone(f, 0.1, { vol: 0.08, delay: i * 0.045 })); },
  reveal: (s) => [659, 880, 1175].forEach((f, i) => s.tone(f, 0.1, { type: 'triangle', vol: 0.12, delay: i * 0.06 })),
  dock: (s) => s.tone(240, 0.07, { vol: 0.14, to: 170 }),
};
