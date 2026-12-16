// 出来事 (戦い) のデータ。assets/history/events.json (scripts/build-events.py が Wikidata から作る)。DOM に依存しない
import { yearsPerPosition } from './year-scale.ts';

// [年, 緯度, 経度, 記事の数, 名前, Wikidata の ID]。年の順に並んでいる
export type EventRow = [number, number, number, number, string, string];

// [始まった年, 終わった年, 記事の数, 名前, Wikidata の ID, 参加した国の Wikidata の ID]。終わりが分からないものは始まりと同じ年
export type WarRow = [number, number, number, string, string, string[]];

export interface EventDocument {
  events: EventRow[];
  wars?: WarRow[];
}

// 戦いと戦争の説明 (assets/history/event-info.json。scripts/build-event-info.py が作る)。どれも、ないことがある
export interface EventInfo {
  summary?: string; // 日本語版 Wikipedia の記事の冒頭
  wiki?: string;
  desc?: string; // Wikidata の短い説明
  places?: string[]; // 場所
  parts?: string[]; // 属する戦争など
  sides?: string[]; // 参加した勢力 (Wikidata。どちらの側かは分からない)
  groups?: string[][]; // 交戦した勢力を、側ごとに分けたもの (日本語版 Wikipedia の記事の情報欄)
  result?: string; // 結果
  // 側ごとの指揮官、兵力、損害 (同じ情報欄から。側の番号の順で、書かれていない側は空)
  commanders?: string[][];
  strength?: string[];
  casualties?: string[];
}

// 札に並べる、交戦した勢力と結果。側ごとに分かれていれば「陣営 1」「陣営 2」…、なければまとめて 1 行。
// 指揮官、兵力、損害があれば、側ごとに陣営のすぐ下に並べる
export function sideFacts(info: EventInfo | undefined, together: string): [string, string][] {
  const facts: [string, string][] = [];
  if (!info?.groups && info?.sides) facts.push([together, info.sides.join('、')]);
  const count = Math.max(info?.groups?.length ?? 0, info?.commanders?.length ?? 0, info?.strength?.length ?? 0, info?.casualties?.length ?? 0);
  for (let index = 0; index < count; index++) {
    const number = index + 1;
    if (info?.groups?.[index]) facts.push([`陣営 ${number}`, info.groups[index].join('、')]);
    if (info?.commanders?.[index]?.length) facts.push([`指揮官 ${number}`, info.commanders[index].join('、')]);
    if (info?.strength?.[index]) facts.push([`兵力 ${number}`, info.strength[index]]);
    if (info?.casualties?.[index]) facts.push([`損害 ${number}`, info.casualties[index]]);
  }
  if (info?.result) facts.push(['結果', info.result]);
  return facts;
}

export interface War {
  id: string;
  name: string;
  start: number;
  end: number;
  links: number;
  entities: number[]; // 参加した国 (領土のデータの entities の番号)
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

  // Wikidata の ID から戦いを引く
  byId(id: string): HistoryEvent | null {
    return this.events.find((event) => event.id === id) ?? null;
  }

  // 年が after より後で、until 以下の出来事 (年の順)
  between(after: number, until: number): HistoryEvent[] {
    return this.events.filter((event) => event.year > after && event.year <= until);
  }

  // year の before 年前から after 年後までの出来事。記事の多い順に limit 個まで
  near(year: number, limit: number, before = eventWindow(year), after = before): HistoryEvent[] {
    let low = 0;
    let high = this.events.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.events[middle].year < year - before) low = middle + 1;
      else high = middle;
    }
    const found: HistoryEvent[] = [];
    for (let i = low; i < this.events.length && this.events[i].year <= year + after; i++) found.push(this.events[i]);
    return found.sort((a, b) => b.links - a.links || a.year - b.year).slice(0, limit);
  }
}

// 何百年も続いた一連の戦い (レコンキスタなど) は、その間ずっと戦争中とはしない
const MAX_WAR_YEARS = 130;

// 戦争と、参加した国。国は Wikidata の ID で領土のデータの国につなぐ。どちらの側だったかは分からない
export class HistoryWars {
  private readonly wars: War[];

  constructor(document: EventDocument, entities: ReadonlyArray<{ wikidata: string | null; relation?: boolean }>) {
    const byId = new Map<string, number[]>();
    entities.forEach((entity, index) => {
      if (!entity.wikidata || entity.relation) return;
      const list = byId.get(entity.wikidata);
      if (list) list.push(index);
      else byId.set(entity.wikidata, [index]);
    });
    this.wars = (document.wars ?? [])
      .map(([start, end, links, name, id, participants]) => ({ id, name, start, end, links, entities: participants.flatMap((qid) => byId.get(qid) ?? []) }))
      .filter((war) => war.end - war.start <= MAX_WAR_YEARS)
      .sort((a, b) => a.start - b.start);
  }

  get count(): number {
    return this.wars.length;
  }

  // Wikidata の ID から戦争を引く
  byId(id: string): War | null {
    return this.wars.find((war) => war.id === id) ?? null;
  }

  // その年に戦争中の国 (entities の番号) と、その戦争の名前。複数あるときは記事の多い戦争
  atWar(year: number): Map<number, string> {
    return new Map([...this.warsAt(year)].map(([entity, war]) => [entity, war.name]));
  }

  // その年に戦争中の国 (entities の番号) と、その戦争。複数あるときは記事の多い戦争
  warsAt(year: number): Map<number, War> {
    const best = new Map<number, War>();
    for (const war of this.wars) {
      if (war.start > year) break;
      if (war.end < year) continue;
      for (const entity of war.entities) {
        const current = best.get(entity);
        if (!current || war.links > current.links) best.set(entity, war);
      }
    }
    return best;
  }

  // after より後、until までに始まった戦争
  started(after: number, until: number): War[] {
    return this.wars.filter((war) => war.start > after && war.start <= until);
  }

  // after より後、until までに終わった戦争 (終わりの年が分かるものだけ)
  ended(after: number, until: number): War[] {
    return this.wars.filter((war) => war.end > war.start && war.end > after && war.end <= until);
  }
}

// 開戦した年に参加していた国の領土の行 (広い順に limit 件まで)。同じ国は一番広い行にまとめる
export function warRecordsAt(
  records: ReadonlyArray<{ e: number; from: number; to: number; area: number }>,
  entities: ReadonlyArray<{ relation?: boolean }>,
  participants: readonly number[],
  year: number,
  limit = 3,
): number[] {
  const wanted = new Set(participants.filter((entity) => !entities[entity]?.relation));
  if (wanted.size === 0) return [];
  const pick = (slack: number, skip: ReadonlySet<number>): Map<number, number> => {
    const best = new Map<number, number>();
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (record.from > year + slack) break;
      if (record.to < year - slack || !wanted.has(record.e) || skip.has(record.e)) continue;
      const current = best.get(record.e);
      if (current === undefined || record.area > records[current].area) best.set(record.e, index);
    }
    return best;
  };
  const chosen = pick(0, new Set());
  if (chosen.size < wanted.size) {
    // 独立戦争などで国の成立年と開戦年が 1〜2 年ずれていても拾えるようにする
    for (const [entity, index] of pick(2, new Set(chosen.keys()))) chosen.set(entity, index);
  }
  return [...chosen.values()].sort((a, b) => records[b].area - records[a].area || a - b).slice(0, limit);
}
