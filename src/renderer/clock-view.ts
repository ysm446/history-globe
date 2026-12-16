// 左上の地名と時計の表示
import { el, prefersReducedMotion } from './dom';

const REVEAL_FADE_MS = 300;
const REVEAL_STEP_MS = 70; // 次の要素が現れ始めるまでの間

// order 番目に現す。すばやく流し直しても、遅れて始まる前のアニメーションで要素が一瞬消えないよう、前のものは取り消す
function revealItem(element: Element, order: number): void {
  for (const animation of element.getAnimations()) animation.cancel();
  element.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], {
    duration: REVEAL_FADE_MS,
    delay: order * REVEAL_STEP_MS,
    easing: 'ease-out',
    fill: 'backwards',
  });
}

// 左上のパネルを読む順に見せる。場所が変わったときだけ流す
let clockPlaceName: string | null = null;

function revealInOrder(elements: Element[]): void {
  if (prefersReducedMotion()) return;
  elements.forEach((element, index) => revealItem(element, index));
}

// PC の時刻を表示する。スリープ復帰後もすぐ合うよう、毎秒確かめて変わったときだけ書き換える
let clockViewTime: Date | null = null; // 過去の時刻を見ている間は、その時刻で止める

function updateClock(): void {
  const timeEl = el('clock-time');
  const dateEl = el('clock-date');
  const now = clockViewTime ?? new Date();
  const time = now.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString('ja-JP', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
  if (timeEl.textContent !== time) timeEl.textContent = time;
  if (dateEl.textContent !== date) dateEl.textContent = date;
}

// 過去の時刻を見ている間は、その時刻を渡す。null で今の時刻に戻す
export function setClockTime(at: Date | null): void {
  clockViewTime = at;
  updateClock();
}

export function showClockPlace(location: WeatherLocation | null): void {
  const name = location?.name ?? '';
  el('clock-place-name').textContent = name;
  el('clock-place').hidden = !location;
  if (name === clockPlaceName) return;
  // 起動時は時刻がすでに出ているので、地名だけを流す
  revealInOrder(clockPlaceName === null ? [el('clock-place')] : [el('clock-place'), el('clock-time'), el('clock-date')]);
  clockPlaceName = name;
}

export function initClockView(): void {
  updateClock();
  revealInOrder([el('clock-time'), el('clock-date')]);
  window.setInterval(updateClock, 1000);
}
