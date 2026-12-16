// 領土のデータ (assets/history。scripts/build-territories.py が作る) を、年で引けるようにする。DOM に依存しない
export interface TerritoryEntity {
  name: string; // 元の英語名
  ja: string | null;
  wikidata: string | null;
  wikipedia: string | null;
  jaWikipedia: string | null;
  relation?: boolean; // 国どうしの関係 (同盟、従属など)。領土としては描かない
  composite?: boolean; // 複数の国をまとめた全体 (イギリス帝国の全体など)。構成する国と重なるので、今は描かない
}

export interface TerritoryRecord {
  e: number; // entities の番号
  from: number; // その形だった最初の年 (紀元前は負)
  to: number; // 最後の年
  area: number; // km²
  parts: number[][]; // 多角形ごとの、輪ごとの頂点の数。輪の 1 つ目が外周
  components?: number[];
  memberOf?: number[];
}

export interface TerritoryDocument {
  version: number;
  unitsPerDegree: number;
  entities: TerritoryEntity[];
  records: TerritoryRecord[];
}

// その年の国の行を、まとめた表示と分けた表示のそれぞれで描く順 (広い順) に並べたもの
export interface YearGroups {
  merged: number[]; // まとめた全体と、どこにも属さない国
  split: number[]; // 構成する国と、どこにも属さない国 (構成する国が 1 つも載っていない全体は、全体のまま)
  owner: Map<number, number>; // 構成する国の行 → それが属する (一番外側の) 全体の行
}

export class Territories {
  readonly entities: readonly TerritoryEntity[];
  readonly records: readonly TerritoryRecord[];
  readonly firstYear: number;
  readonly lastYear: number;
  private readonly offsets: Int32Array; // 行ごとの、頂点の並びの中での始まり (頂点の数で数える)
  private readonly scale: number;
  private readonly points: Int16Array;

  constructor(document: TerritoryDocument, points: Int16Array) {
    this.points = points;
    this.entities = document.entities;
    this.records = document.records;
    this.scale = 1 / document.unitsPerDegree;
    this.offsets = new Int32Array(this.records.length + 1);
    let first = Infinity;
    let last = -Infinity;
    this.records.forEach((record, index) => {
      let count = 0;
      for (const part of record.parts) for (const ring of part) count += ring;
      this.offsets[index + 1] = this.offsets[index] + count;
      first = Math.min(first, record.from);
      last = Math.max(last, record.to);
    });
    if (this.offsets[this.records.length] * 2 !== points.length) throw new Error('領土のデータの頂点の数が合いません');
    this.firstYear = first;
    this.lastYear = last;
  }

  // その年の国の行の番号。広い国から順に並べる (描くときに、狭い国が上になる)。国どうしの関係と、まとめた全体は含めない
  activeAt(year: number): number[] {
    const active: number[] = [];
    for (let index = 0; index < this.records.length; index++) {
      const record = this.records[index];
      if (record.from > year) break; // from の順に並んでいる
      const entity = this.entities[record.e];
      if (record.to >= year && !entity.relation && !entity.composite) active.push(index);
    }
    return active.sort((a, b) => this.records[b].area - this.records[a].area || a - b);
  }

  // その年の国を、まとめた表示と分けた表示に分ける。国どうしの関係は含めない。
  // 全体が別の全体に属しているときは、一番外側の全体にまとめる
  groupsAt(year: number): YearGroups {
    const active: number[] = [];
    const wholes = new Map<number, number>(); // 全体の entities の番号 → その年の行
    for (let index = 0; index < this.records.length; index++) {
      const record = this.records[index];
      if (record.from > year) break;
      const entity = this.entities[record.e];
      if (record.to < year || entity.relation) continue;
      active.push(index);
      if (entity.composite) wholes.set(record.e, index);
    }
    // その行が属する、その年にある全体の行。なければ -1
    const parent = (index: number): number => {
      for (const entity of this.records[index].memberOf ?? []) {
        const row = wholes.get(entity);
        if (row !== undefined && row !== index) return row;
      }
      return -1;
    };
    const root = (index: number): number => {
      let at = index;
      for (let depth = 0; depth < 8; depth++) {
        const up = parent(at);
        if (up < 0) break;
        at = up;
      }
      return at;
    };
    const groups: YearGroups = { merged: [], split: [], owner: new Map() };
    const filled = new Set<number>(); // 構成する国が載っている全体
    for (const index of active) {
      const top = root(index);
      if (top === index) groups.merged.push(index);
      if (this.entities[this.records[index].e].composite) continue;
      groups.split.push(index);
      if (top !== index) {
        groups.owner.set(index, top);
        filled.add(top);
      }
    }
    for (const index of groups.merged) {
      if (this.entities[this.records[index].e].composite && !filled.has(index)) groups.split.push(index);
    }
    const byArea = (a: number, b: number): number => this.records[b].area - this.records[a].area || a - b;
    groups.merged.sort(byArea);
    groups.split.sort(byArea);
    return groups;
  }

  // 行の形。多角形の並びで、多角形は輪 (経度, 緯度を交互に並べた配列。度) の並び。輪は閉じる点を持たない
  shape(index: number): number[][][] {
    let at = this.offsets[index] * 2;
    return this.records[index].parts.map((part) =>
      part.map((count) => {
        const ring = new Array<number>(count * 2);
        for (let i = 0; i < ring.length; i++) ring[i] = this.points[at + i] * this.scale;
        at += ring.length;
        return ring;
      }),
    );
  }

  name(index: number): string {
    const entity = this.entities[this.records[index].e];
    return entity.ja ?? entity.name;
  }
}
