// 領土の色の割り当て。隣り合う国の色が似ないようにする。DOM に依存しない
type Shape = number[][][]; // 多角形 → 輪 (経度, 緯度を交互に並べた配列)

const CELL_DEG = 1; // 隣り合うかを調べるマス目の大きさ (度)
const SAMPLE_DEG = 0.5; // 縁の線の上を、この間隔で調べる
const GOLDEN_ANGLE = 137.508;
export const MIN_HUE_GAP = 60; // 隣の国とは、色相をこれ以上離す (度)
const HUE_TRIES = 16;

// 縁の線が同じマスか隣のマスを通る国どうしを、隣り合う国とする
export function findNeighbours(shapes: ReadonlyMap<number, Shape>): Map<number, Set<number>> {
  const cells = new Map<number, number[]>(); // マス → そこを縁が通る国
  const columns = Math.round(360 / CELL_DEG);
  const mark = (key: number, lon: number, lat: number): void => {
    const column = ((Math.floor((lon + 180) / CELL_DEG) % columns) + columns) % columns;
    const cell = Math.floor((lat + 90) / CELL_DEG) * columns + column;
    const list = cells.get(cell);
    if (!list) cells.set(cell, [key]);
    else if (list[list.length - 1] !== key && !list.includes(key)) list.push(key);
  };
  for (const [key, shape] of shapes) {
    for (const polygon of shape) {
      for (const ring of polygon) {
        for (let i = 0; i < ring.length; i += 2) {
          const j = (i + 2) % ring.length;
          let dLon = ring[j] - ring[i];
          if (dLon > 180) dLon -= 360;
          else if (dLon < -180) dLon += 360;
          const dLat = ring[j + 1] - ring[i + 1];
          const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dLon), Math.abs(dLat)) / SAMPLE_DEG));
          for (let step = 0; step < steps; step++) mark(key, ring[i] + (dLon * step) / steps, ring[i + 1] + (dLat * step) / steps);
        }
      }
    }
  }
  const neighbours = new Map<number, Set<number>>();
  for (const key of shapes.keys()) neighbours.set(key, new Set());
  const rows = Math.round(180 / CELL_DEG) + 1;
  for (const [cell, list] of cells) {
    const row = Math.floor(cell / columns);
    const column = cell % columns;
    // 自分のマスと、右、下、右下、左下のマス (残りの向きは相手の側から調べる)
    for (const [dRow, dColumn] of [[0, 0], [0, 1], [1, 0], [1, 1], [1, -1]]) {
      if (row + dRow >= rows) continue;
      const other = dRow === 0 && dColumn === 0 ? list : cells.get((row + dRow) * columns + ((column + dColumn + columns) % columns));
      if (!other) continue;
      for (const a of list) {
        for (const b of other) {
          if (a === b) continue;
          neighbours.get(a)!.add(b);
          neighbours.get(b)!.add(a);
        }
      }
    }
  }
  return neighbours;
}

export function hueGap(a: number, b: number): number {
  const gap = Math.abs(a - b) % 360;
  return gap > 180 ? 360 - gap : gap;
}

// 国ごとの色相 (0〜360) を決める。order は決める順 (広い国から)。先に決まった隣の国と離れた色相を選ぶ。
// remembered は前に決めた色相で、隣とぶつからない限りそのまま使う (年を動かしても国の色が変わらないように)。
// identity は国を見分ける番号 (年が変わっても同じ)。決めた色相は remembered に書き戻す
export function assignHues(
  order: readonly number[],
  neighbours: ReadonlyMap<number, ReadonlySet<number>>,
  identity: (key: number) => number,
  remembered: Map<number, number>,
): Map<number, number> {
  const hues = new Map<number, number>();
  for (const key of order) {
    const id = identity(key);
    const taken: number[] = [];
    for (const other of neighbours.get(key) ?? []) {
      const hue = hues.get(other);
      if (hue !== undefined) taken.push(hue);
    }
    const room = (hue: number): number => taken.reduce((least, other) => Math.min(least, hueGap(hue, other)), 360);
    const first = remembered.get(id) ?? (id * GOLDEN_ANGLE) % 360;
    let best = first;
    let bestRoom = room(first);
    for (let attempt = 1; attempt < HUE_TRIES && bestRoom < MIN_HUE_GAP; attempt++) {
      const candidate = (first + attempt * GOLDEN_ANGLE) % 360;
      const candidateRoom = room(candidate);
      if (candidateRoom > bestRoom) {
        best = candidate;
        bestRoom = candidateRoom;
      }
    }
    hues.set(key, best);
    remembered.set(id, best);
  }
  return hues;
}

// 同じ全体に属する国の、色の濃淡の番号 (0 〜 count-1)。隣り合う国が同じ番号にならないようにする
export function assignShades(
  order: readonly number[],
  neighbours: ReadonlyMap<number, ReadonlySet<number>>,
  count: number,
): Map<number, number> {
  const shades = new Map<number, number>();
  order.forEach((key, position) => {
    const taken = new Set<number>();
    for (const other of neighbours.get(key) ?? []) {
      const shade = shades.get(other);
      if (shade !== undefined) taken.add(shade);
    }
    let shade = position % count;
    for (let attempt = 0; attempt < count && taken.has(shade); attempt++) shade = (shade + 1) % count;
    shades.set(key, shade);
  });
  return shades;
}

// 割り当てに使う色相 (0〜360) を、画面に出す HSL の色相に直す。HSL は緑と、青から紫のあたりで色の見分けがつきにくいので、
// そこを狭く、赤から黄と水色のあたりを広く取る。[割り当ての色相, HSL の色相]
const HUE_WARP: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [50, 28],
  [100, 52],
  [150, 95],
  [195, 150],
  [240, 190],
  [285, 225],
  [320, 275],
  [345, 315],
  [360, 360],
];

export function displayHue(hue: number): number {
  const h = ((hue % 360) + 360) % 360;
  for (let i = 1; i < HUE_WARP.length; i++) {
    const [h0, d0] = HUE_WARP[i - 1];
    const [h1, d1] = HUE_WARP[i];
    if (h <= h1) return d0 + ((h - h0) / (h1 - h0)) * (d1 - d0);
  }
  return 0;
}

// HSL (色相は度、彩度と明るさは 0〜1) を、0〜1 の RGB にする
export function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 30;
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number): number => {
    const k = (n + h) % 12;
    return lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}
