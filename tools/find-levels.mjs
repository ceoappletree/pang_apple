// 조건에 맞는 레벨 후보 찾기 (Node 전용)
//   node tools/find-levels.mjs <layout> <nInit> <nConvoy> <nColors> <slots> <startArrivals> <casualMin> <casualMax> [seeds=200] [keep=4]
import { generate, analyze, formatDef, LAYOUTS } from './gen-levels.mjs';
import { casualWinRate, describePath } from '../src/solver.js';

const [layout, nInit, nConvoy, nColors, slots, start, cmin, cmax, seeds = '200', keep = '4'] = process.argv.slice(2);
const found = [];
for (let seed = 1; seed <= +seeds; seed++) {
  const def = generate({ map: LAYOUTS[layout], slots: +slots, nInit: +nInit, nConvoy: +nConvoy, nColors: +nColors, startArrivals: +start, slack: +(process.env.SLACK ?? 0), holdBias: +(process.env.HOLD ?? 0.4) }, seed);
  if (!def) continue;
  const quick = casualWinRate(def, 120, 3);
  if (quick < +cmin || quick > +cmax) continue;
  const a = analyze(def, { trapNodes: 15000, survivalRuns: 30 });
  if (!a.ok) continue;
  found.push({ seed, def, a });
  if (found.length >= +keep * 3) break;
}
// "아무 데나 세우면 못 푸는" 정도가 큰 것부터
found.sort((x, y) => x.a.survive - y.a.survive);
for (const f of found.slice(0, +keep)) {
  const t = f.a.traps;
  console.log(`// ${layout} seed ${f.seed}: 수 ${f.a.moves} · 캐주얼 승률 ${f.a.win.toFixed(2)} · 아무데나 주차 생존 ${f.a.survive.toFixed(2)} · 주차결정 ${t.parkDecisions}(선택지 ${t.parkChoices})`);
  console.log(formatDef(f.def));
  console.log('  // 풀이: ' + describePath(f.def, f.a.path).join(' · '));
}
