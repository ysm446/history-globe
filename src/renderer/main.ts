import type { DemoPlace } from './demo';
import { initMcpBridge } from './mcp-bridge';
import { initCustomSelects } from './custom-select';
import { initDemo } from './demo-controller';
import { initLensControls } from './camera-panel';
import { initClockView, setClockTime, showClockPlace } from './clock-view';
import { initCloudSets } from './cloud-sets';
import { initDisplayMenu } from './display-menu';
import { el, errorMessage, setStatus } from './dom';
import { initGlobe } from './globe-view';
import { initKeyHelp } from './key-help';
import { initMusicPlayer } from './music-player';
import { initScreenRecorder } from './screen-recorder';
import { initSettingsDialog } from './settings-dialog';
import { initTimeControl } from './time-control';
import { initYearControl } from './year-control';
import { initTooltips } from './tooltip';
import { initTourPanel } from './tour-panel';
import { applyUiFont } from './ui-font';

const SCREENSHOT_TOAST_MS = 6000; // クリックする余裕を持たせる

// スクリーンショットと録画の保存の通知。返す関数で出す
function initScreenshotToast(): (kind: 'screenshot' | 'recording', filePath: string | null) => void {
  const toast = el('screenshot-toast');
  const open = el<HTMLButtonElement>('screenshot-toast-open');
  const dialog = el<HTMLDialogElement>('settings');
  let savedPath: string | null = null;
  let timer = 0;
  const hide = (): void => {
    window.clearTimeout(timer);
    toast.hidden = true;
  };

  const name = { screenshot: 'スクリーンショット', recording: '録画' };
  function show(kind: 'screenshot' | 'recording', filePath: string | null): void {
    savedPath = filePath;
    el('screenshot-toast-title').textContent = `${name[kind]}を${filePath ? '保存しました' : '保存できませんでした'}`;
    el('screenshot-toast-file').textContent = filePath ? (filePath.split(/[\\/]/).pop() ?? '') : '';
    el('screenshot-toast-hint').textContent = filePath ? 'クリックで保存先を開く' : '';
    open.disabled = !filePath;
    // 設定画面を開いている間は、その外の要素がクリックを受けないので中へ移す
    (dialog.open ? dialog : document.body).append(toast);
    toast.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(hide, SCREENSHOT_TOAST_MS);
  }
  window.weatherApi.onScreenshot((filePath) => show('screenshot', filePath));
  dialog.addEventListener('close', () => document.body.append(toast));
  open.addEventListener('click', () => {
    if (savedPath) void window.weatherApi.revealScreenshot(savedPath);
    hide();
  });
  el('screenshot-toast-close').addEventListener('click', hide);
  return show;
}

// 設定でパネルを隠すときの body のクラス (style.css と合わせる) と、その設定の項目
const PANEL_VISIBILITY: Record<keyof PanelSettings, [className: string, setting: keyof GraphicsSettings]> = {
  camera: ['hide-camera-panel', 'show_camera_panel'],
  tours: ['hide-tour-panel', 'show_tour_panel'],
};

// パネルの開閉と、設定での表示・非表示。閉じた状態は次に起動したときも残す
function initPanelFolds() {
  const folds: Record<keyof PanelSettings, HTMLDetailsElement> = {
    camera: el<HTMLDetailsElement>('fold-camera'),
    tours: el<HTMLDetailsElement>('fold-tours'),
  };
  const read = (): PanelSettings => ({
    camera: folds.camera.open,
    tours: folds.tours.open,
  });
  let saved = JSON.stringify(read());
  let saving: Promise<unknown> = Promise.resolve();
  for (const fold of Object.values(folds)) {
    fold.addEventListener('toggle', () => {
      const panels = read();
      // 起動時に保存された状態を反映したときも toggle が届く
      if (JSON.stringify(panels) === saved) return;
      saved = JSON.stringify(panels);
      saving = saving
        .then(() => window.weatherApi.setPanels(panels))
        .catch((err) => console.error('panels save failed', err));
    });
  }
  return {
    applyPanels(panels: PanelSettings): void {
      saved = JSON.stringify(panels);
      folds.camera.open = panels.camera;
      folds.tours.open = panels.tours ?? true;
    },
    showPanels(graphics: GraphicsSettings): void {
      for (const [className, setting] of Object.values(PANEL_VISIBILITY)) {
        document.body.classList.toggle(className, !graphics[setting]);
      }
    },
  };
}

async function init(): Promise<void> {
  // OS 標準のツールチップと選択の一覧を、アプリのデザインのものに置き換える
  initTooltips();
  initCustomSelects();
  initClockView();
  const showSavedToast = initScreenshotToast();
  initKeyHelp();
  const { applyPanels, showPanels } = initPanelFolds();
  const globe = initGlobe(selectCity, (next) => showView(next));
  const cloudSets = initCloudSets(globe);
  // 右下の「表示」のメニュー。設定の「表示」と同じ値を切り替えて保存する
  const displayMenu = initDisplayMenu((changes) => changeGraphics(changes));
  let mode: MapMode = 'normal';

  const modeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#mode-switch button'),
  );
  const viewButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#view-switch button'),
  );

  let view: GlobeView = 'globe';
  function showView(next: GlobeView): void {
    view = next;
    for (const button of viewButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.view === next));
    }
    // 太陽系では、地表の表示モードと時刻のスライダー、カメラのパネルは意味がないので止める
    document.body.classList.toggle('solar', next === 'solar');
    for (const button of modeButtons) button.disabled = next === 'solar';
    displayMenu.setContext(mode, next);
  }

  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.view as GlobeView;
      showView(next);
      globe.setView(next);
    });
  }

  function applyMode(next: MapMode): void {
    mode = next;
    for (const button of modeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === next));
    }
    globe.changeMode(next);
    cloudSets.show(next);
    displayMenu.setContext(next, view);
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.mode as MapMode;
      if (next === mode) return;
      applyMode(next);
      window.weatherApi.setMode(next).catch((err) => console.error('mode save failed', err));
    });
  }
  applyMode('normal');
  const tourPanel = initTourPanel(globe.tour);
  // Ctrl+F12 と MCP からの録画。音楽と画質の設定は、このあとで用意するものを録画のときに読む
  const recorder = initScreenRecorder({
    fps: () => graphics?.recording_fps ?? 30,
    cursor: () => graphics?.recording_cursor ?? false,
    audioTrack: () => music.recordingTrack(),
    onSaved: (filePath) => showSavedToast('recording', filePath),
  });
  // MCP サーバーからの操作。表示モードはボタンと同じく切り替えて保存する
  initMcpBridge(
    globe.remote,
    (next) => {
      if (next === mode) return;
      applyMode(next);
      window.weatherApi.setMode(next).catch((err) => console.error('mode save failed', err));
    },
    tourPanel,
    recorder,
  );

  const status = el('weather-status');

  // 時計に出す場所。時刻のスライダーの日の出と日の入りも、同じ場所で出す (時刻はパソコンの時刻)
  function setClockPlace(location: WeatherLocation | null): void {
    showClockPlace(location);
    timeControl.setSunPlace(location && { lat: location.latitude, lon: location.longitude }, null);
  }

  // ラベルやデモで選んだ都市。設定地点は変えず、左上の地点を押すと (ホームへ戻る) 元に戻す
  let homeLocation: WeatherLocation | null = null;
  let showingCity = false;

  function showCity(place: DemoPlace): void {
    showingCity = true;
    setClockPlace({ name: place.name, admin1: null, country: null, country_code: null, latitude: place.lat, longitude: place.lon });
  }

  function showHome(): void {
    if (!showingCity) return;
    showingCity = false;
    setClockPlace(homeLocation);
  }

  function selectCity(place: DemoPlace): void {
    globe.showPlace(place);
    showCity(place);
  }

  // 年のスライダー。null は現代
  globe.bindHistoryControl(initYearControl(globe.setHistoryYear, globe.setTerritoryMap, globe.setTerritoryGrouping, globe.setHistoryEvents, globe.setTerritoryStyle));

  // 過去の時刻。null は今で、太陽と時計が追従する。雲は時刻によらず、選んだセットのまま
  const timeControl = initTimeControl(
    (at) => {
      globe.setViewTime(at);
      setClockTime(at);
    },
    () => {},
  );

  // 今の画質の設定。カメラのパネルの被写界深度と F 値は、これを書き換えて保存する
  let graphics: GraphicsSettings | null = null;
  function applyGraphics(next: GraphicsSettings): void {
    graphics = next;
    globe.applyGraphics(next);
    applyUiFont(next.ui_font);
    showPanels(next);
    lensControls.sync(next);
    displayMenu.sync(next);
  }
  // 保存は順番に行い、最後の操作が必ず残るようにする
  let graphicsSave: Promise<unknown> = Promise.resolve();
  // 設定画面の外 (表示のメニュー) から変えた設定を反映して保存する
  function changeGraphics(changes: Partial<GraphicsSettings>): void {
    if (!graphics) return;
    applyGraphics({ ...graphics, ...changes });
    const saved = graphics;
    graphicsSave = graphicsSave
      .then(() => window.weatherApi.setGraphics(saved))
      .catch((err) => console.error('display settings save failed', err));
  }
  const lensControls = initLensControls((lens, commit) => {
    if (!graphics) return;
    graphics = { ...graphics, ...lens };
    globe.applyGraphics(graphics);
    if (!commit) return;
    const saved = graphics;
    graphicsSave = graphicsSave
      .then(() => window.weatherApi.setGraphics(saved))
      .catch((err) => console.error('lens settings save failed', err));
  });

  const settingsDialog = initSettingsDialog(
    (settings) => {
      showingCity = false;
      homeLocation = settings.location;
      setClockPlace(settings.location);
      if (settings.location) {
        if (view === 'solar') showView('globe'); // 新しい地点の上へ戻る
        globe.focusLocation(settings.location);
      }
    },
    applyGraphics,
    (settings) => music.apply(settings),
    () => globe.battleSound.playPreview(),
  );
  // 設定を読めなかったときは、何も起きないままにせず右の知らせに出す
  const openSettings = (tabId?: string): void => {
    settingsDialog.open(tabId).catch((err) => setStatus(status, errorMessage(err), true));
  };
  const music = initMusicPlayer(() => openSettings('tab-music'), () => globe.battleSound.ensureRecordingBus());

  el('open-settings').addEventListener('click', () => openSettings());
  // 左上の地点を押すとホームへ戻る
  function returnHome(): void {
    if (view === 'solar') showView('globe');
    showHome();
    globe.setMarker();
    globe.returnToLocation();
  }
  const clock = el('clock');
  clock.addEventListener('click', () => {
    clock.blur(); // フォーカスが残ると W/A/S/D などが効かないことがある
    returnHome();
  });
  clock.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    returnHome();
  });
  initDemo(
    globe,
    { get: () => mode, apply: applyMode },
    { get: () => view, show: showView },
    { hasHome: () => homeLocation !== null, showHome, showCity, backToNow: () => timeControl.reset() },
  );

  try {
    const settings = await window.weatherApi.getSettings();
    homeLocation = settings.location;
    setClockPlace(settings.location);
    if (settings.graphics) applyGraphics(settings.graphics);
    if (settings.panels) applyPanels(settings.panels);
    globe.setCameraBookmarks(settings.camera_bookmarks ?? {});
    music.apply(settings);
    applyMode(settings.mode ?? 'normal');
    void cloudSets.start(settings.cloud_set ?? null);
    if (settings.location) {
      globe.startFromOverview(settings.location);
    } else {
      setStatus(status, 'ホームにする場所を設定してください。');
      await settingsDialog.open();
    }
  } catch (err) {
    setStatus(status, errorMessage(err), true);
  }
}

void init();
