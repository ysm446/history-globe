// 出来事 (戦い) のデータ。assets/history/events.json (scripts/build-events.py が Wikidata から作る)。DOM に依存しない
import { yearsPerPosition } from './year-scale.ts';

// [年, 緯度, 経度, 記事の数, 名前, Wikidata の ID]。年の順に並んでいる
export type EventRow = [number, number, number, number, string, string];

export interface EventDocument {
  events: EventRow[];
}

export interface HistoryEvent {
  id: string;
  name: string;
  year: number;
  lat: number;
  lon: number;
  links: number; // Wikipedia などの記事の数。多いほど優先して出す
}

// 見ている年の前後、何年までの出来事を出すか。スライダーの上の幅をほぼ一定にするので、古い時代ほど広い
// (紀元前 1000 年より前は 36 年、紀元後 1000 年ごろは 7 年、19 世紀以降は 1 年)
const WINDOW_POSITION = 0.0015;
export function eventWindow(year: number): number {
  return Math.max(1, Math.floor(yearsPerPosition(year) * WINDOW_POSITION));
}

// カメラの高さ (レンズの分を換算、地球の半径が 1) ごとの、出す出来事の記事の数の下限。上から順に、この高さ以上なら
const LINKS_BY_ALTITUDE: ReadonlyArray<readonly [number, number]> = [
  [1.4, 30],
  [0.6, 15],
  [0.3, 8],
  [0, 0],
];
export function minLinksAt(altitude: number): number {
  return LINKS_BY_ALTITUDE.find(([floor]) => altitude >= floor)?.[1] ?? 0;
}

export class HistoryEvents {
  private readonly events: HistoryEvent[];

  constructor(document: EventDocument) {
    this.events = document.events
      .map(([year, lat, lon, links, name, id]) => ({ id, name, year, lat, lon, links }))
      .sort((a, b) => a.year - b.year);
  }

  get count(): number {
    return this.events.length;
  }

  // year の前後 window 年の出来事。記事の多い順に limit 個まで
  near(year: number, limit: number, window = eventWindow(year)): HistoryEvent[] {
    let low = 0;
    let high = this.events.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.events[middle].year < year - window) low = middle + 1;
      else high = middle;
    }
    const found: HistoryEvent[] = [];
    for (let i = low; i < this.events.length && this.events[i].year <= year + window; i++) found.push(this.events[i]);
    return found.sort((a, b) => b.links - a.links || a.year - b.year).slice(0, limit);
  }
}
