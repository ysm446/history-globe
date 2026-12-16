// 年に連動するハイライト。years (始まりと終わりの年) を付けた矢印や範囲を覚えておき、
// 年のスライダーがその間にある間だけ出す。年送りやツアーの場面で年が進むと、順に現れて消える
import type { HighlightSpec } from './highlights';

export function inYears(years: readonly [number, number], year: number): boolean {
  return year >= Math.min(years[0], years[1]) && year <= Math.max(years[0], years[1]);
}

// ハイライトを 1 つ足し、あとでそれだけを消せるもの (highlights.ts の Highlights)
export interface HighlightAdder {
  add(spec: HighlightSpec): Promise<{ remove(): void } | null>;
}

interface Entry {
  spec: HighlightSpec;
  years: readonly [number, number];
  wanted: boolean;
  loading: boolean;
  shown: { remove(): void } | null;
}

export class TimedHighlights {
  private entries: Entry[] = [];
  private year: number;
  private readonly adder: HighlightAdder;

  constructor(adder: HighlightAdder, year: number) {
    this.adder = adder;
    this.year = year;
  }

  get count(): number {
    return this.entries.length;
  }

  // years のないものは渡さない。今の年が間にあれば、すぐに出す
  add(spec: HighlightSpec): boolean {
    if (!spec.years) return false;
    const entry: Entry = { spec, years: spec.years, wanted: false, loading: false, shown: null };
    this.entries.push(entry);
    this.sync(entry);
    return entry.wanted;
  }

  setYear(year: number): void {
    if (year === this.year) return;
    this.year = year;
    for (const entry of this.entries) this.sync(entry);
  }

  clear(): void {
    for (const entry of this.entries) {
      entry.wanted = false;
      entry.shown?.remove();
      entry.shown = null;
    }
    this.entries = [];
  }

  // まだ出していないもののうち、座標で渡されたものの地点。カメラを寄せるときに、あとで現れる分も収める
  framePoints(): { lat: number; lon: number }[] {
    const out: { lat: number; lon: number }[] = [];
    for (const { spec, shown } of this.entries) {
      if (shown) continue;
      if (spec.type === 'line' || spec.type === 'arrow' || spec.type === 'polygon') {
        for (const [lat, lon] of spec.points) out.push({ lat, lon });
      } else if (spec.type === 'point' && spec.lat !== undefined && spec.lon !== undefined) {
        out.push({ lat: spec.lat, lon: spec.lon });
      }
    }
    return out;
  }

  private sync(entry: Entry): void {
    entry.wanted = inYears(entry.years, this.year);
    if (!entry.wanted) {
      entry.shown?.remove();
      entry.shown = null;
      return;
    }
    if (entry.shown || entry.loading) return;
    entry.loading = true;
    void this.adder
      .add(entry.spec)
      .catch(() => null)
      .then((shown) => {
        entry.loading = false;
        // 読み込みを待つ間に年が外れた、または消された
        if (!entry.wanted) shown?.remove();
        else entry.shown = shown;
      });
  }
}
