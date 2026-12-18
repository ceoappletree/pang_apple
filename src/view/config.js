// 화면 배치와 색 — 숫자를 한곳에 모아 둔다 (단위: 주차 칸 한 칸 = 1)

export const PALETTE = {
  r: 0xea1f2d, // 빨강
  b: 0x1877f2, // 파랑
  g: 0x1fb53a, // 초록
  y: 0xfac20a, // 노랑
  o: 0xf77616, // 주황
  p: 0x8a2be2, // 보라
  k: 0xf5409f, // 분홍
  c: 0x18c2ea, // 하늘
};

export const COLOR_NAME = { r: '빨강', b: '파랑', g: '초록', y: '노랑', o: '주황', p: '보라', k: '분홍', c: '하늘' };

export const SCENE = {
  sky: 0xdfe4ec,        // 광장 저 멀리
  plaza: 0xd2d8e2,
  plazaLine: 0xe2e7ee,
  asphalt: 0x83859f,
  asphaltEdge: 0xb4b7cb,
  walk: 0x6f7289,       // 대기줄 바닥
  pad: 0xa2a5bc,
  lotFloor: 0xc6ccd9,   // 아래 화면 바닥
  lotSlab: 0xd2d7e2,
  lotSpace: 0xc3c9d6,
  line: 0xffffff,
  rail: 0xfbfcfe,
  glass: 0x1c2140,
  tire: 0x23263a,
  hub: 0xc9cedb,
  cream: 0xfff1b8,
  tail: 0xff4d45,
};

// 터미널(슬롯·하차장·손님 줄) 좌표. z가 작을수록 화면 위쪽이다.
// 실제 장면에서는 주차장 크기에 맞춰 z로 통째로 옮겨 놓는다 (stage.js의 computeLayout 참고)
export const G = {
  roadZ: -1.25,        // 슬롯 앞 도로 중심 (주차장을 두르는 길의 위쪽 변과 같은 줄)
  slotZ0: -2.5,        // 슬롯 패드 아래 끝
  slotZ1: -4.8,        // 슬롯 패드 위 끝
  slotPitch: 1.2,
  slotX: 0.75,         // 슬롯 줄의 가운데 x
  dockFrontZ: -4.66,   // 슬롯에 선 버스의 앞머리
  bayX: -3.55,         // 하차장 x
  bayFrontZ: -2.05,    // 하차장에 선 버스의 앞머리
  platformZ: -5.3,     // 아스팔트 승강장 위 끝
  platformHalf: 5.05,  // 승강장 반폭
  queueFrontZ: -5.85,  // 대기줄 맨 앞
  lanes: 4,            // 대기줄 가로 인원
  laneGap: 0.54,
  rowGap: 0.53,
  person: 2.5,         // 승객 크기 배율 (참고 이미지처럼 큼직하게)
  busW: 0.78,
  busH: 0.62,
  busY: 0.09,
};

/** 버스 길이(칸) → 실제 차체 길이 */
export const busLength = (len) => len - 0.26;

/** 화살표 → three.js rotation.y (차체 앞 = +X). 대각선 포함 8방향 */
const Q = Math.PI / 4;
export const DIR_ANGLE = { R: 0, UR: Q, U: 2 * Q, UL: 3 * Q, L: 4 * Q, DL: -3 * Q, D: -2 * Q, DR: -Q };
