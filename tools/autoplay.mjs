// 실제 브라우저에서 레벨을 끝까지 자동으로 플레이해 본다 (화면 탭으로 조작).
// 규칙 검증(npm run verify)이 "풀이가 존재하는가"를 본다면, 이쪽은 "화면에서 실제로 그렇게 플레이되는가"를 본다.
//
// 준비 (한 번만):   npm i -D playwright && npx playwright install chromium
// 실행:             node tools/autoplay.mjs            모든 레벨
//                   node tools/autoplay.mjs 4,5,13     고른 레벨만 (1부터)
//                   SHOTS=out node tools/autoplay.mjs  레벨이 끝날 때마다 out/level-N.png 로 화면 저장
//
// 레벨에 풀이(sol)가 적혀 있으면 그대로 두고, 없으면 게임의 힌트 탐색기가 고른 수를 둔다.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

const server = createServer(async (req, res) => {
  try {
    let p = new URL(req.url, 'http://x').pathname;
    if (p.endsWith('/')) p += 'index.html';
    res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' });
    res.end(await readFile(join(root, p)));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
  ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {}),
});
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });

async function play(level) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((lv) => { try { localStorage.setItem('bus-parking:v1', JSON.stringify({ level: lv })); } catch { /* 저장 불가 */ } }, level);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bus, null, { timeout: 30000 });
  await page.evaluate(() => { const b = window.__bus; b.fixedQuality = true; b.speed = 6; b.world.autoHint = false; });
  await page.click('[data-act=start]');
  const sol = await page.evaluate((i) => window.__bus.LEVELS[i].sol || null, level);
  const plan = sol ? sol.split(' ').map((t) => ({ t: t[0] === 'b' ? 'bus' : 'space', id: +t.slice(1) })) : null;
  let moves = 0, idle = 0, result = 'timeout';
  const t0 = Date.now();
  while (Date.now() - t0 < 600000) {
    const st = await page.evaluate((next) => {
      const w = window.__bus.world, g = w.game;
      if (g.status !== 'playing') return { status: g.status, reason: g.failReason };
      if (g.hasTransient() || g.boardingBus() || [...w.actors.values()].some((a) => a.busy()) || w.timers.length || w.tweens.length) return { wait: true };
      let m = next;
      if (!m) { if (w.showHint() !== 'ok') return { nohint: true }; m = w.hintMove; w.clearHint(); }
      let p;
      if (m.t === 'bus') {
        const a = w.actors.get(m.id);
        if (!a || g.buses[m.id].state !== 'parked') return { bad: `bus ${m.id} is ${g.buses[m.id].state}` };
        p = w.stage.toScreen(a.x, 0.7, a.z);
      } else {
        const bay = g.bayBus();
        if (!bay || bay.state !== 'bay') return { wait: true };
        const [x, z] = w.L.spaceCenter(g.spaces[m.id]);
        p = w.stage.toScreen(x, 0, z);
      }
      const r = w.stage.canvas.getBoundingClientRect();
      return { x: p.x + r.left, y: p.y + r.top, m };
    }, plan ? plan[moves] ?? null : null);
    if (st.status) { result = st.status + (st.reason ? `:${st.reason}` : ''); break; }
    if (st.bad) { result = `BAD ${st.bad} at move ${moves}`; break; }
    if (st.wait) { await page.waitForTimeout(50); continue; }
    if (st.nohint) { if (++idle > 30) { result = 'stuck (no hint)'; break; } await page.waitForTimeout(100); continue; }
    idle = 0;
    const before = await page.evaluate(() => window.__bus.world.game.buses.map((b) => b.state).join(','));
    await page.touchscreen.tap(st.x, st.y);
    await page.waitForTimeout(30);
    const after = await page.evaluate(() => window.__bus.world.game.buses.map((b) => b.state).join(','));
    if (before === after) { result = `TAP MISSED at move ${moves} (${st.m.t} ${st.m.id})`; break; }
    moves++;
  }
  if (shots) { await page.waitForTimeout(1200); await page.screenshot({ path: join(shots, `level-${level + 1}.png`) }); }
  await ctx.close();
  return { result, moves, secs: Math.round((Date.now() - t0) / 1000), errors };
}

const total = await (async () => {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(() => !!window.__bus, null, { timeout: 30000 });
  const n = await page.evaluate(() => window.__bus.LEVELS.length);
  await page.close();
  return n;
})();
const picked = process.argv[2] ? process.argv[2].split(',').map((n) => Number(n) - 1) : [...Array(total).keys()];
let failed = 0;
for (const lv of picked) {
  const r = await play(lv);
  const ok = r.result === 'won' && !r.errors.length;
  if (!ok) failed++;
  console.log(`레벨 ${String(lv + 1).padStart(2)} ${ok ? '✓' : '✗'} ${r.result} · 탭 ${r.moves}번 · ${r.secs}초${r.errors.length ? ' · 오류: ' + r.errors[0] : ''}`);
}
await browser.close();
server.close();
if (failed) { console.log(`\n${failed}개 레벨이 끝까지 플레이되지 않았습니다.`); process.exit(1); }
console.log('\n모든 레벨이 화면에서 끝까지 플레이됩니다.');
