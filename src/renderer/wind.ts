// 風場データ: cambecc/earth 互換の GFS JSON 形式を扱う。
// 等間隔緯度経度格子(北端から南へ、西端から東へ走査)を前提とする。

interface GfsHeader {
  parameterCategory: number;
  parameterNumber: number;
  nx: number;
  ny: number;
  lo1: number;
  la1: number;
  dx: number;
  dy: number;
  refTime?: string;
  forecastTime?: number;
}

interface GfsRecord {
  header: GfsHeader;
  data: number[];
}

export class WindField {
  readonly nx: number;
  readonly ny: number;
  readonly lo1: number;
  readonly la1: number;
  readonly dx: number;
  readonly dy: number;
  readonly refTime: string | null;
  readonly forecastTime: number | null; // 基準時刻からの予報時間 (hour)
  readonly uValues: Float32Array;
  readonly vValues: Float32Array;

  constructor(
    header: Pick<GfsHeader, 'nx' | 'ny' | 'lo1' | 'la1' | 'dx' | 'dy'>,
    uData: Float32Array,
    vData: Float32Array,
    refTime: string | null = null,
    forecastTime: number | null = null,
  ) {
    this.nx = header.nx;
    this.ny = header.ny;
    this.lo1 = header.lo1;
    this.la1 = header.la1;
    this.dx = header.dx;
    this.dy = header.dy;
    this.refTime = refTime;
    this.forecastTime = forecastTime;
    this.uValues = uData;
    this.vValues = vData;
  }

  static fromGfsJson(records: unknown): WindField | null {
    if (!Array.isArray(records)) return null;
    const recs = records as GfsRecord[];
    const uRec = recs.find(
      (r) => r.header?.parameterCategory === 2 && r.header?.parameterNumber === 2,
    );
    const vRec = recs.find(
      (r) => r.header?.parameterCategory === 2 && r.header?.parameterNumber === 3,
    );
    if (!uRec || !vRec) return null;
    const h = uRec.header;
    if (uRec.data.length !== h.nx * h.ny || vRec.data.length !== h.nx * h.ny) return null;
    return new WindField(
      h,
      Float32Array.from(uRec.data),
      Float32Array.from(vRec.data),
      h.refTime ?? null,
      h.forecastTime ?? null,
    );
  }
}
