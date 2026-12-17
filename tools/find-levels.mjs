// 조건에 맞는 레벨 후보 찾기 (Node 전용)
//
//   격자 지도:   node tools/find-levels.mjs map=m1 init=4 convoy=6 colors=5 slots=3 casual=0.45,0.75
//   자유 배치:   node tools/find-levels.mjs n=30 diag=0.25 lot=1 init=21 convoy=8 colors=7 slots=4 slack=1 start=2 casual=0.3,0.55
//
//   n, diag, lot   주차 칸 수 / 대각선 비율 / 배치 시드          map   LAYOUTS의 이름
//   init, convoy   처음 서 있는 버스 / 들어올 버스                colors, slots, extra, slack, start
//   casual=a,b     "대충 둔 승률"이 이 범위인 것만                seeds, keep
import { generate, packLot, parseSolution, formatDef, randomParkSurvival, LAYOUTS } from './gen-levels.mjs';
import { Game } from '../src/logic.js';
import { casualWinRate } from '../src/solver.js';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const num = (k, d) => (arg[k] === undefined ? d : Number(arg[k]));
const [cmin, cmax] = (arg.casual ?? '0,1').split(',').map(Number);

let layout;
if (arg.map) layout = { map: LAYOUTS[arg.map] };
else {
  const n = num('n', 20);
  const rx = num('rx', 1.9 + 0.55 * Math.sqrt(n));
  const spaces = packLot({ n, diag: num('diag', 0.25), long: num('long', 0.4), rx, ry: num('ry', rx * 1.18) }, num('lot', 1));
  if (!spaces) { console.error('배치를 만들지 못했습니다'); process.exit(1); }
  layout = { spaces };
}

/** 풀이를 따라가며 주차할 때마다 고를 수 있었던 칸 수를 센다 → [결정 수(2칸 이상), 선택지 합] */
function parkChoices(def) {
  const g = new Game(def);
  g.extraSlots = 0; g.start(); g.settle();
  let decisions = 0, options = 0;
  for (const m of parseSolution(def.sol)) {
    if (m.t === 'space') { const k = g.legalMoves().filter((x) => x.t === 'space').length; if (k > 1) { decisions++; options += k; } }
    g.apply(m);
  }
  return [decisions, options];
}

const found = [];
const mid = (cmin + cmax) / 2;
for (let seed = 1; seed <= num('seeds', 300) && found.length < num('keep', 3) * 4; seed++) {
  const def = generate({ layout, slots: num('slots', 3), extra: num('extra', 1), nInit: num('init', 6), nConvoy: num('convoy', 4), nColors: num('colors', 6), startArrivals: num('start', 0), slack: num('slack', 0), holdBias: num('hold', 0.4) }, seed);
  if (!def) continue;
  const casual = casualWinRate(def, 150, 3);
  if (casual < cmin || casual > cmax) continue;
  found.push({ seed, def, casual, choices: parkChoices(def) });
}
// 주차 선택지가 풍부하고, 승률이 범위 가운데에 가까운 것부터
found.sort((a, b) => (b.choices[1] - a.choices[1]) || (Math.abs(a.casual - mid) - Math.abs(b.casual - mid)));
for (const f of found.slice(0, num('keep', 3))) {
  const nBus = f.def.parked.length + f.def.convoy.length;
  const surv = nBus <= 16 ? randomParkSurvival(f.def, 24).toFixed(2) : '-';
  console.log(`// seed ${f.seed}: 버스 ${nBus}대 · 수 ${f.def.sol.split(' ').length} · 대충 둔 승률 ${f.casual.toFixed(2)} · 주차 결정 ${f.choices[0]}번(선택지 ${f.choices[1]}) · 아무 데나 세워도 풀릴 확률 ${surv}`);
  console.log(formatDef(f.def));
}
if (!found.length) console.error('조건에 맞는 레벨을 찾지 못했습니다');
