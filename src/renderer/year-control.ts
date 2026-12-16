// 年のスライダー (画面の下の中央)。紀元前から現代までを動かす。右端は現代で、領土を出さない。
// 太陽の位置 (時刻と季節) はこれとは別で、年を動かしても変わらない
import { el } from './dom';
import { FIRST_YEAR, LAST_YEAR, PLAY_SPEEDS, playedPosition, positionOf, sweptYear, TICK_YEARS, tickLabel, yearAt, yearLabel } from './year-scale';

const STEPS = 2000; // スライダーの刻みの数

export type TerritoryGrouping = 'auto' | 'merged' | 'split';
const GROUPINGS: ReadonlyArray<{ value: TerritoryGrouping; label: string }> = [
  { value: 'auto', label: '帝国: 自動' },
  { value: 'merged', label: '帝国: まとめる' },
  { value: 'split', label: '帝国: 分ける' },
];

export type TerritoryStyle = 'fill' | 'edge';
const STYLES: ReadonlyArray<{ value: TerritoryStyle; label: string }> = [
  { value: 'fill', label: '領土: 塗り' },
  { value: 'edge', label: '領土: 輪郭' },
];

// ツアーの場面や MCP から渡す、年と見せ方の指定。省いた項目は今のまま
export interface HistorySetting {
  year?: number | null; // 見せる年 (紀元前は負)。null は現代
  to?: number; // year からこの年まで、年を自動で進める
  seconds?: number; // to まで進めるのにかける秒数
  map?: boolean; // 勢力図
  grouping?: TerritoryGrouping;
  style?: TerritoryStyle; // 領土の塗り方。fill は塗りつぶし、edge は縁を濃くして内側へ薄くする
  events?: boolean; // 出来事 (戦い) の印と名前
}

// 今の年と見せ方
export interface HistoryState {
  year: number | null;
  map: boolean;
  grouping: TerritoryGrouping;
  style: TerritoryStyle;
  events: boolean;
}

export interface HistoryControl {
  state(): HistoryState;
  apply(setting: HistorySetting): void;
}

const SWEEP_SECONDS = 8; // to まで進める時間の既定

export function initYearControl(
  onYear: (year: number | null) => void,
  onMap: (on: boolean) => void,
  onGrouping: (grouping: TerritoryGrouping) => void,
  onEvents: (on: boolean) => void,
  onStyle: (style: TerritoryStyle) => void,
) {
  const slider = el<HTMLInputElement>('year-slider');
  const label = el('year-label');
  const mapButton = el('territory-map');
  const groupingButton = el('territory-grouping');
  const eventsButton = el('history-events');
  const styleButton = el('territory-style');
  let grouping = 0;
  let style = 0;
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
    eventsButton.toggleAttribute('disabled', modern);
    styleButton.toggleAttribute('disabled', modern);
    onYear(modern ? null : year);
  }

  // 年送りの再生。スライダーの上を一定の速さで進む
  const playButton = el('year-play');
  const speedButton = el('year-speed');
  let speed = 0; // PLAY_SPEEDS の番号
  let playing = false;
  let position = 1; // 再生の位置 (0〜1)。スライダーの刻みより細かく持つ
  let lastFrame = 0;

  // ツアーの場面などで、決めた年まで一定の速さで進める動き。再生やスライダーの操作で止まる
  let sweep: { from: number; to: number; elapsed: number; seconds: number; last: number } | null = null;

  function startSweep(to: number, seconds: number): void {
    const mine = { from: year, to: Math.min(LAST_YEAR, Math.max(FIRST_YEAR, to)), elapsed: 0, seconds, last: performance.now() };
    sweep = mine;
    const step = (time: number): void => {
      if (sweep !== mine) return;
      mine.elapsed += Math.min(0.1, Math.max(0, (time - mine.last) / 1000));
      mine.last = time;
      const next = sweptYear(mine.from, mine.to, mine.elapsed, mine.seconds);
      if (next !== year) show(next, true);
      if (mine.elapsed >= mine.seconds) sweep = null;
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function setPlaying(on: boolean): void {
    sweep = null;
    playing = on;
    playButton.setAttribute('aria-pressed', String(on));
    playButton.textContent = on ? '■ 停止' : '▶ 再生';
    if (!on) return;
    // 現代で押したら、最初から
    position = year === LAST_YEAR ? 0 : Number(slider.value) / STEPS;
    lastFrame = performance.now();
    requestAnimationFrame(play);
  }

  function play(time: number): void {
    if (!playing) return;
    // 画面を隠していた間の分は進めない
    const dt = Math.min(0.1, Math.max(0, (time - lastFrame) / 1000));
    lastFrame = time;
    position = playedPosition(position, dt, PLAY_SPEEDS[speed]);
    slider.value = String(Math.round(position * STEPS));
    const next = yearAt(position);
    if (next !== year) show(next, false);
    else slider.style.setProperty('--fill', `${position * 100}%`);
    if (position >= 1) setPlaying(false);
    else requestAnimationFrame(play);
  }

  playButton.addEventListener('click', () => {
    setPlaying(!playing);
    playButton.blur();
  });
  speedButton.addEventListener('click', () => {
    speed = (speed + 1) % PLAY_SPEEDS.length;
    speedButton.textContent = `×${PLAY_SPEEDS[speed]}`;
    speedButton.blur();
  });

  slider.addEventListener('input', () => {
    sweep = null;
    position = Number(slider.value) / STEPS; // 再生の途中で動かしたら、そこから続ける
    show(yearAt(position), false);
  });
  // スライダーの 1 刻みは古い時代では数年分あるので、1 年ずつはボタンで動かす
  el('year-prev').addEventListener('click', () => {
    setPlaying(false);
    show(year - 1, true);
  });
  el('year-next').addEventListener('click', () => {
    setPlaying(false);
    show(year + 1, true);
  });
  let map = false;
  function setMap(on: boolean): void {
    map = on;
    mapButton.setAttribute('aria-pressed', String(on));
    onMap(on);
  }
  function setGrouping(index: number): void {
    grouping = index;
    groupingButton.textContent = GROUPINGS[grouping].label;
    onGrouping(GROUPINGS[grouping].value);
  }
  function setStyle(index: number): void {
    style = index;
    styleButton.textContent = STYLES[style].label;
    onStyle(STYLES[style].value);
  }
  styleButton.addEventListener('click', () => {
    setStyle((style + 1) % STYLES.length);
    styleButton.blur();
  });
  let events = true;
  function setEvents(on: boolean): void {
    events = on;
    eventsButton.setAttribute('aria-pressed', String(on));
    onEvents(on);
  }
  eventsButton.addEventListener('click', () => {
    setEvents(!events);
    eventsButton.blur();
  });
  mapButton.addEventListener('click', () => {
    setMap(!map);
    mapButton.blur(); // フォーカスが残ると W/A/S/D などが効かないことがある
  });
  // 押すたびに、自動、まとめる、分ける の順に替わる
  groupingButton.addEventListener('click', () => {
    setGrouping((grouping + 1) % GROUPINGS.length);
    groupingButton.blur();
  });
  slider.addEventListener('change', () => slider.blur());
  show(LAST_YEAR, true);

  return {
    setYear(next: number | null): void {
      setPlaying(false);
      show(next ?? LAST_YEAR, true);
    },
    state(): HistoryState {
      return { year: year === LAST_YEAR ? null : year, map, grouping: GROUPINGS[grouping].value, style: STYLES[style].value, events };
    },
    // ツアーの場面や MCP からの指定。画面のボタンとスライダーも同じ状態になる
    apply(setting: HistorySetting): void {
      if (setting.year !== undefined) {
        setPlaying(false);
        show(setting.year ?? LAST_YEAR, true);
      }
      if (setting.map !== undefined && setting.map !== map) setMap(setting.map);
      if (setting.events !== undefined && setting.events !== events) setEvents(setting.events);
      const wanted = GROUPINGS.findIndex((entry) => entry.value === setting.grouping);
      if (wanted >= 0 && wanted !== grouping) setGrouping(wanted);
      const wantedStyle = STYLES.findIndex((entry) => entry.value === setting.style);
      if (wantedStyle >= 0 && wantedStyle !== style) setStyle(wantedStyle);
      if (setting.to !== undefined) {
        setPlaying(false);
        startSweep(setting.to, setting.seconds ?? SWEEP_SECONDS);
      }
    },
    setVisible(visible: boolean): void {
      el('year-control').hidden = !visible;
    },
  };
}
