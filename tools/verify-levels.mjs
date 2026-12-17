// 모든 레벨이 규칙에 맞고 풀리는지 확인한다.  npm run verify
import { LEVELS } from '../src/levels.js';
import { validateLevel } from '../src/logic.js';
import { solve, replay, casualWinRate } from '../src/solver.js';
import { randomParkSurvival } from './gen-levels.mjs';

let failed = 0;
LEVELS.forEach((def, i) => {
  const n = String(i + 1).padStart(2);
  const problems = validateLevel(def);
  if (problems.length) { failed++; console.log(`레벨 ${n} ✗ ${problems.join('; ')}`); return; }
  const s = solve(def, { maxNodes: 500000 });
  if (!s.solved || !replay(def, s.path).ok) { failed++; console.log(`레벨 ${n} ✗ ${s.limit ? '탐색 한도 초과' : '풀 수 없음'}`); return; }
  const casual = casualWinRate(def, 300, 5);
  const survive = process.argv.includes('--quick') ? NaN : randomParkSurvival(def, 30);
  console.log(`레벨 ${n} ✓ ${def.name.padEnd(8, '　')} 수 ${String(s.path.length).padStart(2)} · 슬롯 ${def.slots} · 대충 둔 승률 ${casual.toFixed(2)} · 아무 데나 세워도 풀릴 확률 ${Number.isNaN(survive) ? '-' : survive.toFixed(2)}`);
});
if (failed) { console.log(`\n${failed}개 레벨에 문제가 있습니다.`); process.exit(1); }
console.log('\n모든 레벨이 풀립니다.');
