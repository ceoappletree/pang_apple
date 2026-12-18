// 화면 위 글자와 버튼 (HTML)
const $ = (id) => document.getElementById(id);

const STAR = '<path d="M12 1.8l3.1 6.5 7.1.9-5.2 4.9 1.4 7-6.4-3.5-6.4 3.500 1.400-7L1.800 9.200l7.100-.9z" stroke="#1f2440" stroke-width="1.6" stroke-linejoin="round"/>';

/** 안내 카드에 넣는 작은 그림: 위에서 본 장난감 버스 */
function busSvg(x, y, len, color, dir) {
  const horiz = dir === 'L' || dir === 'R';
  const w = horiz ? len : 34, h = horiz ? 34 : len;
  const rot = { R: 0, D: 90, L: 180, U: 270 }[dir];
  const cx = x + w / 2, cy = y + h / 2;
  return `<g>
    <rect x="${x + 2}" y="${y + 4}" width="${w}" height="${h}" rx="10" fill="#1f2440" opacity=".22"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${color}" stroke="#1f2440" stroke-width="2.5"/>
    <rect x="${x + 6}" y="${y + 6}" width="${w - 12}" height="${h - 12}" rx="6" fill="#fff" opacity=".2"/>
    <path transform="translate(${cx} ${cy}) rotate(${rot})" d="M-13-4.500h13v-6l13 10.500-13 10.500v-6h-13z" fill="#fff" stroke="#1f2440" stroke-width="1.6" stroke-linejoin="round"/>
  </g>`;
}

function heroSvg() {
  const heads = ['#ea1f2d', '#ea1f2d', '#1877f2', '#1877f2', '#fac20a', '#fac20a', '#1fb53a', '#1fb53a', '#8a2be2', '#8a2be2']
    .map((c, i) => `<circle cx="${34 + i * 28}" cy="${i % 2 ? 22 : 30}" r="12" fill="${c}" stroke="#1f2440" stroke-width="2.2"/>`).join('');
  return `<svg class="hero" viewBox="0 0 320 168" role="img" aria-label="손님 줄과 주차된 버스">
    <rect width="320" height="168" fill="#c6ccd9"/>
    <rect width="320" height="56" fill="#83859f"/>
    ${heads}
    <rect y="54" width="320" height="6" fill="#fff"/>
    <rect x="58" y="72" width="204" height="88" rx="14" fill="#d2d7e2" stroke="#fff" stroke-width="3"/>
    <rect x="182" y="82" width="34" height="68" rx="9" fill="none" stroke="#fff" stroke-width="2.5" stroke-dasharray="7 5"/>
    ${busSvg(70, 80, 70, '#ea1f2d', 'R')}
    ${busSvg(70, 120, 70, '#fac20a', 'R')}
    ${busSvg(146, 82, 68, '#1877f2', 'U')}
    ${busSvg(220, 82, 68, '#1fb53a', 'D')}
  </svg>`;
}

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.el = {
      levelNo: $('level-no'), levelName: $('level-name'), left: $('left-count'), bus: $('bus-count'), chipBus: $('chip-bus'),
      tip: $('tip'), toast: $('toast'), overlay: $('overlay'), card: $('card'),
      hint: $('btn-hint'), hintCount: $('hint-count'), slot: $('btn-slot'), slotCount: $('slot-count'), sound: $('btn-sound'),
    };
    $('btn-restart').addEventListener('click', () => this.h.restart());
    $('btn-sound').addEventListener('click', () => this.h.toggleSound());
    $('btn-hint').addEventListener('click', () => this.h.hint());
    $('btn-slot').addEventListener('click', () => this.h.addSlot());
    $('btn-levels').addEventListener('click', () => this.h.openLevels());
    $('title').addEventListener('click', () => this.h.openLevels());
    this._toastTimer = 0;
  }

  setLevel(index, name) {
    this.el.levelNo.textContent = `레벨 ${index + 1}`;
    this.el.levelName.textContent = name;
    $('title').setAttribute('aria-label', `레벨 ${index + 1} ${name}. 눌러서 레벨 고르기`);
  }

  setTip(text) {
    this.el.tip.textContent = text || '';
    this.el.tip.hidden = !text;
  }

  progress(remaining, total, incoming) {
    const a = String(remaining), b = String(incoming);
    if (this.el.left.textContent !== a) this.el.left.textContent = a;
    if (this.el.bus.textContent !== b) this.el.bus.textContent = b;
    this.el.chipBus.hidden = incoming <= 0;
  }

  setHints(n) {
    this.el.hintCount.textContent = String(n);
    this.el.hint.disabled = n <= 0;
  }

  slots(extra) {
    this.el.slotCount.textContent = String(extra);
    this.el.slot.disabled = extra <= 0;
  }

  /** 슬롯이 모자랄 때: 슬롯 버튼을 톡톡 흔들어 알려 준다 */
  slotsFull() {
    const b = this.el.slot;
    if (b.disabled || !b.animate) return;
    b.animate([{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-10px) scale(1.12)' }, { transform: 'translateY(0) scale(1)' }], { duration: 320, iterations: 2, easing: 'ease-out' });
  }

  setSound(on) {
    this.el.sound.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.el.sound.classList.toggle('off', !on);
    this.el.sound.setAttribute('aria-label', on ? '소리 끄기' : '소리 켜기');
  }

  toast(text) {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('show'), 1900);
  }

  hideOverlay() {
    this.el.overlay.hidden = true;
    this.el.card.innerHTML = '';
  }

  _show(html, bind) {
    const card = this.el.card;
    card.innerHTML = html;
    this.el.overlay.hidden = false;
    // 같은 카드가 다시 뜰 때도 등장 연출이 나오게 한다
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';
    bind?.(card);
    card.querySelector('button')?.focus({ preventScroll: true });
  }

  showStart() {
    this._show(`
      <h1 class="ribbon blue"><small>터미널 주차 퍼즐</small>버스 주차 게임</h1>
      <div class="card-body">
        ${heroSvg()}
        <ul class="rules">
          <li><i>1</i><span>버스를 누르면 화살표 방향으로 나가 손님을 태웁니다</span></li>
          <li><i>2</i><span>새 버스가 들어오면 <b>어디에</b> 세울지 고릅니다</span></li>
          <li><i>3</i><span>먼저 태울 버스는 나가기 쉬운 곳에!</span></li>
        </ul>
        <button class="btn" data-act="start">시작</button>
        <button class="btn sub" data-act="levels">레벨 고르기</button>
      </div>`,
    (c) => {
      c.querySelector('[data-act=start]').addEventListener('click', () => this.h.start());
      c.querySelector('[data-act=levels]').addEventListener('click', () => this.h.openLevels());
    });
  }

  showWin({ last, level, stars }) {
    const star = (on) => `<svg viewBox="0 0 24 24" class="${on ? 'on' : 'off'}" aria-hidden="true">${STAR}</svg>`;
    this._show(`
      <h1 class="ribbon green"><small>레벨 ${level + 1}</small>클리어!</h1>
      <div class="card-body">
        <div class="stars" role="img" aria-label="별 ${stars}개">${star(stars >= 1)}${star(stars >= 2)}${star(stars >= 3)}</div>
        <p class="lead">${last ? '준비된 레벨을 모두 마쳤어요. 터미널이 한결 조용해졌네요.' : stars >= 3 ? '도움 없이 손님을 모두 태워 보냈어요!' : '손님을 모두 태워 보냈어요.'}</p>
        <button class="btn" data-act="next">${last ? '처음부터' : '다음 레벨'}</button>
        <div class="row">
          <button class="btn sub" data-act="again">다시</button>
          <button class="btn sub" data-act="levels">레벨 고르기</button>
        </div>
      </div>`,
    (c) => {
      c.querySelector('[data-act=next]').addEventListener('click', () => this.h.next());
      c.querySelector('[data-act=again]').addEventListener('click', () => this.h.restart());
      c.querySelector('[data-act=levels]').addEventListener('click', () => this.h.openLevels());
    });
  }

  showLose(reason, canRevive) {
    // parking 들어온 버스가 설 칸이 없다 / slots 슬롯이 가득 찼다 / stuck 내보낼 수 있는 버스가 없다
    const text = {
      parking: ['설 자리가 없어요', '주차 실패!', '들어온 버스가 들어갈 칸이 없습니다. 버스를 세울 때 <b>다음 버스가 들어올 길</b>을 남겨 두세요.'],
      slots: ['슬롯이 가득 찼어요', '출발 실패!', '슬롯의 버스들이 태울 손님이 맨 앞에 없습니다. <b>먼저 태울 버스</b>가 막히지 않게 세워 보세요.'],
      stuck: ['움직일 버스가 없어요', '꼼짝 못 해요!', '나갈 수 있는 버스가 없습니다. 얼음이나 자물쇠가 풀릴 때까지 <b>다른 버스가 나갈 길</b>을 남겨 두세요.'],
    }[reason] ?? ['', '실패!', ''];
    this._show(`
      <h1 class="ribbon red"><small>${text[0]}</small>${text[1]}</h1>
      <div class="card-body">
        <p class="lead">${text[2]}</p>
        ${canRevive ? '<button class="btn" data-act="revive">슬롯 열고 계속하기</button>' : ''}
        <button class="btn${canRevive ? ' sub' : ''}" data-act="again">다시 하기</button>
        <button class="btn sub" data-act="levels">레벨 고르기</button>
      </div>`,
    (c) => {
      c.querySelector('[data-act=revive]')?.addEventListener('click', () => this.h.revive());
      c.querySelector('[data-act=again]').addEventListener('click', () => this.h.restart());
      c.querySelector('[data-act=levels]').addEventListener('click', () => this.h.openLevels());
    });
  }

  showLevels(current, levels) {
    const cells = levels.map((lv, i) => `<button class="lv${i === current ? ' now' : ''}" data-i="${i}"><b>${i + 1}</b><span>${lv.name}</span></button>`).join('');
    this._show(`
      <h1 class="ribbon yellow">레벨 고르기</h1>
      <div class="card-body">
        <div class="levels">${cells}</div>
        <button class="btn sub" data-act="close">닫기</button>
      </div>`,
    (c) => {
      c.querySelectorAll('.lv').forEach((b) => b.addEventListener('click', () => this.h.pickLevel(+b.dataset.i)));
      c.querySelector('[data-act=close]').addEventListener('click', () => this.h.closeLevels());
    });
  }
}
