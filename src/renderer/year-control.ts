// 年のスライダー (画面の下の中央)。紀元前から現代までを動かす。右端は現代で、領土を出さない。
// 太陽の位置 (時刻と季節) はこれとは別で、年を動かしても変わらない
import { el } from './dom';
import { FIRST_YEAR, LAST_YEAR, positionOf, TICK_YEARS, tickLabel, yearAt, yearLabel } from './year-scale';

const STEPS = 2000; // スライダーの刻みの数

export type TerritoryGrouping = 'auto' | 'merged' | 'split';
const GROUPINGS: ReadonlyArray<{ value: TerritoryGrouping; label: string }> = [
  { value: 'auto', label: '帝国: 自動' },
  { value: 'merged', label: '帝国: まとめる' },
  { value: 'split', label: '帝国: 分ける' },
];

export function initYearControl(
  onYear: (year: number | null) => void,
  onMap: (on: boolean) => void,
  onGrouping: (grouping: TerritoryGrouping) => void,
) {
  const slider = el<HTMLInputElement>('year-slider');
  const label = el('year-label');
  const mapButton = el('territory-map');
  const groupingButton = el('territory-grouping');
  let grouping = 0;
  let year = LAST_YEAR;

  slider.min = '0';
  slider.max = String(STEPS);
  slider.step = '1';
  slider.value = slider.max;

  el('year-ticks').innerHTML = TICK_YEARS.map(
    (tick) => `<span style="--at: ${positionOf(tick).toFixed(4)}">${tickLabel(tick)}</span>`,
  ).join('');

  function show(next: number, moveSlider: boolean): void {
    year = Math.min(LAST_YEAR, Math.max(FIRST_YEAR, next));
    const modern = year === LAST_YEAR;
    if (moveSlider) slider.value = String(Math.round(positionOf(year) * STEPS));
    label.textContent = modern ? '現代' : yearLabel(year);
    slider.setAttribute('aria-valuetext', label.textContent);
    slider.style.setProperty('--fill', `${(Number(slider.value) / STEPS) * 100}%`);
    mapButton.toggleAttribute('disabled', modern);
    groupingButton.toggleAttribute('disabled', modern);
    onYear(modern ? null : year);
  }

  slider.addEventListener('input', () => show(yearAt(Number(slider.value) / STEPS), false));
  // スライダーの 1 刻みは古い時代では数年分あるので、1 年ずつはボタンで動かす
  el('year-prev').addEventListener('click', () => show(year - 1, true));
  el('year-next').addEventListener('click', () => show(year + 1, true));
  mapButton.addEventListener('click', () => {
    const on = mapButton.getAttribute('aria-pressed') !== 'true';
    mapButton.setAttribute('aria-pressed', String(on));
    onMap(on);
    mapButton.blur(); // フォーカスが残ると W/A/S/D などが効かないことがある
  });
  // 押すたびに、自動、まとめる、分ける の順に替わる
  groupingButton.addEventListener('click', () => {
    grouping = (grouping + 1) % GROUPINGS.length;
    groupingButton.textContent = GROUPINGS[grouping].label;
    onGrouping(GROUPINGS[grouping].value);
    groupingButton.blur();
  });
  slider.addEventListener('change', () => slider.blur());
  show(LAST_YEAR, true);

  return {
    setYear: (next: number | null) => show(next ?? LAST_YEAR, true),
    setVisible(visible: boolean): void {
      el('year-control').hidden = !visible;
    },
  };
}
