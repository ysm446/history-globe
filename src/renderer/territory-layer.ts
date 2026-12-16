// その年の領土を画像に焼き、地球に貼るテクスチャにする (earth.ts が地表に重ねる)。
// 画像は経緯度をそのまま縦横に並べたもので、earth-day.jpg と同じ座標で貼れる。
// 国は色面と、少し暗い縁の線で描く。広い国から描き、狭い国が上になる。
// 画像は 2 枚ある。まとめた表示 (帝国などの全体を 1 色で塗る) と、分けた表示 (構成する国ごとに、全体の色の濃淡で塗る)。
// どちらを見せるかは縮尺で決まり (globe-view.ts)、使うほうだけを焼く
import * as THREE from 'three';
import { labelPoint } from './label-point';
import { assignHues, assignShades, displayHue, findNeighbours } from './territory-colors';
import type { Territories, YearGroups } from './territory-data';

const WIDTH = 4096;
const HEIGHT = 2048;
const FILL_ALPHA = 0.76; // 色面は縁の線より薄くし、半透明の表示でも国境が読めるようにする
const BORDER_WIDTH = 1.6; // 縁の線の太さ (画像の画素)
// 同じ全体に属する国の濃淡。[色相のずれ (度), 明るさのずれ (%)]。色相のずれは、隣の全体と見分けられる範囲に収める
const SHADES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [9, 9],
  [-9, -9],
  [14, -4],
  [-14, 5],
  [0, 15],
];

export type TerritoryView = 'merged' | 'split';

export interface TerritoryName {
  key: number; // entities の番号
  name: string;
  lon: number;
  lat: number;
  area: number; // km²
}

interface Paint {
  hue: number;
  saturation: number;
  lightness: number;
}

function css({ hue, saturation, lightness }: Paint, darker = 0): string {
  return `hsl(${displayHue(hue).toFixed(1)} ${saturation}% ${Math.max(8, lightness - darker)}%)`;
}

class Sheet {
  readonly canvas = document.createElement('canvas');
  readonly context: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  bakedKey = '';

  constructor(renderer: THREE.WebGLRenderer) {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.context = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
}

export class TerritoryLayer {
  private readonly sheets: Record<TerritoryView, Sheet>;
  private readonly points = new Map<number, { lon: number; lat: number }>(); // 行ごとの名前の位置
  private readonly hues = new Map<number, number>(); // 国 (entities の番号) ごとの、前に決めた色相
  private groups: YearGroups = { merged: [], split: [], owner: new Map() };
  private yearKey = '';
  private topPaint = new Map<number, Paint>(); // まとめた表示の行ごとの色
  private splitPaint: Map<number, Paint> | null = null; // 分けた表示の行ごとの色。使うときに決める

  constructor(
    private readonly data: Territories,
    renderer: THREE.WebGLRenderer,
  ) {
    this.sheets = { merged: new Sheet(renderer), split: new Sheet(renderer) };
  }

  texture(view: TerritoryView): THREE.Texture {
    return this.sheets[view].texture;
  }

  // 見る年を決める。前の年と同じ顔ぶれなら何もしない。画像は prepare で焼く
  setYear(year: number): void {
    const groups = this.data.groupsAt(year);
    const key = `${groups.merged.join(',')}|${groups.split.join(',')}`;
    if (key === this.yearKey) return;
    this.yearKey = key;
    this.groups = groups;
    this.splitPaint = null;
    // 色相は、まとめた表示の国どうしで隣と離す。分けた表示は、属する全体の色相の濃淡にする
    const shapes = new Map(groups.merged.map((index) => [index, this.data.shape(index)]));
    const hues = assignHues(groups.merged, findNeighbours(shapes), (index) => this.data.records[index].e, this.hues);
    this.topPaint = new Map(
      groups.merged.map((index) => {
        const entity = this.data.records[index].e;
        return [index, { hue: hues.get(index)!, saturation: 48 + (entity % 3) * 6, lightness: 54 + (entity % 2) * 5 }];
      }),
    );
  }

  // view の画像が今の年のものになっているようにする。焼き直したら true
  prepare(view: TerritoryView): boolean {
    const sheet = this.sheets[view];
    if (sheet.bakedKey === this.yearKey) return false;
    sheet.bakedKey = this.yearKey;
    const paints = view === 'merged' ? this.topPaint : this.paintSplit();
    const context = sheet.context;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.lineJoin = 'round';
    context.lineWidth = BORDER_WIDTH;
    for (const index of this.groups[view]) {
      const paint = paints.get(index)!;
      const path = new Path2D();
      for (const polygon of this.data.shape(index)) for (const ring of polygon) addRing(path, ring);
      context.globalAlpha = FILL_ALPHA;
      context.fillStyle = css(paint);
      context.fill(path, 'evenodd');
      context.globalAlpha = 1;
      context.strokeStyle = css(paint, 30);
      context.stroke(path);
    }
    sheet.texture.needsUpdate = true;
    return true;
  }

  private paintSplit(): Map<number, Paint> {
    if (this.splitPaint) return this.splitPaint;
    const { split, owner } = this.groups;
    const members = split.filter((index) => owner.has(index));
    const shapes = new Map(members.map((index) => [index, this.data.shape(index)]));
    // 濃淡は、同じ全体に属する隣どうしで変える
    const neighbours = findNeighbours(shapes);
    for (const [index, others] of neighbours) {
      for (const other of others) if (owner.get(other) !== owner.get(index)) others.delete(other);
    }
    const shades = assignShades(members, neighbours, SHADES.length);
    this.splitPaint = new Map(
      split.map((index) => {
        const top = owner.get(index);
        if (top === undefined) return [index, this.topPaint.get(index)!];
        const base = this.topPaint.get(top)!;
        const [hueShift, lightShift] = SHADES[shades.get(index) ?? 0];
        return [index, { hue: base.hue + hueShift, saturation: base.saturation, lightness: base.lightness + lightShift }];
      }),
    );
    return this.splitPaint;
  }

  // 今の年の国名と、名前を置く位置。広い国から順。同じ国の行が複数あるときは、広いほうだけ
  names(view: TerritoryView): TerritoryName[] {
    const seen = new Set<number>();
    const names: TerritoryName[] = [];
    for (const index of this.groups[view]) {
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
