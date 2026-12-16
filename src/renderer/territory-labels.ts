// 年のスライダーで過去の年を見ているときの、領土の名前。広い国ほど大きな字で、引いているときは広い国だけを出す。
// 置き方は国名 (country-labels.ts) と同じ
import * as THREE from 'three';
import { lonLatToVector3 } from './globe';
import { placeLabels, type LabelBox } from './label-layout';
import { applyLayout, ensureMeasured, shownBoxes, type ScreenLabel, type WorldToScreen } from './screen-labels';
import type { TerritoryName } from './territory-layer';

// カメラの高さ (レンズの分を換算、地球の半径が 1) ごとの、出す国の広さの下限 (km²)。上から順に、この高さ以上なら
const AREA_BY_ALTITUDE: ReadonlyArray<readonly [number, number]> = [
  [1.4, 600_000],
  [0.6, 150_000],
  [0.3, 40_000],
  [0.15, 8_000],
  [0, 0],
];
const LARGE_AREA = 3_000_000; // これ以上は大きな字
const MEDIUM_AREA = 400_000;

interface TerritoryLabel extends ScreenLabel {
  key: number;
  name: string;
  size: string; // 字の大きさのクラス (' large'、' medium'、'')
  area: number;
  world: THREE.Vector3;
}

export class TerritoryLabels {
  private labels: TerritoryLabel[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly radius: number,
  ) {
    container.hidden = true;
  }

  setVisible(visible: boolean): void {
    this.container.hidden = !visible;
  }

  // 広い国から順に渡す (先に渡したものを優先して置く)
  // 前から出ている国の名前は要素を使い回し、年送りの間に名前がちらつかないようにする
  setNames(names: readonly TerritoryName[]): void {
    const previous = new Map(this.labels.map((label) => [label.key, label]));
    this.labels = names.map((entry) => {
      const size = entry.area >= LARGE_AREA ? ' large' : entry.area >= MEDIUM_AREA ? ' medium' : '';
      const kept = previous.get(entry.key);
      if (kept && kept.name === entry.name) {
        previous.delete(entry.key);
        kept.area = entry.area;
        kept.world = lonLatToVector3(entry.lon, entry.lat, this.radius);
        if (kept.size !== size) {
          kept.size = size;
          kept.element.classList.remove('large', 'medium');
          if (size) kept.element.classList.add(size.trim());
          kept.width = 0; // 字の大きさが変わったので、測り直す
        }
        return kept;
      }
      const element = document.createElement('span');
      element.className = `territory-label off${size}`;
      element.textContent = entry.name;
      this.container.append(element);
      return {
        element,
        key: entry.key,
        name: entry.name,
        size,
        area: entry.area,
        world: lonLatToVector3(entry.lon, entry.lat, this.radius),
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

  shownBoxes(): LabelBox[] {
    return this.container.hidden ? [] : shownBoxes(this.labels);
  }

  // 毎フレーム呼ぶ。blocked は重ねない範囲 (地点のマーカーなど)
  update(toScreen: WorldToScreen, blocked: LabelBox[], altitude: number): void {
    if (this.container.hidden || this.labels.length === 0) return;
    const minArea = AREA_BY_ALTITUDE.find(([floor]) => altitude >= floor)?.[1] ?? 0;
    const boxes = this.labels.map((label): LabelBox | null => {
      if (label.area < minArea) return null;
      const point = toScreen(label.world);
      if (!point) return null;
      ensureMeasured(label);
      return { x: point.x - label.width / 2, y: point.y - label.height / 2, width: label.width, height: label.height };
    });
    applyLayout(this.labels, boxes, placeLabels(boxes, blocked), performance.now());
  }
}
