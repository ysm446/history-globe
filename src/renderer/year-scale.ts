// 年のスライダーの目盛り。現代に近いほど広く取る。DOM に依存しない
// [スライダーの位置 (0〜1), 年]。間は直線でつなぐ。最後の年はデータの最後の年に合わせて伸ばす
const ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, -3400],
  [0.1, -1000],
  [0.25, 0],
  [0.45, 1000],
  [0.62, 1500],
  [0.8, 1800],
  [1, 2024],
];

export const FIRST_YEAR = ANCHORS[0][1];
export const LAST_YEAR = ANCHORS[ANCHORS.length - 1][1];

// 年は整数。紀元 0 年はないが、データが 0 を紀元前 1 年の次の年として持つので、そのまま通す
export function yearAt(position: number): number {
  const p = Math.min(1, Math.max(0, position));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [p0, y0] = ANCHORS[i - 1];
    const [p1, y1] = ANCHORS[i];
    if (p <= p1) return Math.round(y0 + ((p - p0) / (p1 - p0)) * (y1 - y0));
  }
  return LAST_YEAR;
}

export function positionOf(year: number): number {
  const y = Math.min(LAST_YEAR, Math.max(FIRST_YEAR, year));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [p0, y0] = ANCHORS[i - 1];
    const [p1, y1] = ANCHORS[i];
    if (y <= y1) return p0 + ((y - y0) / (y1 - y0)) * (p1 - p0);
  }
  return 1;
}

// その年のあたりで、スライダーの端から端までの幅 (1) あたりに進む年の数
export function yearsPerPosition(year: number): number {
  for (let i = 1; i < ANCHORS.length; i++) {
    const [p0, y0] = ANCHORS[i - 1];
    const [p1, y1] = ANCHORS[i];
    if (year <= y1 || i === ANCHORS.length - 1) return (y1 - y0) / (p1 - p0);
  }
  return 0;
}

// 年送りの再生で、スライダーの端から端までにかける時間 (秒。速さが 1 倍のとき)。
// スライダーの上を一定の速さで進むので、古い時代ほど 1 秒に進む年が多い (紀元前は 1 秒に約 65 年、19 世紀以降は約 3 年)。
// はじめは 180 秒にしていたが、速すぎて出来事を追えなかったので倍にした
export const PLAY_SECONDS = 360;
export const PLAY_SPEEDS: readonly number[] = [1, 2, 4, 0.5];

// 再生で dt 秒たったあとのスライダーの位置 (0〜1)。右端で止まる
export function playedPosition(position: number, dt: number, speed: number): number {
  return Math.min(1, position + (dt * speed) / PLAY_SECONDS);
}

// 年を from から to へ、seconds 秒かけて一定の速さで進めるときの、elapsed 秒たった時点の年 (ツアーの場面で使う)
export function sweptYear(from: number, to: number, elapsed: number, seconds: number): number {
  const t = seconds > 0 ? Math.min(1, Math.max(0, elapsed / seconds)) : 1;
  return Math.round(from + (to - from) * t);
}

export function yearLabel(year: number): string {
  return year < 0 ? `紀元前${-year}年` : `${year}年`;
}

// 夜の街明かり (今の衛星写真) をどのくらい出すか (0〜1)。電灯が広まる前は出さず、現代へ向けて少しずつ明るくする
const LIGHTS_FROM = 1880;
const LIGHTS_FULL = 2000;
export function cityLightsAt(year: number): number {
  const t = Math.min(1, Math.max(0, (year - LIGHTS_FROM) / (LIGHTS_FULL - LIGHTS_FROM)));
  return t * t;
}

// スライダーの下に出す目盛りの年
export const TICK_YEARS: readonly number[] = [-3000, -1000, 0, 500, 1000, 1500, 1800, 1900, 2000];

export function tickLabel(year: number): string {
  return year < 0 ? `前${-year}` : String(year);
}
