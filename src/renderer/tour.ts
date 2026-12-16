// ツアーの再生。場面の並び (ハイライト、字幕、カメラ) を受け取り、字幕をクリックするたびに次の場面へ進む。
// 最後の場面でクリックすると最初に戻り、何度でも繰り返せる。Esc で終える
import type { HighlightSpec } from './highlights';
import type { TourCaption } from './tour-caption';
import { localHourToDate } from './tour-time';
import type { HistorySetting } from './year-control';

export interface TourCamera {
  heading?: number; // 方角 (省くと今のまま)
  tilt?: number; // 傾き (省くと今のまま)
  orbit?: number; // 着いてから中心のまわりを回る速さ。旋回の段 (-5〜5。正が右回り)。省くと回らない
}

// 見せる時刻。hour はその場所の地方時 (経度から求めた平均太陽時。0〜24)、iso は日時そのもの。省くと前の場面のまま
export interface TourTime {
  hour?: number;
  iso?: string;
}

export interface TourScene {
  highlights: HighlightSpec[];
  caption?: string;
  camera?: TourCamera;
  time?: TourTime;
  history?: HistorySetting; // 年と領土の見せ方。省くと前の場面のまま
}

export interface TourHost {
  showHighlights(specs: HighlightSpec[]): Promise<void>;
  clearHighlights(): void;
  frame(camera: TourCamera): { lon: number } | null; // 映す場所の中心の経度を返す
  stopMotion(): void; // 旋回を止める
  setTime(at: Date | null): void; // null で元の時刻 (今、またはスライダーの時刻) に戻す
  setHistory(history: HistorySetting | null): void; // null でツアーを始める前の年と見せ方に戻す
}

const ADVANCE_INTERVAL_MS = 600;

// 再生中のツアー。savedId は保存したツアーから再生したときのその id (保存していなければ null)
export interface PlayingTour {
  title: string | null;
  scenes: TourScene[];
  savedId: string | null;
}

export class TourPlayer {
  private scenes: TourScene[] = [];
  private title: string | null = null;
  private savedId: string | null = null;
  private readonly listeners = new Set<() => void>();
  private index = -1;
  private busy = false;
  private run = 0; // 場面を出すたび、終えるたびに増やす。データの読み込みを待つ間に別の場面やツアーへ替わったら、前の続きをやめる
  private lastAdvance = 0; // 続けて届いたクリック (ダブルクリックなど) で場面を飛ばさないよう、間を空ける

  constructor(
    private readonly caption: TourCaption,
    private readonly host: TourHost,
  ) {
    caption.onClick(() => this.advance());
    window.addEventListener('keydown', (event) => {
      // 設定画面などを閉じる Esc では終えない
      if (event.key === 'Escape' && this.active && !document.querySelector('dialog[open]')) this.stop();
    });
  }

  get active(): boolean {
    return this.index >= 0;
  }

  get position(): { index: number; total: number } {
    return { index: this.index, total: this.scenes.length };
  }

  // 再生中のツアー。止まっているときは null
  get current(): PlayingTour | null {
    return this.active ? { title: this.title, scenes: this.scenes, savedId: this.savedId } : null;
  }

  // ツアーが始まったとき、終わったとき、保存して savedId が付いたときに呼ぶ
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(scenes: TourScene[], options: { title?: string | null; savedId?: string | null } = {}): void {
    if (scenes.length === 0) return;
    this.scenes = scenes;
    this.title = options.title?.trim() || null;
    this.savedId = options.savedId ?? null;
    void this.play(0);
    this.notify();
  }

  // 再生中のツアーを保存したら、その id と名前を覚える (同じツアーを二重に保存しない)
  markSaved(id: string, title: string): void {
    if (!this.active) return;
    this.savedId = id;
    this.title = title;
    this.notify();
  }

  stop(): void {
    const wasActive = this.active;
    this.run++;
    this.busy = false;
    this.index = -1;
    this.scenes = [];
    this.title = null;
    this.savedId = null;
    this.host.stopMotion();
    this.host.clearHighlights();
    this.host.setTime(null);
    this.host.setHistory(null);
    this.caption.setFooter(null);
    this.caption.clear();
    if (wasActive) this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  // 文字を出している途中なら残りを出し切り、出し終えていれば次の場面へ (最後なら最初へ) 進む
  private advance(): void {
    if (!this.active || this.busy) return;
    const now = performance.now();
    if (now - this.lastAdvance < ADVANCE_INTERVAL_MS) return;
    this.lastAdvance = now;
    if (this.caption.streaming) {
      this.caption.finish();
      return;
    }
    void this.play((this.index + 1) % this.scenes.length);
  }

  private async play(index: number): Promise<void> {
    const run = ++this.run;
    this.busy = true;
    this.index = index;
    const scene = this.scenes[index];
    this.host.stopMotion();
    try {
      await this.host.showHighlights(scene.highlights);
      if (run !== this.run) return;
      if (scene.history) this.host.setHistory(scene.history);
      const view = this.host.frame(scene.camera ?? {});
      if (scene.time?.iso) this.host.setTime(new Date(scene.time.iso));
      else if (scene.time?.hour !== undefined && view) this.host.setTime(localHourToDate(scene.time.hour, view.lon));
      const last = index === this.scenes.length - 1;
      this.caption.setFooter(`${index + 1} / ${this.scenes.length}  ${last ? 'クリックで最初に戻る' : 'クリックで次へ'}  ·  Esc で終わる`);
      this.caption.show(scene.caption ?? '');
    } finally {
      if (run === this.run) this.busy = false;
    }
  }
}
