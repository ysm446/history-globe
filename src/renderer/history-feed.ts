// 年を進めたときに「いま起きたこと」として知らせる出来事 (戦い、国の成立と滅亡) の選び方。DOM に依存しない。
// 19 世紀の再生では 1 秒に数十の戦いを通り過ぎるので、間を空けて、その間に溜まったうちで一番大きなものだけを知らせる

export type FeedKind = 'battle' | 'rise' | 'fall' | 'war' | 'peace';

export interface FeedItem {
  key: string; // 同じ出来事を二度知らせないための名前
  kind: FeedKind;
  year: number;
  name: string;
  score: number; // 大きいほど優先する。戦いは記事の数、成立と滅亡は国の広さから決める
  lat?: number; // 戦いの場所。成立と滅亡は record、開戦は entities の形から知らせるときに求める
  lon?: number;
  record?: number;
  entities?: readonly number[];
}

// 年が少しだけ先へ進んだか (再生、1 年送り、スライダーを少し動かしたとき)。大きく飛んだときと戻ったときは知らせない
const MAX_STEP_YEARS = 60;
export function steppedForward(previous: number | null, next: number | null): boolean {
  return previous !== null && next !== null && next > previous && next - previous <= MAX_STEP_YEARS;
}

// 国の広さ (km²) を、戦いの記事の数と比べられる点数にする。小さな国 (0) は知らせない
const AREA_SCORES: ReadonlyArray<readonly [number, number]> = [
  [3_000_000, 90],
  [1_000_000, 60],
  [400_000, 40],
  [100_000, 22],
  [20_000, 10],
];
export function areaScore(area: number): number {
  return AREA_SCORES.find(([floor]) => area >= floor)?.[1] ?? 0;
}

export const FEED_INTERVAL_MS = 450; // 知らせる間隔
const STALE_MS = 1200; // これより前に溜まったものは、もう知らせない
const REMEMBER = 200; // 知らせた出来事を覚えておく数

export class FeedQueue {
  private waiting: { item: FeedItem; at: number }[] = [];
  private lastPop = -Infinity;
  private readonly told: string[] = [];

  push(items: readonly FeedItem[], now: number): void {
    for (const item of items) {
      if (item.score <= 0 || this.told.includes(item.key) || this.waiting.some((entry) => entry.item.key === item.key)) continue;
      this.waiting.push({ item, at: now });
    }
  }

  // 知らせる出来事。まだ間が空いていないか、溜まっていなければ null
  pop(now: number): FeedItem | null {
    if (now - this.lastPop < FEED_INTERVAL_MS) return null;
    this.waiting = this.waiting.filter((entry) => now - entry.at <= STALE_MS);
    if (this.waiting.length === 0) return null;
    let best = 0;
    for (let i = 1; i < this.waiting.length; i++) {
      if (this.waiting[i].item.score > this.waiting[best].item.score) best = i;
    }
    const [{ item }] = this.waiting.splice(best, 1);
    this.lastPop = now;
    this.told.push(item.key);
    if (this.told.length > REMEMBER) this.told.shift();
    return item;
  }

  // 年を大きく動かしたとき。溜まっていたものを捨て、同じ出来事をまた知らせられるようにする
  clear(): void {
    this.waiting = [];
    this.told.length = 0;
  }
}
