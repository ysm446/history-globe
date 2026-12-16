// 雲のストックの 1 セット (src/main/cloud-stock.ts の CloudSetMeta)
interface CloudSetMeta {
  id: string;
  name: string;
  validTime: string; // 雲と風の時刻 (ISO 8601)
  nx: number;
  ny: number;
  createdAt: string;
  bundled: boolean; // アプリに同梱したセット。名前の変更と削除はできない
  hasWind: boolean;
}

interface CloudSet {
  meta: CloudSetMeta;
  data: Uint8Array; // 1 行目が北端、左端が経度 -180 度
  wind: unknown | null; // GFS の風。ないセットは流れない
}

type MapMode = 'normal' | 'weather';

type GlobeView = 'solar' | 'globe' | 'region';

type EarthTileLayer = 'day' | 'night' | 'water';

// 取得する画像の種類。day は地形の陰影あり、day-plain は陰影なし
type EarthTileSource = EarthTileLayer | 'day-plain';

type EarthTextureName = 'earth-day' | 'earth-night' | 'earth-water' | 'population';

interface WeatherLocation {
  name: string;
  admin1: string | null;
  country: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
}

type UiFont = 'noto-sans-jp' | 'yu-gothic-ui' | 'meiryo-ui' | 'biz-udp-gothic' | 'yu-mincho';
type PopulationStyle = 'heatmap' | 'dots' | 'dots_flat'; // 塗り、色と大きさの変わる点、色だけ変わる点
type CruiseMode = 'analog' | 'stepped'; // analog は押している間に速さが変わり、stepped は 1 回押すごとに 1 段変わる

interface GraphicsSettings {
  fps_limit: number; // 0 はモニターのリフレッシュレートに合わせる
  render_scale: number; // 描画解像度 (%)
  bloom: boolean;
  auto_exposure: boolean;
  exposure_compensation: number; // 露出補正 (EV。-2〜2)
  focal_length: number; // カメラの焦点距離。フルサイズ換算 (mm。14〜70。0.1 刻み)
  depth_of_field: boolean; // 被写界深度
  f_number: number; // レンズの F 値 (1.4〜22。1/3 段の値)。被写界深度のぼけの強さに効く
  globe_size: number; // 被写界深度で地球を見立てる地球儀の直径 (m。0.3〜32)
  show_fps: boolean;
  show_map_lines: boolean; // 海岸線と国境線 
  border_opacity: number; // 国境線の濃さの倍率。1 が既定 (0〜3)
  show_city_labels: boolean; // 地球儀の上の都市のラベル
  show_country_labels: boolean; // 地球儀の上の国名と国旗
  show_terrain_labels: boolean; // 地球儀の上の地形の名前 (山脈、砂漠など) と山の頂
  show_population: boolean; // 地表に重ねる人口の分布
  population_style: PopulationStyle; // 人口の分布の描き方
  show_planet_labels: boolean; // 惑星の点の横の名前
  show_constellations: boolean; // 星座の線
  star_twinkle: boolean; // 星の明るさをゆっくり揺らす
  star_brightness: number; // 星全体の明るさの倍率
  space_tint: number; // 背景の宇宙の青み。0 で真っ黒、1 が従来の濃さ (0〜1)
  cloud_shadow: number; // 雲の影の濃さ (0〜1)
  glint_strength: number; // 海の太陽の反射の強さ。1 が地球の写真に合わせた強さ (0〜3)
  region_bloom: number; // 地域ビューの光のにじみの強さ。地球ビューを 1 とした倍率 (0〜1)
  city_glow: number; // 街明かりのまわりの淡い光 (暈) の強さ。1 が既定 (0〜2)
  moonlight: boolean; // 夜側の雲と地表を、月の位置と満ち欠けに合わせて照らす
  region_detail: boolean; // 地域ビューで高解像度の画像を取得して使う
  region_relief: boolean; // 地域ビューの地表に、地形の陰影が焼き込まれた画像を使う
  terrain_shading: number; // 陰影のない画像のときに、太陽の向きで付ける地形の陰の強さ (高さの誇張の倍率。0〜4。0 で付けない)
  volume_clouds: boolean; // 近づいたときに雲を立体で描く
  cloud_resolution: number; // 立体の雲を描く解像度 (画面に対する %。50, 75, 100)
  cloud_edge_detail: number; // 立体の雲の縁の細かさ (0〜1)
  cloud_edge_sharpness: number; // 立体の雲の縁の鋭さ (0〜1)
  cloud_puffiness: number; // 立体の雲のかたまりの起伏。1 がもとの強さ (0〜2)
  cloud_flow: boolean; // 雲を風に沿って流す
  cloud_flow_speed: number; // 1 秒に、風で何時間分流すか (0.05〜1)
  cloud_flow_span: number; // 元の位置へ戻すまでに流す時間 (時間。1〜12)
  cloud_height: number; // 立体の雲の層の厚さの倍率。1 で上端が約 16km (0.5〜3)
  ui_font: UiFont; // 画面の文字のフォント
  cruise_mode: CruiseMode; // 地域ビューの巡航の操作
  cruise_bank: boolean; // 巡航モードで A/D で曲がるときに、曲がる向きへ画面を傾ける
  lens_flare: boolean; // 太陽が見えるときの、レンズの光の筋と画面のかぶり
  wireframe: boolean; // 動作確認用。地表のメッシュの上に黒い線を重ねる
  mcp_server: boolean; // Claude Code などからカメラやハイライトを動かす MCP サーバー (127.0.0.1 だけで待ち受け)
  // パネルを画面に出すか。開閉 (PanelSettings) とは別で、隠したパネルは見出しも出さない
  show_camera_panel: boolean;
  show_tour_panel: boolean;
  show_heading_tape: boolean; // 地域ビューで動いている間に出す上の方位テープ
  show_scale_bar: boolean; // 右下の縮尺のバー
  recording_fps: number; // 録画 (Ctrl+F12) の毎秒のコマ数 (30, 60)
  recording_cursor: boolean; // 録画にマウスポインタを入れる。オフのときは録画中のウィンドウでポインタを消す
  sfx_volume: number; // 出来事 (合戦、開戦、成立、滅亡) の効果音の音量 (0〜1。0 で鳴らさない)
}

interface PanelSettings {
  camera: boolean; // 右上のカメラのパネル。true で開いている。開いている間だけ計算する
  tours: boolean; // 保存したツアーのパネル
}

// 保存したツアー (server/api.py の SavedTour。data/tours.json)
interface SavedTour {
  id: string;
  title: string;
  scenes: import('./tour').TourScene[];
  saved_at: string; // ISO 8601
}

// Ctrl+数字で保存したカメラの視点 (server/api.py の CameraBookmark)
interface CameraBookmark {
  view: 'globe' | 'region'; // globe は地球ビュー (北が上で地球の中心を向く)、region は地域ビュー
  lat: number;
  lon: number;
  distance: number; // 地球ビューはカメラの地表からの高さ、地域ビューは中心の地点からカメラまでの距離 (地球の半径が 1)
  heading: number; // 地球ビューでは 0
  tilt: number; // 地球ビューでは 0
  cruise: boolean; // 地域ビューの巡航モード
}

interface AppSettings {
  location: WeatherLocation | null;
  mode?: MapMode;
  cloud_set?: string | null; // 表示する雲のセットの id。null は一覧の最初のセット
  graphics?: GraphicsSettings;
  panels?: PanelSettings;
  audio_file?: string | null; // 設定画面で選んだ曲の、assets/bgm/ の中のファイル名 (以前の設定は絶対パス)
  audio_volume?: number; // スライダーの位置 (0〜1)
  camera_bookmarks?: Record<string, CameraBookmark>; // キーは数字の文字 ("0"〜"9")
}

// assets/bgm/ の曲 (メインプロセスの bgm.ts の BgmTrack)
interface AudioTrack {
  file: string;
  title: string;
  duration: number | null; // 秒
  style: string | null; // 曲調の説明
}

interface Window {
  __historyGlobeDebug: { demoTimeScale: number; [key: string]: unknown }; // 動作検証用
  weatherApi: {
    // 雲のストック。rename と delete は変えたあとの一覧を返す
    listCloudSets(): Promise<CloudSetMeta[]>;
    loadCloudSet(id: string): Promise<CloudSet>;
    captureCloudSet(at?: string): Promise<CloudSetMeta>; // いまの雲を取得してストックに加える
    renameCloudSet(id: string, name: string): Promise<CloudSetMeta[]>;
    deleteCloudSet(id: string): Promise<CloudSetMeta[]>;
    selectCloudSet(id: string | null): Promise<AppSettings>;
    setMode(mode: MapMode): Promise<unknown>;
    setGraphics(graphics: GraphicsSettings): Promise<AppSettings>;
    setPanels(panels: PanelSettings): Promise<AppSettings>;
    setCameraBookmark(slot: number, bookmark: CameraBookmark): Promise<AppSettings>;
    // 保存したツアー。どれも保存後の一覧 (保存した順) を返す
    listTours(): Promise<SavedTour[]>;
    saveTour(tour: SavedTour): Promise<SavedTour[]>;
    deleteTour(id: string): Promise<SavedTour[]>;
    getGraphicsDefaults(): Promise<GraphicsSettings>;
    // 領土のデータ。points は 16 ビット整数 (リトルエンディアン) の並び
    loadHistory(): Promise<{ document: import('./territory-data').TerritoryDocument; points: Uint8Array; events: import('./history-events').EventDocument; info: Record<string, { summary: string; wiki: string }>; eventInfo: Record<string, import('./history-events').EventInfo>; invasions: import('./invasion-arrows').InvasionData }>;
    getTexture(name: EarthTextureName): Promise<Uint8Array>;
    // MCP サーバーから届くツールの処理と、その結果の返し方
    onMcpCall(callback: (id: string, tool: string, args: Record<string, unknown>) => void): void;
    mcpReply(id: string, ok: boolean, value: unknown): void;
    // 地形の傾きの画像。1 画素 2 バイト (東向き、北向き) で 256×256。取得できないときは null
    getTerrainSlope(col: number, row: number): Promise<Uint8Array | null>;
    getEarthTile(layer: EarthTileSource, col: number, row: number): Promise<Uint8Array | null>; // 取得できないときは null
    getSettings(): Promise<AppSettings>;
    saveSettings(settings: AppSettings): Promise<AppSettings>;
    listAudioTracks(): Promise<AudioTrack[]>; // assets/bgm/ の曲
    selectAudioTrack(file: string): Promise<AppSettings>;
    clearAudioFile(): Promise<AppSettings>;
    setAudioVolume(volume: number): Promise<AppSettings>;
    searchLocations(query: string): Promise<WeatherLocation[]>;
    revealScreenshot(filePath: string): Promise<void>;
    onScreenshot(callback: (filePath: string | null) => void): void; // 保存に失敗したときは null
    // 録画 (screen-recorder.ts)。Ctrl+F12 で届く切り替え、書き出すファイルの用意、中身の追記、書き終え (保存したパス。空なら null)
    onRecordingToggle(callback: () => void): void;
    recordingBegin(extension: 'mp4' | 'webm'): Promise<string>;
    recordingChunk(chunk: Uint8Array): Promise<void>;
    recordingEnd(): Promise<string | null>;
    watchVram(enabled: boolean): Promise<void>;
    onVram(callback: (bytes: number | null) => void): void; // 読めないときは null
  };
}
