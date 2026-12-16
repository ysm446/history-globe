// 年のスライダーで過去の年を見ているときの、その年のあたりの出来事 (戦い) の印と名前。
// 記事の多い出来事から置き、引いているときは記事の多いものだけを出す。置き方は領土の名前 (territory-labels.ts) と同じ
import * as THREE from 'three';
import { lonLatToVector3 } from './globe';
import { minLinksAt, type HistoryEvent } from './history-events';
import { placeLabels, type LabelBox } from './label-layout';
import { applyLayout, ensureMeasured, labelAt, shownBoxes, updateHover, type ScreenLabel, type WorldToScreen } from './screen-labels';
import { tickLabel } from './year-scale';

const MARK_X = 6; // ラベルの左端から印の中心まで (style.css の .event-mark と合わせる)

interface EventLabel extends ScreenLabel {
  id: string;
  event: HistoryEvent;
  links: number;
  world: THREE.Vector3;
}

export class EventLabels {
  private labels: EventLabel[] = [];
  private hovered: EventLabel | null = null;
  private readonly container: HTMLElement;
  private readonly radius: number;

  constructor(container: HTMLElement, radius: number) {
    this.container = container;
    this.radius = radius;
    container.hidden = true;
  }

  setVisible(visible: boolean): void {
    this.container.hidden = !visible;
  }

  // 記事の多い順に渡す (先に渡したものを優先して置く)。前から出ている出来事は要素を使い回す
  setEvents(events: readonly HistoryEvent[]): void {
    const previous = new Map(this.labels.map((label) => [label.id, label]));
    this.labels = events.map((event) => {
      const kept = previous.get(event.id);
      if (kept) {
        previous.delete(event.id);
        return kept;
      }
      const element = document.createElement('span');
      element.className = 'event-label off';
      const mark = document.createElement('span');
      mark.className = 'event-mark';
      const year = document.createElement('span');
      year.className = 'event-year';
      year.textContent = tickLabel(event.year);
      element.append(mark, event.name, year);
      this.container.append(element);
      return {
        element,
        id: event.id,
        event,
        links: event.links,
        world: lonLatToVector3(event.lon, event.lat, this.radius),
        width: 0,
        height: 0,
        box: null,
        transform: '',
        shown: false,
        far: false,
        farSince: 0,
      };
    });
    for (const gone of previous.values()) gone.element.remove();
  }

  // 画面の点 (x, y) にある、出ている出来事。乗せた名前を明るくし、詳しい情報の札を出すのに使う
  pickAt(x: number, y: number): { event: HistoryEvent; box: LabelBox } | null {
    const found = this.container.hidden ? null : labelAt(this.labels, x, y);
    this.hovered = updateHover(this.hovered, found);
    return found ? { event: found.event, box: found.box! } : null;
  }

  shownBoxes(): LabelBox[] {
    return this.container.hidden ? [] : shownBoxes(this.labels);
  }

  // 毎フレーム呼ぶ。blocked は重ねない範囲 (領土の名前など)。印が出来事の場所に来るように置く
  update(toScreen: WorldToScreen, blocked: LabelBox[], altitude: number): void {
    if (this.container.hidden || this.labels.length === 0) return;
    const minLinks = minLinksAt(altitude);
    const boxes = this.labels.map((label): LabelBox | null => {
      if (label.links < minLinks) return null;
      const point = toScreen(label.world);
      if (!point) return null;
      ensureMeasured(label);
      return { x: point.x - MARK_X, y: point.y - label.height / 2, width: label.width, height: label.height };
    });
    applyLayout(this.labels, boxes, placeLabels(boxes, blocked), performance.now());
  }
}
