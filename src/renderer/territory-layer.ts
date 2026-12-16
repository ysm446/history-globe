// その年の領土を 1 枚の画像に焼き、地球に貼るテクスチャにする (earth.ts が地表に重ねる)。
// 画像は経緯度をそのまま縦横に並べたもので、earth-day.jpg と同じ座標で貼れる。
// 国は色面と、少し暗い縁の線で描く。広い国から描き、狭い国が上になる
import * as THREE from 'three';
import { labelPoint } from './label-point';
import type { Territories } from './territory-data';

const WIDTH = 4096;
const HEIGHT = 2048;
const FILL_ALPHA = 0.76; // 色面は縁の線より薄くし、半透明の表示でも国境が読めるようにする
const BORDER_WIDTH = 1.6; // 縁の線の太さ (画像の画素)
const GOLDEN_ANGLE = 137.508; // 番号の近い国の色相が離れるようにする

export interface TerritoryName {
  key: number; // entities の番号
  name: string;
  lon: number;
  lat: number;
  area: number; // km²
}

// 国の色。同じ国は年が変わっても同じ色にする
function hueOf(entity: number): { fill: string; border: string } {
  const hue = (entity * GOLDEN_ANGLE) % 360;
  const saturation = 46 + ((entity * 7) % 3) * 9;
  const lightness = 52 + ((entity * 5) % 3) * 6;
  return {
    fill: `hsl(${hue.toFixed(1)} ${saturation}% ${lightness}%)`,
    border: `hsl(${hue.toFixed(1)} ${saturation}% ${lightness - 30}%)`,
  };
}

export class TerritoryLayer {
  readonly texture: THREE.CanvasTexture;
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  private readonly points = new Map<number, { lon: number; lat: number }>(); // 行ごとの名前の位置
  private bakedKey = '';
  private active: number[] = [];

  constructor(
    private readonly data: Territories,
    renderer: THREE.WebGLRenderer,
  ) {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.context = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  // その年の領土を焼く。前の年と同じ顔ぶれなら何もしない。焼き直したら true
  setYear(year: number): boolean {
    const active = this.data.activeAt(year);
    const key = active.join(',');
    if (key === this.bakedKey) return false;
    this.bakedKey = key;
    this.active = active;
    const context = this.context;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.lineJoin = 'round';
    context.lineWidth = BORDER_WIDTH;
    for (const index of active) {
      const color = hueOf(this.data.records[index].e);
      const path = new Path2D();
      for (const polygon of this.data.shape(index)) for (const ring of polygon) addRing(path, ring);
      context.globalAlpha = FILL_ALPHA;
      context.fillStyle = color.fill;
      context.fill(path, 'evenodd');
      context.globalAlpha = 1;
      context.strokeStyle = color.border;
      context.stroke(path);
    }
    this.texture.needsUpdate = true;
    return true;
  }

  // 焼いてある年の国名と、名前を置く位置。広い国から順。同じ国の行が複数あるときは、広いほうだけ
  names(): TerritoryName[] {
    const seen = new Set<number>();
    const names: TerritoryName[] = [];
    for (const index of this.active) {
      const record = this.data.records[index];
      if (seen.has(record.e)) continue;
      seen.add(record.e);
      let point = this.points.get(index);
      if (!point) {
        point = labelPoint(this.data.shape(index));
        this.points.set(index, point);
      }
      names.push({ key: record.e, name: this.data.name(index), lon: point.lon, lat: point.lat, area: record.area });
    }
    return names;
  }
}

// 輪を画像の座標で道に足す。日付変更線をまたぐ輪は経度をつなげ、はみ出した分を反対の端にも描く
function addRing(path: Path2D, ring: number[]): void {
  const xs = new Array<number>(ring.length / 2);
  let shift = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    if (i > 0) {
      const step = ring[i * 2] - ring[i * 2 - 2];
      if (step > 180) shift -= 360;
      else if (step < -180) shift += 360;
    }
    const x = ((ring[i * 2] + shift + 180) / 360) * WIDTH;
    xs[i] = x;
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  const offsets = [0];
  if (max > WIDTH) offsets.push(-WIDTH);
  if (min < 0) offsets.push(WIDTH);
  for (const offset of offsets) {
    for (let i = 0; i < xs.length; i++) {
      const y = ((90 - ring[i * 2 + 1]) / 180) * HEIGHT;
      if (i === 0) path.moveTo(xs[i] + offset, y);
      else path.lineTo(xs[i] + offset, y);
    }
    path.closePath();
  }
}
