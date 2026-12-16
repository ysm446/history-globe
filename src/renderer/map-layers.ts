// 天気モードの雲と、雲を流すのに使う風の取得。データは、天気モードに入ったときに初めて取得する
import { el, formatDateTime } from './dom';
import { loadingStatus } from './loading-status';
import type { GlobeController } from './globe-view';
import { WindField } from './wind';

const LAYER_REFRESH_MS = 60 * 60_000; // 地図のデータの取得元は 3 時間刻みで、結果もキャッシュされる
const LAYER_CHECK_MS = 60_000; // 取得した時刻は起動時刻とずれるので、更新の間隔より細かく確かめる
const LAYER_RETRY_MS = 5 * 60_000; // 取得できなかったときは、次の更新を待たずに取り直す

interface LayerCaption {
  text: string;
  warn: boolean;
  failed?: boolean; // データを取得できなかった。少し待って取り直す
}

function validTimeLabel(refTime: string, forecastHours: number): string {
  return formatDateTime(new Date(new Date(refTime).getTime() + forecastHours * 3600_000));
}

// 雲を流すのに使う風を、雲と同じ時刻で取る。取れなければ雲は流れないだけなので、知らせは出さない。
// at は過去の時刻で、null は今。isCurrent が false なら新しい取得が始まっているので、結果を捨てる
async function loadFlowWind(setWind: (field: WindField) => void, at: Date | null, isCurrent: () => boolean): Promise<void> {
  try {
    const result = await window.weatherApi.getWind(at?.toISOString());
    if (!isCurrent() || result.source === 'unavailable') return;
    const field = WindField.fromGfsJson(result.records);
    if (field) setWind(field);
  } catch (err) {
    console.error('wind load failed', err);
  }
}

// at と isCurrent は loadFlowWind と同じ
async function loadClouds(
  setClouds: (nx: number, ny: number, data: Uint8Array) => void,
  at: Date | null,
  isCurrent: () => boolean,
): Promise<LayerCaption | null> {
  try {
    const result = await window.weatherApi.getClouds(at?.toISOString());
    if (!isCurrent()) return null;
    if (!result) return { text: at ? 'この時刻の雲を取得できず、前の表示のままです' : '雲データを取得できませんでした', warn: true, failed: true };
    setClouds(result.nx, result.ny, result.data);
    const label = validTimeLabel(result.validTime, 0);
    if (result.source === 'gfs') {
      return { text: `衛星画像を取得できず、NOAA GFS の予報 ${label} 時点を表示中`, warn: true };
    }
    return {
      text: `NOAA GMGSI と GFS を加工 ${label} 時点${result.stale ? '(取得できず前回のデータ)' : ''}`,
      warn: result.stale,
    };
  } catch (err) {
    console.error('cloud load failed', err);
    if (!isCurrent()) return null;
    return { text: at ? 'この時刻の雲を読み込めず、前の表示のままです' : '雲データを読み込めませんでした', warn: true, failed: true };
  }
}

type DataMode = Exclude<MapMode, 'normal'>;

export function initMapLayers(globe: Pick<GlobeController, 'setClouds' | 'setWind'>) {
  interface Layer {
    caption: LayerCaption | null;
    loadedAt: number;
    failed: boolean; // 最後の取得でデータを取れなかった
    loadedKey: string | null; // 読み込んだ時刻。今は 'now'、過去は時間の番号
    pendingKey: string | null;
    request: number;
    load: (at: Date | null, isCurrent: () => boolean) => Promise<LayerCaption | null>;
  }
  const newLayer = (load: Layer['load']): Layer => ({ caption: null, loadedAt: 0, failed: false, loadedKey: null, pendingKey: null, request: 0, load });
  const LAYER_NAMES: Record<DataMode, string> = { weather: '雲' };
  const layers: Record<DataMode, Layer> = {
    weather: newLayer((at, isCurrent) => {
      void loadFlowWind(globe.setWind, at, isCurrent);
      return loadClouds(globe.setClouds, at, isCurrent);
    }),
  };
  let mode: MapMode = 'normal';
  let viewAt: Date | null = null;

  // 出典と時刻は設定画面の「情報」に出す。画面の下には、取得できないときの知らせだけを出す
  function renderLayerInfo(): void {
    const cloudCaption = layers.weather.caption;
    if (cloudCaption) el('credit-clouds').textContent = cloudCaption.text;
    const info = el('layer-info');
    const caption = mode === 'normal' ? null : layers[mode].caption;
    // 取得中の知らせは下の中央の別の箱 (loading-status.ts) に出す
    const notice = mode !== 'normal' && caption !== null && caption.warn;
    // 知らせがなければ箱ごと出さない
    info.hidden = !notice;
    if (info.hidden) return;
    const source = el('layer-source');
    source.textContent = caption?.text ?? '';
    source.className = caption?.warn ? 'warn' : '';
  }

  async function loadLayer(target: MapMode): Promise<void> {
    if (target === 'normal') return;
    const layer = layers[target];
    const key = viewAt ? String(Math.round(viewAt.getTime() / 3600_000)) : 'now';
    // 過去のデータは変わらないので取り直さない。取得できなかったときは、過去の時刻でも間を空けて取り直す
    const age = Date.now() - layer.loadedAt;
    const fresh = layer.loadedKey === key && (layer.failed ? age < LAYER_RETRY_MS : viewAt !== null || age < LAYER_REFRESH_MS);
    if (fresh || layer.pendingKey === key) return;
    const request = ++layer.request;
    layer.pendingKey = key;
    if (layer.loadedKey !== key) { // 取得している間、前の時刻の説明を残さない
      layer.caption = null;
      renderLayerInfo();
    }
    // 過去の時刻を見ているときは、待っている理由が分かるよう時刻も添える
    const text = viewAt
      ? `${formatDateTime(viewAt)}の${LAYER_NAMES[target]}を取得しています…`
      : `${LAYER_NAMES[target]}の情報を取得しています…`;
    const caption = await loadingStatus().track(text, layer.load(viewAt, () => request === layer.request));
    if (request !== layer.request) return;
    layer.pendingKey = null;
    layer.caption = caption;
    layer.loadedKey = key;
    layer.loadedAt = Date.now();
    layer.failed = caption?.failed ?? false;
    renderLayerInfo();
  }

  window.setInterval(() => void loadLayer(mode), LAYER_CHECK_MS);

  return {
    show(next: MapMode): void {
      mode = next;
      renderLayerInfo();
      void loadLayer(next);
    },
    setTime(at: Date | null): void {
      viewAt = at;
      void loadLayer(mode);
    },
  };
}
