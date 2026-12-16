// 合戦が起きたときの、剣がぶつかる金属音 (Web Audio API による合成)。
// 音源ファイルは使わず、鋼の刃の擦れるノイズ、衝突の打撃音、非整数倍音の金属残響を重ねて鳴らす

const MIN_SCORE = 5;
const MAX_SCORE = 100;
const LOG_MIN = Math.log2(MIN_SCORE);
const LOG_SPAN = Math.log2(MAX_SCORE) - LOG_MIN;

// 記事の数 (score) を 0〜1 に正規化する
export function battleIntensity(score: number): number {
  const clamped = Math.max(MIN_SCORE, score);
  return Math.min(1, Math.max(0, (Math.log2(clamped) - LOG_MIN) / LOG_SPAN));
}

// 合戦の規模に応じた印の大きさの倍率 (0.85〜1.35)
export function battleScale(score: number): number {
  return 0.85 + 0.5 * battleIntensity(score);
}

export interface BattleSoundParams {
  onScreen: boolean;
  gain: number; // 1 回あたりの強さ (設定の音量を掛ける前)
  pan: number; // 左右の定位 (-0.55〜0.55)
  pitch: number; // 高さの倍率
  cutoffHz: number; // 画面の外 (地球の裏側など) は高域を抑えて遠くに聴かせる
  doubleClash: boolean; // 大きな戦いは二太刀の打ち合いにする
}

const DOUBLE_CLASH_SCORE = 35;

export function battleSoundParams(
  score: number,
  screenX: number | null,
  viewportWidth: number,
  jitter = 0.5,
): BattleSoundParams {
  const intensity = battleIntensity(score);
  const onScreen = screenX !== null && viewportWidth > 0 && screenX >= 0 && screenX <= viewportWidth;
  const pan = onScreen ? Math.max(-0.55, Math.min(0.55, ((screenX / viewportWidth) * 2 - 1) * 0.55)) : 0;
  // 毎回わずかに高さを変えて機械っぽさをなくし、大きな戦いは少し重厚な刃の音にする
  const clampedJitter = Math.min(1, Math.max(0, jitter));
  const pitch = (0.93 + clampedJitter * 0.14) * (1.03 - 0.06 * intensity);
  const baseGain = 0.75 + 0.25 * intensity;
  return {
    onScreen,
    gain: onScreen ? baseGain : baseGain * 0.28,
    pan,
    pitch,
    cutoffHz: onScreen ? 15000 : 2600,
    doubleClash: score >= DOUBLE_CLASH_SCORE,
  };
}

// 鋼の刀身の固有振動モード: [周波数 Hz, 振幅, 減衰秒, 衝突直後のピッチベンド倍率]
// 2690 Hz と 2732 Hz の近接した 2 音が約 42 Hz のうなりを作り、刀剣特有の「キィィン」という煌めきになる
const BLADE_MODES: ReadonlyArray<readonly [number, number, number, number]> = [
  [1540, 0.13, 0.19, 1.025],
  [2690, 0.22, 0.56, 1.032],
  [2732, 0.18, 0.5, 1.018],
  [4110, 0.16, 0.42, 1.028],
  [5740, 0.1, 0.28, 1.02],
  [7480, 0.06, 0.17, 1.015],
];

const NOISE_SECONDS = 0.25;

export class BattleSound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private recordingDestination: MediaStreamAudioDestinationNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.7; // スライダーの位置 (0〜1)

  setVolume(next: number): void {
    this.volume = Math.min(1, Math.max(0, next));
    if (this.master && this.context) {
      this.master.gain.setValueAtTime(this.effectiveVolume(), this.context.currentTime);
    }
  }

  // 耳の感じ方に合わせて 2 乗にし、BGM と並んでも耳障りにならない音量に抑える
  private effectiveVolume(): number {
    return this.volume * this.volume * 0.55;
  }

  // 音楽プレイヤーの録画と AudioContext を共有し、録画 (Ctrl+F12) にも効果音を入れる
  ensureRecordingBus(): { context: AudioContext; destination: MediaStreamAudioDestinationNode } {
    const context = this.ensureContext();
    if (!this.recordingDestination) {
      this.recordingDestination = context.createMediaStreamDestination();
      this.master?.connect(this.recordingDestination);
    }
    void context.resume();
    return { context, destination: this.recordingDestination };
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      const context = new AudioContext();
      const master = context.createGain();
      master.gain.value = this.effectiveVolume();
      master.connect(context.destination);
      if (this.recordingDestination) master.connect(this.recordingDestination);
      this.context = context;
      this.master = master;
      this.noiseBuffer = createNoiseBuffer(context);
    }
    return this.context;
  }

  // 合戦の効果音を鳴らす。screenX は地球の表側で見えているときの画面上の X 座標、見えていなければ null
  playBattle(score: number, screenX: number | null, viewportWidth: number): void {
    if (this.volume <= 0) return;
    const context = this.ensureContext();
    if (context.state === 'suspended') void context.resume();
    if (!this.master || !this.noiseBuffer) return;

    const params = battleSoundParams(score, screenX, viewportWidth, Math.random());
    const now = context.currentTime;

    // 1 回の合戦ごとの空間フィルタと左右の定位
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(params.cutoffHz, now);
    filter.Q.setValueAtTime(0.7, now);

    const panner = context.createStereoPanner();
    panner.pan.setValueAtTime(params.pan, now);

    filter.connect(panner);
    panner.connect(this.master);

    if (params.doubleClash) {
      // 受け流しの一太刀目 → 本撃の二太刀目 (アニメーションの交差に合わせる)
      this.scheduleStrike(context, filter, this.noiseBuffer, now + 0.015, params.pitch * 1.11, params.gain * 0.45, 0.55);
      this.scheduleStrike(context, filter, this.noiseBuffer, now + 0.085, params.pitch, params.gain, 1);
      scheduleCleanup([filter, panner], 0.95);
    } else {
      // 剣を振り下ろして刃が交わる瞬間 (約 70ms 後) に金属音を合わせる
      this.scheduleScrape(context, filter, this.noiseBuffer, now + 0.02, params.pitch * 0.95, params.gain * 0.22);
      this.scheduleStrike(context, filter, this.noiseBuffer, now + 0.07, params.pitch, params.gain, 1);
      scheduleCleanup([filter, panner], 0.85);
    }
  }

  // 設定画面で音量を動かしたときの試聴用
  playPreview(): void {
    this.playBattle(25, 0.5, 1);
  }

  // 刃が空を切って擦れる短い前音
  private scheduleScrape(
    context: AudioContext,
    destination: AudioNode,
    noise: AudioBuffer,
    t0: number,
    pitch: number,
    gain: number,
  ): void {
    const source = context.createBufferSource();
    source.buffer = noise;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(2200 * pitch, t0);
    band.frequency.exponentialRampToValueAtTime(4600 * pitch, t0 + 0.045);
    band.Q.setValueAtTime(2.4, t0);
    const amp = context.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.018);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.055);
    source.connect(band);
    band.connect(amp);
    amp.connect(destination);
    source.start(t0, Math.random() * 0.1);
    source.stop(t0 + 0.06);
  }

  // 刃と刃が激突する金属音 1 回分 (擦過ノイズ + 衝撃打撃音 + 刀身の非整数倍音残響)
  private scheduleStrike(
    context: AudioContext,
    destination: AudioNode,
    noise: AudioBuffer,
    t0: number,
    pitch: number,
    gain: number,
    ringScale: number,
  ): void {
    // 1. 刃が食い込んで擦れる高域ノイズ
    const scrape = context.createBufferSource();
    scrape.buffer = noise;
    const scrapeFilter = context.createBiquadFilter();
    scrapeFilter.type = 'bandpass';
    scrapeFilter.frequency.setValueAtTime(4900 * pitch, t0);
    scrapeFilter.frequency.exponentialRampToValueAtTime(2700 * pitch, t0 + 0.055);
    scrapeFilter.Q.setValueAtTime(3.0, t0);
    const scrapeGain = context.createGain();
    scrapeGain.gain.setValueAtTime(0.0001, t0);
    scrapeGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.38 * gain), t0 + 0.003);
    scrapeGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.06);
    scrape.connect(scrapeFilter);
    scrapeFilter.connect(scrapeGain);
    scrapeGain.connect(destination);
    scrape.start(t0, Math.random() * 0.12);
    scrape.stop(t0 + 0.065);

    // 2. 鋼どうしがぶつかる瞬間の芯のある打撃音 (「ガッ／カッ」)
    const clank = context.createOscillator();
    clank.type = 'triangle';
    clank.frequency.setValueAtTime(1320 * pitch, t0);
    clank.frequency.exponentialRampToValueAtTime(460 * pitch, t0 + 0.032);
    const clankHighpass = context.createBiquadFilter();
    clankHighpass.type = 'highpass';
    clankHighpass.frequency.setValueAtTime(380, t0);
    const clankGain = context.createGain();
    clankGain.gain.setValueAtTime(0.0001, t0);
    clankGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.3 * gain), t0 + 0.002);
    clankGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.042);
    clank.connect(clankHighpass);
    clankHighpass.connect(clankGain);
    clankGain.connect(destination);
    clank.start(t0);
    clank.stop(t0 + 0.048);

    // 3. 刀身の金属残響 (「キィィン…」)
    for (const [freq, modeAmp, decay, bend] of BLADE_MODES) {
      const duration = decay * ringScale;
      const osc = context.createOscillator();
      osc.type = 'sine';
      const targetFreq = freq * pitch;
      osc.frequency.setValueAtTime(targetFreq * bend, t0);
      osc.frequency.exponentialRampToValueAtTime(targetFreq, t0 + 0.022);
      const amp = context.createGain();
      amp.gain.setValueAtTime(0.0001, t0);
      amp.gain.linearRampToValueAtTime(Math.max(0.0002, modeAmp * gain), t0 + 0.0025);
      amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(amp);
      amp.connect(destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }
  }
}

function createNoiseBuffer(context: AudioContext): AudioBuffer {
  const length = Math.ceil(context.sampleRate * NOISE_SECONDS);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) channel[i] = Math.random() * 2 - 1;
  return buffer;
}

function scheduleCleanup(nodes: AudioNode[], afterSeconds: number): void {
  setTimeout(() => {
    for (const node of nodes) node.disconnect();
  }, Math.ceil(afterSeconds * 1000));
}
