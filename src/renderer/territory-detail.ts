// 寄ったときに領土を細かく描く範囲 (経緯度の窓) の決め方。DOM に依存しない。
// 世界全体の絵は 1 画素が約 10 km なので、寄るとぼやける。カメラの見ている辺りだけを同じ大きさの絵にもう 1 枚描き、
// 窓の中ではそちらを貼る (territory-layer.ts、earth.ts)。
// カメラが少し動くたびに描き直さないよう、窓の大きさは √2 倍刻み、中心は窓の 1/8 刻みにそろえる

export interface DetailWindow {
  lon0: number; // 西の端 (-180 以上 180 未満。東の端が 180 を超えることがある)
  lat0: number; // 南の端
  lonSpan: number; // 幅 (度)
  latSpan: number; // 高さ (度)
}

export const DETAIL_MAX_ALTITUDE = 1.0; // カメラの高さ (レンズの分を換算、地球の半径が 1) がこれより低いときに使う
const MIN_LAT_SPAN = 3; // 窓の高さの下限 (度)
const SPAN_PER_ALTITUDE = 83; // 高さ 1 あたりの窓の高さ (度)。画面に見える範囲の約 1.6 倍
const CENTRE_STEPS = 8; // 中心は、窓の大きさのこの分の 1 刻み

export function detailWindow(lon: number, lat: number, altitude: number): DetailWindow | null {
  if (!(altitude < DETAIL_MAX_ALTITUDE)) return null;
  const wanted = Math.max(MIN_LAT_SPAN, altitude * SPAN_PER_ALTITUDE);
  const latSpan = MIN_LAT_SPAN * 2 ** (Math.ceil(Math.log2(wanted / MIN_LAT_SPAN) * 2 - 1e-9) / 2);
  const latStep = latSpan / CENTRE_STEPS;
  const latCentre = Math.max(-90, Math.min(90, Math.round(lat / latStep) * latStep));
  // 絵は横が縦の 2 倍。緯度が高いほど経度 1 度が短いので、その分だけ幅を広げる
  const lonSpan = Math.min(360, (2 * latSpan) / Math.max(Math.cos((latCentre * Math.PI) / 180), 0.25));
  if (lonSpan >= 360) return { lon0: -180, lat0: latCentre - latSpan / 2, lonSpan: 360, latSpan };
  const lonStep = lonSpan / CENTRE_STEPS;
  const west = Math.round(lon / lonStep) * lonStep - lonSpan / 2;
  const lon0 = ((((west + 180) % 360) + 360) % 360) - 180;
  return { lon0, lat0: latCentre - latSpan / 2, lonSpan, latSpan };
}

export function sameWindow(a: DetailWindow | null, b: DetailWindow | null): boolean {
  if (!a || !b) return a === b;
  return a.lon0 === b.lon0 && a.lat0 === b.lat0 && a.lonSpan === b.lonSpan && a.latSpan === b.latSpan;
}
