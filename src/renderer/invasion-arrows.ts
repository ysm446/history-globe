// 攻め込んだ国から戦いの場所へ伸ばす矢印。どの国がどこから攻め込んだかは assets/history/invasions.json
// (scripts/build-invasions.py が、戦いの場所、領土、交戦した勢力から求めた推定)。DOM に依存しない
import type { HistoryEvent } from './history-events.ts';
import type { HighlightSpec } from './highlights';
import type { HighlightAdder } from './timed-highlights.ts';

// [攻め込んだ国 (entities の番号), 根元の緯度, 根元の経度, 土地の持ち主 (entities の番号)]
export type InvasionRow = [number, number, number, number];
export type InvasionData = Record<string, InvasionRow[]>;

export interface InvasionArrow {
  key: string; // 戦いの Wikidata の ID と、攻め込んだ国
  points: [number, number][]; // [緯度, 経度] の並び。根元から戦いの場所まで
}

export const INVASION_COLOR = '#ff5a48';
const MAX_ARROWS = 24; // 一度に出す矢印の数
const STEP_DEGREES = 8; // 長い矢印は、大円に沿ってこの角度ごとに点を足す (経緯度でまっすぐ結ぶと、高緯度で遠回りに見える)
const RADIANS = Math.PI / 180;
const REVEAL_SECONDS = 2; // 矢印が伸び終えるまでの時間 (年が止まっているとき)
const REVEAL_MIN_SECONDS = 0.25;
const REVEAL_SHARE = 0.5; // 年送りの間は、戦いが出ている時間のこの割合で伸び終える

// 矢印が伸び終えるまでの時間 (秒)。年送りの間は、戦いが出ている時間 (shownYears 年分) に合わせて短くする。
// yearsPerSecond は年の進む速さ (止まっているときは 0)
export function revealSeconds(yearsPerSecond: number, shownYears: number): number {
  if (!(yearsPerSecond > 0)) return REVEAL_SECONDS;
  return Math.min(REVEAL_SECONDS, Math.max(REVEAL_MIN_SECONDS, (shownYears / yearsPerSecond) * REVEAL_SHARE));
}

// 2 点を大円に沿って結ぶ点の並び ([緯度, 経度])。両端を含む
export function greatCircle(from: [number, number], to: [number, number], stepDegrees = STEP_DEGREES): [number, number][] {
  const vector = ([lat, lon]: [number, number]): [number, number, number] => [
    Math.cos(lat * RADIANS) * Math.cos(lon * RADIANS),
    Math.cos(lat * RADIANS) * Math.sin(lon * RADIANS),
    Math.sin(lat * RADIANS),
  ];
  const a = vector(from);
  const b = vector(to);
  const angle = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const steps = Math.ceil(angle / RADIANS / stepDegrees);
  if (steps <= 1 || Math.sin(angle) < 1e-6) return [from, to];
  const points: [number, number][] = [from];
  for (let step = 1; step < steps; step++) {
    const t = step / steps;
    const ka = Math.sin((1 - t) * angle) / Math.sin(angle);
    const kb = Math.sin(t * angle) / Math.sin(angle);
    const [x, y, z] = [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
    points.push([Math.atan2(z, Math.hypot(x, y)) / RADIANS, Math.atan2(y, x) / RADIANS]);
  }
  points.push(to);
  return points;
}

// 出す矢印。events は優先する順 (記事の多い順) に渡し、記事の数が minLinks に届かない戦いは除く
export function invasionArrows(events: readonly HistoryEvent[], data: InvasionData, minLinks = 0, limit = MAX_ARROWS): InvasionArrow[] {
  const arrows: InvasionArrow[] = [];
  for (const event of events) {
    if (event.links < minLinks) continue;
    for (const [entity, lat, lon] of data[event.id] ?? []) {
      if (arrows.length >= limit) return arrows;
      arrows.push({ key: `${event.id}:${entity}`, points: greatCircle([lat, lon], [event.lat, event.lon]) });
    }
  }
  return arrows;
}

// 戦いの札に出す「攻め込んだ国 → 土地の持ち主」。持ち主が同じものはまとめる
export function invasionFact(rows: readonly InvasionRow[] | undefined, nameOf: (entity: number) => string): string | null {
  if (!rows || rows.length === 0) return null;
  const byOwner = new Map<number, string[]>();
  for (const [entity, , , owner] of rows) {
    const list = byOwner.get(owner) ?? [];
    list.push(nameOf(entity));
    byOwner.set(owner, list);
  }
  return [...byOwner].map(([owner, names]) => `${names.join('、')} → ${nameOf(owner)}`).join(' / ');
}

interface Shown {
  wanted: boolean;
  handle: { remove(): void } | null;
}

// 矢印を、ハイライト (highlights.ts) として出し入れする。同じ矢印は出したままにし、要らなくなったものだけを消す
export class InvasionArrows {
  private readonly shown = new Map<string, Shown>();
  private readonly adder: HighlightAdder;

  constructor(adder: HighlightAdder) {
    this.adder = adder;
  }

  get count(): number {
    return this.shown.size;
  }

  // reveal は、新しく出す矢印が伸び終えるまでの時間 (秒)
  set(arrows: readonly InvasionArrow[], reveal = REVEAL_SECONDS): void {
    const keep = new Set(arrows.map((arrow) => arrow.key));
    for (const [key, entry] of this.shown) {
      if (keep.has(key)) continue;
      entry.wanted = false;
      entry.handle?.remove();
      this.shown.delete(key);
    }
    for (const arrow of arrows) {
      if (this.shown.has(arrow.key)) continue;
      const entry: Shown = { wanted: true, handle: null };
      this.shown.set(arrow.key, entry);
      const spec: HighlightSpec = { type: 'arrow', points: arrow.points, color: INVASION_COLOR, fade: true, countries: false, reveal };
      void this.adder
        .add(spec)
        .catch(() => null)
        .then((handle) => {
          // 作るのを待つ間に要らなくなっていたら、すぐに消す
          if (!entry.wanted) handle?.remove();
          else entry.handle = handle;
        });
    }
  }

  // ハイライトがまとめて消されたあと (ツアーの場面の切り替えなど) に呼ぶ。覚えている分を忘れ、次の set で出し直す
  forget(): void {
    for (const entry of this.shown.values()) entry.wanted = false;
    this.shown.clear();
  }

  clear(): void {
    this.set([]);
  }
}
