// 国の成立と滅亡。領土のデータの、国ごとの最初の年と最後の年から求める。DOM に依存しない
import type { Territories } from './territory-data.ts';

export interface LifeEvent {
  year: number; // 成立は最初に載る年、滅亡は載らなくなった最初の年
  kind: 'rise' | 'fall';
  entity: number; // entities の番号
  record: number; // 成立は最初の行、滅亡は最後の行
  area: number; // その国が一番広かったときの広さ (km²)
}

// 点が形 (多角形の並び。多角形は輪の並びで、1 つ目が外周) の内側にあるか。日付変更線をまたぐ形は考えない
export function pointInShape(lon: number, lat: number, polygons: number[][][]): boolean {
  const inRing = (ring: number[]): boolean => {
    let inside = false;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const xi = ring[i];
      const yi = ring[i + 1];
      const xj = ring[j];
      const yj = ring[j + 1];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return polygons.some((rings) => inRing(rings[0]) && !rings.slice(1).some(inRing));
}

// 形の中のおおよその点。一番頂点の多い外周の頂点の平均
function roughCentre(polygons: number[][][]): [number, number] {
  const outer = polygons.map((rings) => rings[0]).reduce((a, b) => (b.length > a.length ? b : a));
  let lon = 0;
  let lat = 0;
  for (let i = 0; i < outer.length; i += 2) {
    lon += outer[i];
    lat += outer[i + 1];
  }
  return [lon / (outer.length / 2), lat / (outer.length / 2)];
}

// 国ごとの、最初の行、最後の行、一番広かった行。国どうしの関係は含めない
export interface EntitySpan {
  first: number;
  last: number;
  peak: number;
  area: number; // 一番広かったときの広さ (km²)
}

export function entitySpans(data: Territories): Map<number, EntitySpan> {
  const spans = new Map<number, EntitySpan>();
  data.records.forEach((record, index) => {
    if (data.entities[record.e].relation) return;
    const span = spans.get(record.e);
    if (!span) {
      spans.set(record.e, { first: index, last: index, peak: index, area: record.area });
      return;
    }
    if (record.from < data.records[span.first].from) span.first = index;
    if (record.to > data.records[span.last].to) span.last = index;
    if (record.area > span.area) {
      span.area = record.area;
      span.peak = index;
    }
  });
  return spans;
}

// 年の順に並べた成立と滅亡。国どうしの関係は含めない。データの最初の年からある国の成立と、最後の年まである国の滅亡は出さない。
// 滅亡と同じころ (前後 1 年) に、同じ場所で別の国が成立しているときは、時代の区切りや王朝の交代なので、成立だけを出す
// (「日本(飛鳥時代)」が終わって「日本(奈良時代)」が始まる、など)
export function lifeEvents(data: Territories): LifeEvent[] {
  const spans = entitySpans(data);
  const rises: LifeEvent[] = [];
  const falls: LifeEvent[] = [];
  for (const [entity, span] of spans) {
    const from = data.records[span.first].from;
    const to = data.records[span.last].to;
    if (from > data.firstYear) rises.push({ year: from, kind: 'rise', entity, record: span.first, area: span.area });
    if (to < data.lastYear) falls.push({ year: to + 1, kind: 'fall', entity, record: span.last, area: span.area });
  }
  const risesByYear = new Map<number, LifeEvent[]>();
  for (const rise of rises) {
    const list = risesByYear.get(rise.year);
    if (list) list.push(rise);
    else risesByYear.set(rise.year, [rise]);
  }
  const kept = falls.filter((fall) => {
    const successors = [-1, 0, 1].flatMap((shift) => risesByYear.get(fall.year + shift) ?? []).filter((rise) => rise.entity !== fall.entity);
    if (successors.length === 0) return true;
    const [lon, lat] = roughCentre(data.shape(fall.record));
    return !successors.some((rise) => pointInShape(lon, lat, data.shape(rise.record)));
  });
  return [...rises, ...kept].sort((a, b) => a.year - b.year || b.area - a.area);
}

// 年が after より後で、until 以下のもの (年の順に並んだ配列から)
export function lifeEventsBetween(events: readonly LifeEvent[], after: number, until: number): LifeEvent[] {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (events[middle].year <= after) low = middle + 1;
    else high = middle;
  }
  const found: LifeEvent[] = [];
  for (let i = low; i < events.length && events[i].year <= until; i++) found.push(events[i]);
  return found;
}
