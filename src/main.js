// 버스 주차 게임 — 진입점
import { LEVELS } from './levels.js';
import { World } from './view/world.js';
import { UI } from './ui.js';
import { Sfx } from './audio.js';

const STORE_KEY = 'bus-parking:v1';
const HINTS_PER_LEVEL = 3;

function loadStore() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch { return {}; }
}
function saveStore(data) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* 저장이 막힌 환경에서도 게임은 된다 */ }
}

function start(saved) {
  const store = loadStore();
  const state = {
    level: Math.max(0, Math.min(LEVELS.length - 1, Number(saved?.level ?? store.level ?? 0) || 0)),
    sound: store.sound !== false,
    hints: HINTS_PER_LEVEL,
    started: !!saved?.started,
    overlay: null,
  };
  // 새 버전이 올라와 페이지가 다시 열려도 하던 레벨에서 이어 간다
  window.claude?.hot?.snapshot?.(() => ({ level: state.level, started: state.started }));

  const sfx = new Sfx();
  sfx.enabled = state.sound;
  const canvas = document.getElementById('scene');
  const used = { hint: false, slot: false };

  const ui = new UI({
    start: () => { sfx.unlock(); state.started = true; state.overlay = null; ui.hideOverlay(); sfx.play('tap'); },
    restart: () => { sfx.unlock(); load(state.level); },
    next: () => { sfx.unlock(); load(state.level >= LEVELS.length - 1 ? 0 : state.level + 1); },
    hint: () => {
      sfx.unlock();
      if (state.hints <= 0 || state.overlay) return;
      const res = world.showHint();
      if (res === 'ok') { state.hints--; used.hint = true; ui.setHints(state.hints); sfx.play('tap'); }
      else if (res === 'dead') ui.toast('여기서는 더 풀 수 없어요. 다시 시작해 보세요');
      else if (res === 'unknown') ui.toast('이번에는 알려 줄 수를 찾지 못했어요');
      else ui.toast('버스가 멈추면 다시 눌러 주세요');
    },
    revive: () => {
      sfx.unlock();
      if (!world.revive()) return;
      used.slot = true;
      state.overlay = null;
      state.back = null;
      ui.hideOverlay();
    },
    addSlot: () => {
      sfx.unlock();
      if (state.overlay) return;
      if (world.unlockSlot()) used.slot = true;
    },
    toggleSound: () => {
      state.sound = !state.sound;
      sfx.enabled = state.sound;
      if (state.sound) sfx.unlock();
      ui.setSound(state.sound);
      saveStore({ ...loadStore(), sound: state.sound });
    },
    // 레벨 고르기는 어디서든 열 수 있고, 닫으면 열기 전 화면(시작·결과 카드)으로 돌아간다
    openLevels: () => {
      sfx.unlock();
      if (state.overlay !== 'levels') state.back = state.overlay;
      state.overlay = 'levels';
      ui.showLevels(state.level, LEVELS);
    },
    closeLevels: () => {
      const back = state.back;
      state.back = null;
      state.overlay = back;
      if (back === 'start') ui.showStart();
      else if (back === 'win') ui.showWin(state.result);
      else if (back === 'lose') ui.showLose(state.result.reason, state.result.canRevive);
      else ui.hideOverlay();
    },
    pickLevel: (i) => { sfx.unlock(); state.started = true; load(i); },
  });

  const world = new World(canvas, document.getElementById('labels'), {
    toast: (t) => ui.toast(t),
    progress: (r, t, inc) => ui.progress(r, t, inc),
    slots: (extra) => { if (extra < (world.game?.def.extra ?? 0)) used.slot = true; ui.slots(extra); },
    slotsFull: () => ui.slotsFull(),
    sfx: (name, arg) => sfx.play(name, arg),
    win: () => {
      state.overlay = 'win';
      const stars = 3 - (used.hint ? 1 : 0) - (used.slot ? 1 : 0);
      state.result = { last: state.level >= LEVELS.length - 1, level: state.level, stars };
      ui.showWin(state.result);
    },
    lose: (reason, canRevive) => { state.overlay = 'lose'; state.result = { reason, canRevive }; ui.showLose(reason, canRevive); },
  });

  function hudInsets() {
    const app = document.getElementById('app').getBoundingClientRect();
    const tip = document.getElementById('tip');
    const edge = tip.hidden ? document.getElementById('hud-bottom').getBoundingClientRect().top : tip.getBoundingClientRect().top;
    world.hud = {
      top: document.getElementById('hud-top').getBoundingClientRect().bottom - app.top + 4,
      bottom: Math.max(60, app.bottom - edge + 8),
    };
  }

  function load(i) {
    state.level = i;
    state.hints = HINTS_PER_LEVEL;
    state.overlay = null;
    state.back = null;
    used.hint = false; used.slot = false;
    const def = LEVELS[i];
    ui.hideOverlay();
    ui.setLevel(i, def.name);
    ui.setTip(def.tip);
    ui.setHints(state.hints);
    hudInsets();
    world.loadLevel(def, { autoHint: i < 2 });
    saveStore({ ...loadStore(), level: i });
  }

  ui.setSound(state.sound);
  load(state.level);
  if (!state.started) { state.overlay = 'start'; ui.showStart(); }

  canvas.addEventListener('pointerdown', (e) => {
    if (state.overlay) return;
    sfx.unlock();
    world.tapAt(e.clientX, e.clientY);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R') load(state.level);
  });

  let resizeQueued = false;
  const onResize = () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; hudInsets(); world.resize(); });
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  // 글꼴이 늦게 도착하면 HUD 높이가 달라지므로 한 번 더 맞춘다
  document.fonts?.ready?.then(onResize);

  // 자동 점검용 (화면에는 드러나지 않는다). speed = 시간 배속
  const debug = { world, state, load, LEVELS, speed: 1, fixedQuality: false };
  let last = performance.now();
  let frames = 0, slow = 0;
  function frame(now) {
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;
    // 느린 기기: 프레임이 계속 처지면 화질을 한 단계씩 낮춘다
    if (!debug.fixedQuality && ++frames > 50 && raw < 0.5) {
      slow = raw > 1 / 38 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 45) { slow = 0; frames = 0; if (world.stage.lowerQuality()) world.resize(); }
    }
    for (let i = 0; i < debug.speed; i++) world.update(dt);
    world.render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.__bus = debug;
}

if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data ?? {});
