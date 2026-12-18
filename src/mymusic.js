/* 합주팡 — 내 음악으로 연주
 *
 * 플레이어가 넣은 음악 파일을 이 기기 안에서 분석해서 '내 음악' 세트를 만든다. 파일은 어디에도 올리지 않고,
 * 분석 결과(템포, 마디별 화음, 멜로디, 드럼 무늬)만 기기(localStorage)에 저장한다.
 *
 * - MIDI(.mid): 템포, 멜로디 트랙, 마디별 화음, 드럼 무늬를 그대로 읽는다.
 * - 소리 파일(MP3, WAV 등): 템포와 첫 박, 마디별 화음, 조, 드럼 무늬, 멜로디(추정)를 분석한다.
 *
 * 만든 세트는 곡 진행 세트(form: true)라서 모든 악기가 곡의 같은 자리를 함께 연주한다.
 * 악기는 플레이어가 고른 세트(팔레트)의 악기를 빌려 쓰고, 7번째 악기부터 멜로디를 연주한다.
 * 박자는 4/4로 본다.
 */
(function () {
  'use strict';

  const STORE = 'hapjupang.mine';
  const MAX_BARS = 128;              // 이보다 긴 곡은 앞부분만 연주한다
  const MAX_SEC = 270;               // 소리 파일은 앞 4분 30초까지 분석한다
  const SR = 22050;                  // 분석용 표본 빠르기
  const PC = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];     // 화음 이름
  const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];   // 멜로디 표기
  const QUAL = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], dim: [0, 3, 6] };
  const P_LO = 55, P_HI = 84, NP = P_HI - P_LO + 1;   // 소리에서 멜로디를 찾는 음역(G3~C6)
  const wait = () => new Promise((r) => setTimeout(r, 0));

  /* ---------- 저장 ---------- */

  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE));
      return v && v.v === 1 && Array.isArray(v.chords) && Array.isArray(v.melody) && v.chords.length ? v : null;
    } catch (e) { return null; }
  }
  function save(song) {
    try { localStorage.setItem(STORE, JSON.stringify(song)); return true; } catch (e) { return false; }
  }

  /* ---------- 작은 도구 ---------- */

  function percentile(arr, q) {
    if (!arr.length) return 0;
    const a = Array.from(arr).sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))];
  }
  function maxOf(arr) { let m = -Infinity; for (const v of arr) if (v > m) m = v; return m; }
  function minOf(arr) { let m = Infinity; for (const v of arr) if (v < m) m = v; return m; }
  function cosine(a, b) {
    let s = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na && nb ? s / Math.sqrt(na * nb) : 0;
  }
  function cleanName(fileName) {
    const n = String(fileName || '내 음악').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return (n || '내 음악').slice(0, 30);
  }

  // 화음 이름 ↔ [베이스 음(E2~Eb3), 음높이 류(으뜸음, 3음, 5음, 7음)]
  function chordName(root, q) { return PC[root] + q; }
  function chordFromName(nm) {
    const m = /^([A-G])([#b]?)(m7|m|7|dim)?$/.exec(nm) || [nm, 'C', '', ''];
    const pc = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
    return [40 + ((pc - 4 + 12) % 12), QUAL[m[3] || ''].map((i) => (pc + i) % 12)];
  }

  // 마디 안의 음높이 류 무게로 화음을 고른다. 7음이 뚜렷하면 7화음으로.
  function pickChord(h, bass, prev) {
    const total = h.reduce((a, b) => a + b, 0);
    if (total <= 1e-9) return prev || 'C';
    const top = maxOf(h);
    let best = null, bestS = -Infinity;
    for (let r = 0; r < 12; r++) {
      for (const q of ['', 'm', 'dim']) {
        const iv = QUAL[q];
        let s = 0;
        for (let i = 0; i < 12; i++) s += iv.includes((i - r + 12) % 12) ? h[i] : -0.6 * h[i];
        s = s / total + 0.35 * (bass[r] || 0) - (q === 'dim' ? 0.15 : 0);
        if (chordName(r, q) === prev) s += 0.04;   // 애매하면 앞 마디 화음을 이어 간다
        if (s > bestS) { bestS = s; best = [r, q]; }
      }
    }
    const [r, q] = best;
    const sev = h[(r + 10) % 12] / top;
    if (q === '' && sev > 0.45) return chordName(r, '7');
    if (q === 'm' && sev > 0.45) return chordName(r, 'm7');
    return chordName(r, q);
  }

  // 크룸한슬 조성 윤곽으로 조를 찾는다
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function keyOf(h) {
    const corr = (prof, t) => {
      const x = [], y = [];
      for (let i = 0; i < 12; i++) { x.push(h[(i + t) % 12]); y.push(prof[i]); }
      const mx = x.reduce((a, b) => a + b) / 12, my = y.reduce((a, b) => a + b) / 12;
      let s = 0, sx = 0, sy = 0;
      for (let i = 0; i < 12; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; }
      return sx && sy ? s / Math.sqrt(sx * sy) : 0;
    };
    let best = -2, key = { tonic: 0, minor: false };
    for (let t = 0; t < 12; t++) {
      const a = corr(MAJ, t), b = corr(MIN, t);
      if (a > best) { best = a; key = { tonic: t, minor: false }; }
      if (b > best) { best = b; key = { tonic: t, minor: true }; }
    }
    return key;
  }
  const keyName = (k) => PC[k.tonic] + (k.minor ? ' 단조' : ' 장조');

  // 장조와 나란한조(같은 음계)는 헷갈리기 쉬워서, 곡의 처음과 끝 화음으로 정한다
  function settleKey(key, chords) {
    const ends = [chords[0], chords[chords.length - 1]];
    const rel = key.minor ? { tonic: (key.tonic + 3) % 12, minor: false } : { tonic: (key.tonic + 9) % 12, minor: true };
    const relChord = chordName(rel.tonic, rel.minor ? 'm' : ''), ownChord = chordName(key.tonic, key.minor ? 'm' : '');
    const relHits = ends.filter((c) => c && c.replace(/7$/, '') === relChord).length;
    const ownHits = ends.filter((c) => c && c.replace(/7$/, '') === ownChord).length;
    return relHits > ownHits ? rel : key;
  }

  // 한 옥타브 넘게 튀는 음은 추정 실수로 보고 가까운 옥타브로 옮긴다
  function smoothOctaves(notes) {
    for (let i = 1; i < notes.length; i++) {
      const d = notes[i].p - notes[i - 1].p;
      if (Math.abs(d) >= 10 && Math.abs(d - 12 * Math.sign(d)) < Math.abs(d)) notes[i].p -= 12 * Math.sign(d);
    }
    return notes;
  }

  // 멜로디 음(칸 단위, 겹치지 않음)을 마디별 표기로. 마디를 넘는 음은 'E5:4+8' 처럼 이어 붙인다.
  function barsFromNotes(notes, bars) {
    const out = [];
    let k = 0;
    for (let b = 0; b < bars; b++) {
      const a = b * 16, z = a + 16, toks = [];
      let pos = a;
      while (k < notes.length && notes[k].s < a) k++;
      // 앞 마디에서 이어지는 음이 있으면 그만큼 쉼표로 채운다(소리는 앞 마디의 이음으로 난다)
      const tied = k > 0 ? notes[k - 1] : null;
      if (tied && tied.s + tied.l > a) pos = Math.min(z, tied.s + tied.l);
      if (k < notes.length && notes[k].s < pos) pos = notes[k].s;
      if (pos > a) toks.push('r:' + (pos - a));
      while (k < notes.length && notes[k].s < z) {
        const n = notes[k], nx = notes[k + 1];
        if (n.s > pos) toks.push('r:' + (n.s - pos));
        const dur = Math.min(n.l, 32, nx ? nx.s - n.s : Infinity);
        const nm = NOTE[n.p % 12] + (Math.floor(n.p / 12) - 1);
        const inBar = Math.min(dur, z - n.s);
        toks.push(nm + ':' + inBar + (dur > inBar ? '+' + (dur - inBar) : ''));
        pos = n.s + inBar;
        k++;
      }
      if (pos < z) toks.push('r:' + (z - pos));
      out.push(toks.join(' '));
    }
    return out;
  }

  // 멜로디가 G4~F#5 근처에 오도록 옥타브를 옮긴다
  function centerMelody(notes) {
    if (!notes.length) return notes;
    const ps = notes.map((n) => n.p).sort((a, b) => a - b);
    const med = ps[Math.floor(ps.length / 2)];
    const shift = 12 * Math.round((72 - med) / 12);
    return notes.map((n) => Object.assign({}, n, { p: Math.max(36, Math.min(100, n.p + shift)) }));
  }

  /* ---------- MIDI ---------- */

  function parseMidi(u8) {
    let p = 0;
    const str = (n) => String.fromCharCode.apply(null, u8.subarray(p, p + n));
    const u32 = () => { const v = ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0; p += 4; return v; };
    const u16 = () => { const v = (u8[p] << 8) | u8[p + 1]; p += 2; return v; };
    const vlq = () => { let v = 0, b; do { b = u8[p++]; v = (v << 7) | (b & 127); } while (b & 128 && p < u8.length); return v; };
    if (str(4) !== 'MThd') throw new Error('notmidi');
    p += 4;
    const hl = u32();
    u16();
    const ntr = u16(), div = u16();
    p = 8 + hl;
    if (div & 0x8000) throw new Error('smpte');
    const notes = [], tempos = [], sigs = [], names = {};
    for (let tr = 0; tr < ntr && p + 8 <= u8.length; tr++) {
      while (p + 8 <= u8.length && str(4) !== 'MTrk') { p += 4; p += u32(); }
      if (p + 8 > u8.length) break;
      p += 4;
      const len = u32();
      const stop = Math.min(u8.length, p + len);
      let t = 0, run = 0;
      const on = {}, prog = new Array(16).fill(0);
      while (p < stop) {
        t += vlq();
        // 상태 바이트가 없으면 앞의 채널 상태를 이어 쓴다(메타 이벤트 뒤에도 너그럽게)
        let status;
        if (u8[p] & 0x80) { status = u8[p++]; if (status < 0xf0) run = status; } else status = run;
        if (status === 0xff) {
          const type = u8[p++], l = vlq();
          if (type === 0x51 && l >= 3) tempos.push([t, (u8[p] << 16) | (u8[p + 1] << 8) | u8[p + 2]]);
          else if (type === 0x58 && l >= 2) sigs.push([t, u8[p], 1 << u8[p + 1]]);
          else if (type === 0x03 && !names[tr]) {
            try { names[tr] = new TextDecoder().decode(u8.subarray(p, p + l)); } catch (e) { /* 이름 없음 */ }
          }
          p += l;
        } else if (status === 0xf0 || status === 0xf7) {
          p += vlq();
        } else if (status >= 0x80) {
          const type = status & 0xf0, ch = status & 15;
          const d1 = u8[p++], d2 = type === 0xc0 || type === 0xd0 ? 0 : u8[p++];
          const key = ch * 128 + d1;
          if (type === 0x90 && d2 > 0) (on[key] = on[key] || []).push([t, d2]);
          else if (type === 0x80 || type === 0x90) {
            const st = on[key];
            if (st && st.length) { const [t0, v] = st.shift(); notes.push({ t: t0, d: t - t0, p: d1, v, ch, tr, prog: prog[ch] }); }
          } else if (type === 0xc0) prog[ch] = d1;
        } else p++;   // 깨진 바이트는 건너뛴다
      }
      p = stop;
    }
    return { ppq: div || 480, notes, tempos, sigs, names };
  }

  // 같은 칸에서 시작하는 음 중 가장 높은 음만 남기고, 다음 음이 시작하면 앞 음을 끊는다
  function skyline(list) {
    const byS = new Map();
    for (const n of list) { const o = byS.get(n.s); if (!o || n.p > o.p) byS.set(n.s, n); }
    const out = [...byS.values()].sort((a, b) => a.s - b.s);
    for (let i = 0; i + 1 < out.length; i++) out[i].l = Math.max(1, Math.min(out[i].l, out[i + 1].s - out[i].s));
    return out;
  }

  // 드럼 소리(GM 타악기 번호)를 세트의 리듬 역할로
  const DRUM_ROLE = {
    r0: [42, 44, 69, 70, 82], r1: [41, 43, 45, 47, 48, 50, 56, 75, 76, 77], r2: [39, 46, 54],
    r3: [37, 38, 40], r4: [49, 51, 52, 53, 55, 57, 59], r5: [35, 36],
  };
  function digit(v) { return String(Math.max(1, Math.min(9, Math.round(v * 9)))); }

  // 마디마다 나온 무늬 중 자주 나온 것부터 변주 A~D 로 쓴다
  function commonPatterns(pats) {
    const count = new Map();
    for (const s of pats) if (/[1-9]/.test(s)) count.set(s, (count.get(s) || 0) + 1);
    const top = [...count.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 4);
    if (!top.length) return null;
    while (top.length < 4) top.push(top[top.length % Math.max(1, top.length)] || top[0]);
    return top.map((bar) => ({ bar }));
  }

  function fromMidi(u8, name) {
    const m = parseMidi(u8);
    const step = m.ppq / 4;
    const warn = [];
    const tempo = m.tempos.length ? m.tempos.slice().sort((a, b) => a[0] - b[0])[0][1] : 500000;
    let bpm = Math.round((60e6 / tempo) * 10) / 10;
    if (bpm < 50) bpm *= 2;
    if (bpm > 220) bpm /= 2;
    const sig = m.sigs.length ? m.sigs.slice().sort((a, b) => a[0] - b[0])[0] : null;
    if (sig && !((sig[1] === 4 && sig[2] === 4) || (sig[1] === 2 && sig[2] === 4) || (sig[1] === 2 && sig[2] === 2))) {
      warn.push(`${sig[1]}/${sig[2]}박자 곡을 4/4박자로 연주해서 박이 조금 어긋날 수 있어요.`);
    }
    const notes = m.notes.filter((n) => n.d > 0);
    const tonal = notes.filter((n) => n.ch !== 9);
    if (tonal.length < 8) throw new Error('nonotes');
    const barT = m.ppq * 4;
    let first = Infinity, last = 0;
    for (const n of notes) { first = Math.min(first, n.t); last = Math.max(last, n.t + n.d); }
    const t0 = Math.floor(first / barT) * barT;
    let bars = Math.max(2, Math.ceil((last - t0) / barT));
    if (bars > MAX_BARS) { bars = MAX_BARS; warn.push(`앞의 ${MAX_BARS}마디만 연주해요.`); }
    const steps = bars * 16;
    const q = (n) => ({ s: Math.round((n.t - t0) / step), l: Math.max(1, Math.round(n.d / step)), p: n.p, v: n.v });

    // 멜로디 트랙: 높고, 한 음씩 나오고, 곡 내내 나오고, 이름이 멜로디 같은 트랙
    const groups = new Map();
    for (const n of tonal) {
      const k = n.tr + ':' + n.ch;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(n);
    }
    let best = null, bestScore = -Infinity;
    for (const [k, g] of groups) {
      if (g.length < 8) continue;
      g.sort((a, b) => a.t - b.t);
      const mean = g.reduce((a, n) => a + n.p, 0) / g.length;
      if (mean < 50) continue;
      let together = 0;
      for (let i = 1; i < g.length; i++) if (g[i].t - g[i - 1].t < step / 2) together++;
      const mono = 1 - together / g.length;
      const barsWith = new Set(g.map((n) => Math.floor((n.t - t0) / barT))).size;
      const nm = (m.names[g[0].tr] || '').toLowerCase();
      const pr = g[0].prog;
      let s = mean + mono * 25 + Math.min(1, barsWith / bars) * 15;
      if (/melod|vocal|voice|lead|sing|melo|멜로디|보컬|노래|주선율|리드/.test(nm)) s += 30;
      if (/bass|베이스|drum|드럼|pad|패드|chord|코드|반주/.test(nm)) s -= 20;
      if ((pr >= 48 && pr <= 55) || (pr >= 88 && pr <= 103)) s -= 12;   // 현악 합주, 패드
      if ((pr >= 56 && pr <= 87) || (pr >= 40 && pr <= 41)) s += 5;     // 관악기, 리드, 바이올린
      if (s > bestScore) { bestScore = s; best = k; }
    }
    if (!best) throw new Error('nonotes');
    const melNotes = groups.get(best);
    let melody = skyline(melNotes.map(q).filter((n) => n.s >= 0 && n.s < steps));
    melody = centerMelody(melody);
    const trName = m.names[melNotes[0].tr];
    const melodyFrom = trName && trName.trim() ? `'${trName.trim().slice(0, 20)}' 트랙` : `${melNotes[0].tr + 1}번째 트랙`;

    // 화음: 반주(멜로디 말고 다른 트랙)가 있으면 반주로, 없으면 모든 음으로
    const accomp = tonal.filter((n) => n.tr + ':' + n.ch !== best);
    const pool = accomp.length >= 16 ? accomp : tonal;
    const H = Array.from({ length: bars }, () => new Array(12).fill(0));
    const BS = Array.from({ length: bars }, () => new Array(12).fill(0));
    const lowest = Array.from({ length: bars * 4 }, () => [999, 0]);
    const keyH = new Array(12).fill(0);
    for (const n of pool) {
      const a = (n.t - t0) / step, z = a + n.d / step, w = n.v / 127;
      keyH[n.p % 12] += (z - a) * w;
      for (let b = Math.max(0, Math.floor(a / 16)); b < Math.min(bars, Math.ceil(z / 16)); b++) {
        const ov = Math.min(z, b * 16 + 16) - Math.max(a, b * 16);
        if (ov > 0) H[b][n.p % 12] += ov * w;
      }
      for (let bt = Math.max(0, Math.floor(a / 4)); bt < Math.min(bars * 4, Math.ceil(z / 4)); bt++) {
        if (n.p < lowest[bt][0]) lowest[bt] = [n.p, 0];
      }
    }
    lowest.forEach(([p], bt) => { if (p < 999) BS[Math.floor(bt / 4)][p % 12] += 0.25; });
    const chords = [];
    for (let b = 0; b < bars; b++) chords.push(pickChord(H[b], BS[b], chords[b - 1]));
    const key = settleKey(keyOf(keyH), chords);

    // 드럼 무늬
    const rhythm = {};
    const drums = notes.filter((n) => n.ch === 9).map((n) => Object.assign(q(n), { note: n.p }));
    for (const role in DRUM_ROLE) {
      const pats = Array.from({ length: bars }, () => new Array(16).fill('.'));
      for (const n of drums) {
        if (!DRUM_ROLE[role].includes(n.note) || n.s < 0 || n.s >= steps) continue;
        let v = n.v / 127;
        if (role === 'r4') v = n.note === 49 || n.note === 57 || n.note === 55 || n.note === 52 ? 1 : 0.55;   // 크래시 = 9, 라이드 = 5
        const cell = pats[Math.floor(n.s / 16)];
        const d = digit(v);
        if (cell[n.s % 16] === '.' || cell[n.s % 16] < d) cell[n.s % 16] = d;
      }
      const vars = commonPatterns(pats.map((c) => c.join('')));
      if (vars) rhythm[role] = vars;
    }

    return {
      v: 1, name, src: 'midi', bpm, bars, key: keyName(key), tonic: key.tonic, chords,
      melody: barsFromNotes(melody, bars), melodyFrom, rhythm, warn: warn.join(' '),
    };
  }

  /* ---------- 소리 파일 ---------- */

  // 실수 입력 FFT(기수 2). 창을 씌운 n 개 표본의 크기 스펙트럼을 mag 에 넣는다.
  function makeFFT(n) {
    const lev = Math.round(Math.log2(n));
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < lev; b++) r |= ((i >> b) & 1) << (lev - 1 - b); rev[i] = r; }
    const cs = new Float32Array(n / 2), sn = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cs[i] = Math.cos((2 * Math.PI * i) / n); sn[i] = -Math.sin((2 * Math.PI * i) / n); }
    const win = new Float32Array(n);
    for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    const re = new Float32Array(n), im = new Float32Array(n);
    return function (x, off, mag) {
      for (let i = 0; i < n; i++) { const j = rev[i], k = off + j; re[i] = k < x.length ? x[k] * win[j] : 0; im[i] = 0; }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, st = n / size;
        for (let s = 0; s < n; s += size) {
          for (let j = 0, k = 0; j < half; j++, k += st) {
            const a = s + j, b = a + half;
            const tr = re[b] * cs[k] - im[b] * sn[k], ti = re[b] * sn[k] + im[b] * cs[k];
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
      for (let i = 0; i < n / 2; i++) mag[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
    };
  }

  function decodeAudio(buf) {
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AC) return Promise.reject(new Error('decode'));
    const ctx = new AC(1, 44100, 44100);
    return new Promise((res, rej) => {
      const pr = ctx.decodeAudioData(buf.slice(0), res, () => rej(new Error('decode')));
      if (pr && pr.catch) pr.catch(() => rej(new Error('decode')));
    });
  }

  async function toMono(audio) {
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const dur = Math.min(audio.duration, MAX_SEC);
    const off = new AC(1, Math.max(1, Math.ceil(dur * SR)), SR);
    const src = off.createBufferSource();
    src.buffer = audio;
    src.connect(off.destination);
    src.start(0);
    const out = await off.startRendering();
    return out.getChannelData(0);
  }

  // 박 찾기용: 1024 창, 512 간격. 전체와 저음(킥), 중음(스네어), 고음(하이햇) 대역의 소리 시작 세기.
  async function onsetFeatures(x, progress) {
    const N = 1024, HOP = 512;
    const n = Math.max(1, Math.floor((x.length - N) / HOP) + 1);
    const fft = makeFFT(N), mag = new Float32Array(N / 2), prev = new Float32Array(N / 2);
    const flux = new Float32Array(n), low = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n);
    const bin = (f) => Math.round((f * N) / SR);
    const L0 = bin(30), L1 = bin(130), M0 = bin(1200), M1 = bin(4000), H0 = bin(6000), H1 = bin(10500), T1 = bin(8000);
    for (let i = 0; i < n; i++) {
      fft(x, i * HOP, mag);
      let fl = 0, lo = 0, mi = 0, hi = 0;
      for (let k = 1; k < N / 2; k++) {
        const v = Math.log1p(100 * mag[k]);
        const d = v - prev[k];
        prev[k] = v;
        if (d <= 0 || i === 0) continue;
        if (k <= T1) fl += d;
        if (k >= L0 && k <= L1) lo += d;
        else if (k >= M0 && k <= M1) mi += d;
        else if (k >= H0 && k <= H1) hi += d;
      }
      flux[i] = fl; low[i] = lo; mid[i] = mi; high[i] = hi;
      if (i % 500 === 0) { progress('박자 듣는 중', 0.05 + (i / n) * 0.3); await wait(); }
    }
    return { fps: SR / HOP, off: N / 2 / SR, n, flux, low, mid, high };
  }

  // 화음과 멜로디용: 4096 창, 1024 간격. 음높이 류(크로마), 저음 크로마, 멜로디 후보 음의 세기.
  async function pitchFeatures(x, progress) {
    const N = 4096, HOP = 1024;
    const n = Math.max(1, Math.floor((x.length - N) / HOP) + 1);
    const fft = makeFFT(N), mag = new Float32Array(N / 2);
    const chroma = new Float32Array(n * 12), bass = new Float32Array(n * 12), sal = new Float32Array(n * NP), energy = new Float32Array(n);
    const pcOf = new Int8Array(N / 2).fill(-1), wOf = new Float32Array(N / 2);
    const bassTop = Math.round((250 * N) / SR);
    for (let k = 1; k < N / 2; k++) {
      const f = (k * SR) / N;
      if (f < 55 || f > 1000) continue;   // 위쪽은 멜로디의 배음이라 화음 판단에서 뺀다
      const mf = 69 + 12 * Math.log2(f / 440), nr = Math.round(mf), dev = Math.abs(mf - nr);
      if (dev > 0.4) continue;
      pcOf[k] = ((nr % 12) + 12) % 12;
      wOf[k] = 1 - dev;
    }
    const harm = [];
    for (let p = 0; p < NP; p++) {
      const f0 = 440 * Math.pow(2, (P_LO + p - 69) / 12), hs = [];
      for (let h = 1; h <= 6; h++) hs.push((f0 * h * N) / SR);
      harm.push(hs);
    }
    const e0 = Math.round((100 * N) / SR), e1 = Math.round((2000 * N) / SR);
    for (let i = 0; i < n; i++) {
      fft(x, i * HOP, mag);
      for (let k = 1; k < N / 2; k++) {
        const pc = pcOf[k];
        if (pc < 0) continue;
        const v = Math.log1p(mag[k]) * wOf[k];
        chroma[i * 12 + pc] += v;
        if (k <= bassTop) bass[i * 12 + pc] += v;
      }
      let e = 0;
      for (let k = e0; k <= e1; k++) e += mag[k];
      energy[i] = e;
      for (let p = 0; p < NP; p++) {
        let s = 0, w = 1;
        for (const b of harm[p]) {
          const k = Math.floor(b);
          if (k + 1 >= N / 2) break;
          s += w * Math.max(mag[k], mag[k + 1]);
          w *= 0.8;
        }
        sal[i * NP + p] = s;
      }
      if (i % 120 === 0) { progress('화음 듣는 중', 0.35 + (i / n) * 0.45); await wait(); }
    }
    return { fps: SR / HOP, off: N / 2 / SR, n, chroma, bass, sal, energy };
  }

  // 템포와 첫 박 위치: 소리 시작 세기의 자기상관으로 대략 찾고, 박 격자를 맞춰 보며 다듬는다
  function findBeats(A) {
    const { flux, fps, n } = A;
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + flux[i];
    const w = Math.round(fps * 0.5), e = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - w), b = Math.min(n - 1, i + w);
      e[i] = Math.max(0, flux[i] - (pre[b + 1] - pre[a]) / (b - a + 1));
    }
    const lo = Math.floor((fps * 60) / 200), hi = Math.ceil((fps * 60) / 60);
    const r = new Float32Array(hi + 2);
    for (let L = lo - 1; L <= hi + 1; L++) {
      let s = 0;
      for (let i = 0; i + L < n; i++) s += e[i] * e[i + L];
      r[L] = s / Math.max(1, n - L);
    }
    let best = -1, bestL = lo;
    for (let L = lo; L <= hi; L++) {
      const bpm = (60 * fps) / L;
      const v = r[L] * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.7, 2));
      if (v > best) { best = v; bestL = L; }
    }
    const y0 = r[bestL - 1], y1 = r[bestL], y2 = r[bestL + 1], den = y0 - 2 * y1 + y2;
    const dl = den ? Math.max(-0.5, Math.min(0.5, (y0 - y2) / (2 * den))) : 0;
    const rough = (60 * fps) / (bestL + dl);
    const at = (t) => { const i = Math.floor(t), f = t - i; return i + 1 < n ? e[i] * (1 - f) + e[i + 1] * f : 0; };
    const comb = (P, ph) => { let s = 0, c = 0; for (let t = ph; t < n - 1; t += P) { s += at(t); c++; } return c ? s / c : 0; };
    let bestS = -1, bpm = rough, phase = 0;
    for (let b = rough * 0.97; b <= rough * 1.03; b += 0.05) {
      const P = (60 * fps) / b;
      for (let ph = 0; ph < P; ph += 0.5) {
        const s = comb(P, ph);
        if (s > bestS) { bestS = s; bpm = b; phase = ph; }
      }
    }
    // 너무 느리거나 빠르면 두 배, 절반으로
    let P = (60 * fps) / bpm;
    if (bpm < 72) { bpm *= 2; P /= 2; }
    if (bpm > 168) {
      bpm /= 2;
      const a = comb(P * 2, phase), b = comb(P * 2, phase + P);
      if (b > a) phase += P;
      P *= 2;
    }
    return { bpm, period: P, phase };
  }

  function frameRange(F, a, b) {
    const i0 = Math.max(0, Math.ceil((a - F.off) * F.fps)), i1 = Math.min(F.n - 1, Math.ceil((b - F.off) * F.fps) - 1);
    return [i0, i1];
  }
  function avgVec(F, key, size, a, b) {
    const out = new Float32Array(size);
    let [i0, i1] = frameRange(F, a, b);
    if (i1 < i0) { i0 = i1 = Math.max(0, Math.min(F.n - 1, Math.round(((a + b) / 2 - F.off) * F.fps))); }
    for (let i = i0; i <= i1; i++) for (let j = 0; j < size; j++) out[j] += F[key][i * size + j];
    return out;
  }
  function peakNear(arr, F, t) {
    const i = Math.round((t - F.off) * F.fps);
    let m = 0;
    for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < F.n) m = Math.max(m, arr[k]);
    return m;
  }

  // 마디 첫 박: 킥이 세고 화음이 바뀌는 박을 고른다
  function findGrid(A, B, beat, dur) {
    const beatSec = 60 / beat.bpm;
    const first = A.off + beat.phase / A.fps;
    const nb = Math.floor((dur - first) / beatSec);
    if (nb < 8) throw new Error('short');
    const lows = [], novs = [];
    let prev = null;
    for (let k = 0; k < nb; k++) {
      const t = first + k * beatSec;
      lows.push(peakNear(A.low, A, t));
      const ch = avgVec(B, 'chroma', 12, t, t + beatSec);
      novs.push(prev ? 1 - cosine(ch, prev) : 0);
      prev = ch;
    }
    const ml = lows.reduce((a, b) => a + b, 0) / nb || 1, mn = novs.reduce((a, b) => a + b, 0) / nb || 1;
    let best = -1, d0 = 0;
    for (let d = 0; d < 4; d++) {
      let s = 0, c = 0;
      for (let k = d; k < nb; k += 4) { s += lows[k] / ml + novs[k] / mn; c++; }
      s /= Math.max(1, c);
      if (s > best) { best = s; d0 = d; }
    }
    const t0 = first + d0 * beatSec;
    const bars = Math.min(MAX_BARS, Math.floor((dur - t0) / (4 * beatSec)));
    if (bars < 2) throw new Error('short');
    return { t0, beatSec, bars, cut: Math.floor((dur - t0) / (4 * beatSec)) > MAX_BARS };
  }

  // 마디별 화음: 24개 장·단3화음 점수에 화음이 자주 바뀌지 않게 비터비로 고른다
  function audioChords(B, g, path) {
    // 멜로디가 부르는 음높이 류는 화음 판단에서 절반으로 줄인다
    const hc = Float32Array.from(B.chroma);
    for (let i = 0; i < B.n; i++) if (path[i] < NP) hc[i * 12 + ((P_LO + path[i]) % 12)] *= 0.5;
    const F = Object.assign({}, B, { chroma: hc });
    const states = [];
    for (let r = 0; r < 12; r++) for (const q of ['', 'm']) states.push([r, q]);
    const feats = [], scores = [];
    const keyH = new Array(12).fill(0);
    for (let m = 0; m < g.bars; m++) {
      const a = g.t0 + m * 4 * g.beatSec, b = a + 4 * g.beatSec;
      const ch = avgVec(F, 'chroma', 12, a, b), bs = avgVec(B, 'bass', 12, a, b);
      const bm = maxOf(bs) || 1;
      feats.push(ch);
      scores.push(states.map(([r, q]) => {
        const t = new Float32Array(12);
        for (const i of QUAL[q]) t[(r + i) % 12] = 1;
        return cosine(ch, t) + 0.5 * (bs[r] / bm);
      }));
    }
    const S = states.length, CH = 0.06;
    let cost = scores[0].map((s) => -s);
    const back = [];
    for (let m = 1; m < g.bars; m++) {
      const bk = new Uint8Array(S), nx = new Array(S);
      for (let j = 0; j < S; j++) {
        let bc = Infinity, bp = 0;
        for (let i = 0; i < S; i++) { const c = cost[i] + (i === j ? 0 : CH); if (c < bc) { bc = c; bp = i; } }
        nx[j] = bc - scores[m][j]; bk[j] = bp;
      }
      back.push(bk); cost = nx;
    }
    let j = 0;
    for (let i = 1; i < S; i++) if (cost[i] < cost[j]) j = i;
    const seq = [j];
    for (let m = g.bars - 1; m >= 1; m--) { j = back[m - 1][j]; seq.unshift(j); }
    const chords = seq.map((si, m) => {
      const [r, q] = states[si], ch = feats[m], top = maxOf(ch) || 1;
      const sev = ch[(r + 10) % 12] / top;
      // 조 찾기용: 화음의 음과 으뜸음
      for (const i of QUAL[q]) keyH[(r + i) % 12] += i === 0 ? 1.5 : 1;
      return chordName(r, sev > 0.8 ? (q ? 'm7' : '7') : q);
    });
    return { chords, keyH };
  }

  // 멜로디 경로: 배음을 더한 세기로 프레임마다 가장 두드러진 음을 고르고, 비터비로 이어지게 다듬는다
  function melodyPath(B) {
    const n = B.n, S = NP + 1;
    const top = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; for (let p = 0; p < NP; p++) m = Math.max(m, B.sal[i * NP + p]); top[i] = m; }
    const ref = percentile(top, 0.9) || 1;
    let cost = new Float32Array(S), nx = new Float32Array(S);
    const back = new Uint8Array(n * S);
    for (let i = 0; i < n; i++) {
      const gate = Math.min(1.5, top[i] / ref);
      for (let qq = 0; qq < S; qq++) {
        const em = qq === NP ? Math.min(1, gate) * 0.9 : 1 - B.sal[i * NP + qq] / (top[i] + 1e-9) + (gate < 0.3 ? 0.6 : 0);
        let bc = 0, bp = qq;
        if (i > 0) {
          bc = Infinity;
          for (let p = 0; p < S; p++) {
            let tc;
            if (p === NP || qq === NP) tc = p === qq ? 0 : 0.15;
            else { const d = Math.abs(p - qq); tc = 0.03 * d + (d > 7 ? 0.25 : 0); }
            const c = cost[p] + tc;
            if (c < bc) { bc = c; bp = p; }
          }
        }
        nx[qq] = bc + em;
        back[i * S + qq] = bp;
      }
      const t = cost; cost = nx; nx = t;
    }
    const path = new Uint8Array(n);
    let j = 0;
    for (let qq = 1; qq < S; qq++) if (cost[qq] < cost[j]) j = qq;
    for (let i = n - 1; i >= 0; i--) { path[i] = j; j = back[i * S + j]; }
    return path;
  }

  // 멜로디 음: 16분음표 칸마다 음 하나, 조성 음계에 맞춘다
  function audioMelody(A, B, g, key, path) {
    const n = B.n;
    const stepSec = g.beatSec / 4, steps = g.bars * 16;
    const cell = new Int16Array(steps).fill(-1);
    for (let s = 0; s < steps; s++) {
      const a = g.t0 + s * stepSec;
      let [i0, i1] = frameRange(B, a, a + stepSec);
      if (i1 < i0) i0 = i1 = Math.max(0, Math.min(n - 1, Math.round((a + stepSec / 2 - B.off) * B.fps)));
      const cnt = new Map();
      let voiced = 0, total = 0;
      for (let i = i0; i <= i1; i++) { total++; if (path[i] < NP) { voiced++; cnt.set(path[i], (cnt.get(path[i]) || 0) + 1); } }
      if (total && voiced * 2 >= total) cell[s] = [...cnt.entries()].sort((x, y) => y[1] - x[1])[0][0] + P_LO;
    }
    // 소리가 새로 시작하는 칸에서는 같은 음이라도 다시 친다
    const onset = new Float32Array(steps);
    for (let s = 0; s < steps; s++) onset[s] = peakNear(A.flux, A, g.t0 + s * stepSec);
    const oRef = percentile(onset, 0.75) || 1;
    // 조성 음계에 맞춘다
    const scale = key.minor ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11];
    const snap = (p) => {
      for (let d = 0; d < 3; d++) {
        if (scale.includes((p - d - key.tonic + 120) % 12)) return p - d;
        if (scale.includes((p + d - key.tonic + 120) % 12)) return p + d;
      }
      return p;
    };
    const notes = [];
    for (let s = 0; s < steps; s++) {
      if (cell[s] < 0) continue;
      const prevN = notes[notes.length - 1];
      if (prevN && prevN.s + prevN.l === s && prevN.raw === cell[s] && onset[s] < oRef * 1.3) prevN.l++;
      else notes.push({ s, l: 1, p: cell[s], raw: cell[s] });
    }
    // 앞뒤가 비어 있는 한 칸짜리 음은 잡음으로 보고 뺀다
    const kept = notes.filter((nn, i) => {
      if (nn.l > 1) return true;
      const a = notes[i - 1], b = notes[i + 1];
      return (a && a.s + a.l === nn.s) || (b && b.s === nn.s + 1);
    });
    const voicedSteps = kept.reduce((a, nn) => a + nn.l, 0);
    return { notes: centerMelody(smoothOctaves(kept.map((nn) => ({ s: nn.s, l: nn.l, p: snap(nn.p) })))), cover: voicedSteps / steps };
  }

  // 드럼 무늬: 저음(킥), 중음(스네어), 고음(하이햇) 세기를 마디 안 16칸별로 평균 낸다
  function audioRhythm(A, g) {
    const stepSec = g.beatSec / 4;
    const out = {};
    const nMid = percentile(A.mid, 0.95) || 1, nHigh = percentile(A.high, 0.95) || 1;
    const snare = A.mid.map((v, i) => Math.max(0, v / nMid - 0.7 * (A.high[i] / nHigh)));
    const MAX_HITS = { r5: 6, r3: 4, r0: 16 };
    for (const [role, arr] of [['r5', A.low], ['r3', snare], ['r0', A.high]]) {
      const norm = percentile(arr, 0.95) || 1;
      const at = (m, j) => Math.min(1.5, peakNear(arr, A, g.t0 + (m * 16 + j) * stepSec) / norm);
      const prof = (keep) => {
        const p = new Float32Array(16);
        let c = 0;
        for (let m = 0; m < g.bars; m++) { if (!keep(m)) continue; c++; for (let j = 0; j < 16; j++) p[j] += at(m, j); }
        for (let j = 0; j < 16; j++) p[j] /= Math.max(1, c);
        return p;
      };
      const all = prof(() => true);
      const mx = maxOf(all), mean = all.reduce((a, b) => a + b, 0) / 16;
      if (mx < 0.3 || mx < mean * 1.45) continue;   // 뚜렷한 무늬가 없으면 세트의 리듬을 쓴다
      const str = (p) => Array.from(p, (v) => { const r = v / mx; return r >= 0.8 ? '9' : r >= 0.62 ? '7' : r >= 0.48 ? '5' : r >= 0.38 ? '3' : '.'; }).join('');
      const vars = [all, prof((m) => m % 2 === 0), prof((m) => m % 2 === 1), prof((m) => m % 4 === 3)].map((p) => str(p));
      const hits = (vars[0].match(/[5-9]/g) || []).length;
      if (!hits || hits > MAX_HITS[role]) continue;
      out[role] = vars.map((bar) => ({ bar: /[1-9]/.test(bar) ? bar : vars[0] }));
    }
    return out;
  }

  async function fromAudio(buf, name, progress) {
    progress('소리 읽는 중', 0);
    await wait();
    const audio = await decodeAudio(buf);
    if (audio.duration < 6) throw new Error('short');
    const x = await toMono(audio);
    const dur = x.length / SR;
    const warn = [];
    const A = await onsetFeatures(x, progress);
    const B = await pitchFeatures(x, progress);
    progress('박자 맞추는 중', 0.82);
    await wait();
    const beat = findBeats(A);
    const g = findGrid(A, B, beat, dur);
    if (audio.duration > MAX_SEC || g.cut) warn.push('곡이 길어서 앞부분만 연주해요.');
    progress('멜로디 찾는 중', 0.88);
    await wait();
    const path = melodyPath(B);
    progress('화음 고르는 중', 0.94);
    await wait();
    const { chords, keyH } = audioChords(B, g, path);
    for (let i = 0; i < B.n; i++) if (path[i] < NP) keyH[(P_LO + path[i]) % 12] += 0.5 / B.fps;   // 멜로디 1초 = 0.5
    const key = settleKey(keyOf(keyH), chords);
    const mel = audioMelody(A, B, g, key, path);
    if (mel.cover < 0.08) warn.push('멜로디를 거의 찾지 못했어요. 화음과 리듬 위주로 연주해요.');
    const rhythm = audioRhythm(A, g);
    return {
      v: 1, name, src: 'audio', bpm: Math.round(beat.bpm * 10) / 10, bars: g.bars, key: keyName(key), tonic: key.tonic,
      chords, melody: barsFromNotes(mel.notes, g.bars), melodyFrom: '소리에서 추정', rhythm, warn: warn.join(' '),
    };
  }

  /* ---------- 세트 만들기 ---------- */

  const PLUCKY = ['pluck', 'pipa', 'santoor', 'nya', 'harp', 'guzheng', 'arp', 'musicBox'];

  // 분석한 곡과 고른 세트(팔레트)로 '내 음악' 세트를 만든다
  function buildSet(song, paletteId) {
    const base = SETS.filter((s) => !s.custom);
    const pal = base.find((s) => s.id === paletteId) || base[0];
    const instruments = pal.instruments.map((it, i) => {
      const o = Object.assign({}, it);
      const p = it.part;
      if (i === 6) o.part = { main: true, shift: p.main ? p.shift || 0 : 0 };              // 7번째 악기부터 멜로디
      else if (p.phrases || (p.main && i !== 10)) o.part = PLUCKY.includes(it.voice) ? { gen: 'arp', center: 67 } : { gen: 'line', center: 67 };
      else if (p.gen === 'drone') { const t = song.tonic || 0; o.part = { gen: 'drone', tonic: 48 + t - (t > 7 ? 12 : 0) }; }   // 탄푸라는 곡의 으뜸음으로
      else o.part = Object.assign({}, p);
      o.secs = ((o.part.main ? 32 : 16) * 60) / song.bpm;
      return o;
    });
    const short = song.name.length > 9 ? song.name.slice(0, 8) + '…' : song.name;
    return {
      id: 'mine', custom: true, open: true, badge: '내 음악', theme: pal.id, snow: pal.snow, palette: pal.id,
      name: song.name, short,
      blurb: `${song.src === 'midi' ? 'MIDI' : '소리 파일'} · ${Math.round(song.bpm)} BPM · ${song.bars}마디`,
      bpm: song.bpm, form: true, mainTop: 88,
      chords: song.chords.map(chordFromName),
      light: pal.light, dj: pal.dj, bassStyle: pal.bassStyle,
      rhythm: Object.assign({}, pal.rhythm, song.rhythm || {}),
      instruments, vocals: pal.vocals,
      phrases: { main: [song.melody] },
      song,
    };
  }

  // 아직 곡이 없을 때 고를 수 있는 자리
  function placeholder() {
    const pal = SETS[0];
    return {
      id: 'mine', custom: true, empty: true, open: true, badge: '내 음악', theme: pal.id,
      name: '내 음악으로 연주', blurb: '음악 파일을 넣으면 그 곡으로 연주해요',
      bpm: 120, chords: [[48, [0, 4, 7]]], light: pal.light, dj: pal.dj, rhythm: pal.rhythm,
      instruments: pal.instruments, vocals: pal.vocals, phrases: { main: [['r:16']] },
    };
  }

  // SETS 의 '내 음악' 자리를 바꿔 끼운다
  function install(song) {
    let set;
    try { set = song ? buildSet(song, song.palette) : placeholder(); } catch (e) { set = placeholder(); }
    const i = SETS.findIndex((s) => s.id === 'mine');
    if (i >= 0) SETS[i] = set; else SETS.push(set);
    return set;
  }

  async function analyzeFile(file, progress) {
    const report = progress || (() => {});
    if (file.size > 60 * 1024 * 1024) throw new Error('big');
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf);
    const name = cleanName(file.name);
    const isMidi = u8.length > 14 && u8[0] === 0x4d && u8[1] === 0x54 && u8[2] === 0x68 && u8[3] === 0x64;
    const song = isMidi ? fromMidi(u8, name) : await fromAudio(buf, name, report);
    if (!song.melody.some((b) => /[A-G]/.test(b)) && song.src === 'midi') throw new Error('nonotes');
    return song;
  }

  const ERRORS = {
    decode: '이 파일은 읽을 수 없어요. MIDI(.mid), MP3, WAV 파일을 넣어 주세요.',
    short: '곡이 너무 짧아요. 몇 마디 이상 되는 곡을 넣어 주세요.',
    nonotes: 'MIDI 파일에서 연주할 음을 찾지 못했어요.',
    smpte: '이 MIDI 파일의 시간 형식은 아직 읽을 수 없어요.',
    notmidi: 'MIDI 파일이 손상된 것 같아요.',
    big: '파일이 너무 커요. 60MB 아래 파일을 넣어 주세요.',
  };
  const errorText = (e) => ERRORS[e && e.message] || '이 파일은 분석하지 못했어요. 다른 파일을 넣어 주세요.';

  install(load());

  window.MyMusic = { analyzeFile, install, load, save, errorText, chordFromName };
})();
