// 모든 레벨이 규칙에 맞고 풀리는지 확인한다.  npm run verify
//   풀이(sol)가 적힌 레벨은 그 풀이를 그대로 둬 보고, 없는 레벨은 탐색으로 푼다.
import { LEVELS } from '../src/levels.js';
import { validateLevel } from '../src/logic.js';
import { solve, replay, casualWinRate } from '../src/solver.js';
import { parseSolution } from './gen-levels.mjs';

let failed = 0;
LEVELS.forEach((def, i) => {
  const n = String(i + 1).padStart(2);
  const problems = validateLevel(def);
  if (problems.length) { failed++; console.log(`레벨 ${n} ✗ ${problems.join('; ')}`); return; }
  let moves;
  if (def.sol) {
    const path = parseSolution(def.sol);
    if (!replay(def, path).ok) { failed++; console.log(`레벨 ${n} ✗ 적힌 풀이로 풀리지 않음`); return; }
    moves = path.length;
  } else {
    const s = solve(def, { maxNodes: 500000 });
    if (!s.solved || !replay(def, s.path).ok) { failed++; console.log(`레벨 ${n} ✗ ${s.limit ? '탐색 한도 초과' : '풀 수 없음'}`); return; }
    moves = s.path.length;
  }
  const spaces = def.spaces ? def.spaces.length : new Set(def.map.join('').replace(/\./g, '')).size;
  const diag = def.spaces ? def.spaces.filter((s) => s[3] % 90).length : 0;
  const buses = def.parked.length + def.convoy.length;
  const casual = casualWinRate(def, 300, 5);
  console.log(`레벨 ${n} ✓ ${def.name.padEnd(8, '　')} 칸 ${String(spaces).padStart(2)}(대각선 ${String(diag).padStart(2)}) · 버스 ${String(buses).padStart(2)}대 · 수 ${String(moves).padStart(2)} · 슬롯 ${def.slots} · 대충 둔 승률 ${casual.toFixed(2)}`);
});
if (failed) { console.log(`\n${failed}개 레벨에 문제가 있습니다.`); process.exit(1); }
console.log('\n모든 레벨이 풀립니다.');
