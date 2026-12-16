// 年を進めたときに「いま起きたこと」を知らせる表示。画面の左下の速報欄と、地球の上でその場所に一瞬出る印。
// 何を知らせるかは history-feed.ts が決める
import * as THREE from 'three';
import { battleScale } from './battle-sound';
import { lonLatToVector3 } from './globe';
import type { FeedItem, FeedKind } from './history-feed';
import type { WorldToScreen } from './screen-labels';
import { tickLabel } from './year-scale';

const MAX_ROWS = 6;
const ROW_SECONDS = 10; // 速報欄の行が消えるまで
const BURST_SECONDS = 2.6; // 地球の上の印が消えるまで (style.css の .event-burst の動きと合わせる)

// 一般的な記号で描いた印。交差した剣 (戦い)、王冠 (成立)、折れた柱 (滅亡)、旗 (開戦と終結)
const FLAG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V3.5M6 4.5h12l-3 4 3 4H6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICONS: Record<FeedKind, string> = {
  war: FLAG,
  peace: FLAG,
  battle:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3l12.5 12.5M20 3L7.5 15.5M13.5 18.5l5-5M10.5 18.5l-5-5M17 17l3.5 3.5M7 17l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  rise: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18.5h18l1.2-11-5.7 4.6L12 4.5l-4.5 7.6-5.7-4.6z" fill="currentColor"/></svg>',
  fall: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20.5h14M8 20.5V9.5l2.6 1.6 1.2-3.6 2.4 2.6 1.8-1.6v12M6.5 6l-2-2M17.5 5l1.5-2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
const KIND_LABEL: Record<FeedKind, string> = { battle: '', rise: '成立', fall: '滅亡', war: '開戦', peace: '終結' };

// 合戦の場所に一瞬出る剣戟の印。左右から 2 振りの剣を振り下ろして中央 (22, 22) で交差させ、閃光と火花を散らす
const BATTLE_BURST_HTML = `
<span class="battle-stage">
  <span class="burst-ring primary"></span>
  <span class="burst-ring secondary"></span>
  <svg class="battle-swords" viewBox="0 0 44 44" aria-hidden="true">
    <g class="sword-left">
      <path class="sword-blade" d="M14.6 27L30.5 11.5 35.5 8.5 32.5 13.5 17 29.4Z"/>
      <path class="sword-hilt" d="M10.5 33.5L15.2 28.8M12.3 25.3L18.7 31.7"/>
      <circle class="sword-pommel" cx="9.6" cy="34.4" r="1.5"/>
    </g>
    <g class="sword-right">
      <path class="sword-blade" d="M29.4 27L13.5 11.5 8.5 8.5 11.5 13.5 27 29.4Z"/>
      <path class="sword-hilt" d="M33.5 33.5L28.8 28.8M31.7 25.3L25.3 31.7"/>
      <circle class="sword-pommel" cx="34.4" cy="34.4" r="1.5"/>
    </g>
  </svg>
  <svg class="clash-fx" viewBox="0 0 44 44" aria-hidden="true">
    <path class="clash-flash" d="M22 5L24 19.5 39 22 24 24.5 22 39 20 24.5 5 22 20 19.5Z"/>
  </svg>
  <span class="clash-spark" style="--dx:-18px;--dy:-15px"></span>
  <span class="clash-spark" style="--dx:19px;--dy:-13px"></span>
  <span class="clash-spark" style="--dx:-21px;--dy:4px"></span>
  <span class="clash-spark" style="--dx:20px;--dy:6px"></span>
  <span class="clash-spark" style="--dx:-9px;--dy:-21px"></span>
  <span class="clash-spark" style="--dx:10px;--dy:17px"></span>
</span>`;

interface Burst {
  element: HTMLElement;
  world: THREE.Vector3;
  until: number;
}

export class HistoryFeedView {
  private bursts: Burst[] = [];
  private readonly rows: { element: HTMLElement; until: number }[] = [];
  private readonly list: HTMLElement;
  private readonly burstContainer: HTMLElement;
  private readonly radius: number;

  constructor(list: HTMLElement, burstContainer: HTMLElement, radius: number) {
    this.list = list;
    this.burstContainer = burstContainer;
    this.radius = radius;
    list.hidden = true;
    burstContainer.hidden = true;
  }

  setVisible(visible: boolean): void {
    this.list.hidden = !visible;
    this.burstContainer.hidden = !visible;
  }

  // 出来事を 1 つ知らせる。place は地球の上で印を出す場所 (分からなければ速報欄だけ)
  add(item: FeedItem, place: { lat: number; lon: number } | null, now: number): void {
    const row = document.createElement('li');
    row.className = `feed-row ${item.kind}`;
    const year = document.createElement('span');
    year.className = 'feed-year';
    year.textContent = tickLabel(item.year);
    const text = document.createElement('span');
    text.className = 'feed-text';
    text.textContent = KIND_LABEL[item.kind] ? `${KIND_LABEL[item.kind]}: ${item.name}` : item.name;
    row.innerHTML = ICONS[item.kind];
    row.append(year, text);
    this.list.append(row);
    this.rows.push({ element: row, until: now + ROW_SECONDS * 1000 });
    while (this.rows.length > MAX_ROWS) this.rows.shift()!.element.remove();
    if (!place) return;
    const element = document.createElement('span');
    element.className = `event-burst ${item.kind}`;
    if (item.kind === 'battle') {
      element.style.setProperty('--burst-scale', battleScale(item.score).toFixed(2));
      element.innerHTML = BATTLE_BURST_HTML;
    } else {
      element.innerHTML = `<span class="burst-ring"></span>${ICONS[item.kind]}`;
    }
    this.burstContainer.append(element);
    this.bursts.push({ element, world: lonLatToVector3(place.lon, place.lat, this.radius), until: now + BURST_SECONDS * 1000 });
  }

  clear(): void {
    for (const row of this.rows) row.element.remove();
    this.rows.length = 0;
    for (const burst of this.bursts) burst.element.remove();
    this.bursts = [];
  }

  // 毎フレーム呼ぶ。印を地球の上の場所に合わせ、時間の過ぎたものを片付ける
  update(toScreen: WorldToScreen, now: number): void {
    while (this.rows.length > 0 && this.rows[0].until <= now) this.rows.shift()!.element.remove();
    if (this.bursts.length === 0) return;
    this.bursts = this.bursts.filter((burst) => {
      if (burst.until > now) return true;
      burst.element.remove();
      return false;
    });
    for (const burst of this.bursts) {
      const point = toScreen(burst.world);
      burst.element.style.visibility = point ? '' : 'hidden';
      if (point) burst.element.style.transform = `translate(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px)`;
    }
  }
}
