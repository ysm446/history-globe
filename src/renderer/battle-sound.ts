// 年を進めたときに起きる出来事 (合戦、開戦、国の成立と滅亡) の効果音 (Web Audio API による合成)。
// 音源ファイルは使わず、出来事の種類ごとに異なる音域と音色で合成する
import type { FeedKind } from './history-feed.ts';

const MIN_SCORE = 5;
const MAX_SCORE = 100;
const LOG_MIN = Math.log2(MIN_SCORE);
const LOG_SPAN = Math.log2(MAX_SCORE) - LOG_MIN;

// 出来事の点数 (score) を 0〜1 に正規化する
export function battleIntensity(score: number): number {
  const clamped = Math.max(MIN_SCORE, score);
  return Math.min(1, Math.max(0, (Math.log2(clamped) - LOG_MIN) / LOG_SPAN));
}

// 出来事の規模に応じた印の大きさの倍率 (0.85〜1.35)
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
const MAJOR_EVENT_SCORE = 55; // 大戦争の重厚な角笛や、大帝国の 4 音チャイムにする境目

export function battleSoundParams(
  score: number,
  screenX: number | null,
  viewportWidth: number,
  jitter = 0.5,
): BattleSoundParams {
  const intensity = battleIntensity(score);
  const onScreen = screenX !== null && viewportWidth > 0 && screenX >= 0 && screenX <= viewportWidth;
  const pan = onScreen ? Math.max(-0.55, Math.min(0.55, ((screenX / viewportWidth) * 2 - 1) * 0.55)) : 0;
  // 毎回わずかに高さを変えて機械っぽさをなくし、大きな出来事は少し重厚にする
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

const NOISE_SECONDS = 0.5;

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

  // 出来事ごとの空間フィルタと左右の定位を用意する
  private beginSpatial(
    score: number,
    screenX: number | null,
    viewportWidth: number,
  ): { context: AudioContext; filter: BiquadFilterNode; panner: StereoPannerNode; noise: AudioBuffer; params: BattleSoundParams; now: number } | null {
    if (this.volume <= 0) return null;
    const context = this.ensureContext();
    if (context.state === 'suspended') void context.resume();
    if (!this.master || !this.noiseBuffer) return null;

    const params = battleSoundParams(score, screenX, viewportWidth, Math.random());
    const now = context.currentTime;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(params.cutoffHz, now);
    filter.Q.setValueAtTime(0.7, now);

    const panner = context.createStereoPanner();
    panner.pan.setValueAtTime(params.pan, now);

    filter.connect(panner);
    panner.connect(this.master);
    return { context, filter, panner, noise: this.noiseBuffer, params, now };
  }

  // 出来事の種類に応じた効果音を鳴らす (終結はまだ対象外)
  playEvent(kind: FeedKind, score: number, screenX: number | null, viewportWidth: number): void {
    switch (kind) {
      case 'battle':
        this.playBattle(score, screenX, viewportWidth);
        break;
      case 'war':
        this.playWar(score, screenX, viewportWidth);
        break;
      case 'rise':
        this.playRise(score, screenX, viewportWidth);
        break;
      case 'fall':
        this.playFall(score, screenX, viewportWidth);
        break;
    }
  }

  // 合戦: 剣がぶつかる鋭い金属音
  playBattle(score: number, screenX: number | null, viewportWidth: number): void {
    const stage = this.beginSpatial(score, screenX, viewportWidth);
    if (!stage) return;
    const { context, filter, panner, noise, params, now } = stage;

    if (params.doubleClash) {
      // 受け流しの一太刀目 → 本撃の二太刀目 (アニメーションの交差に合わせる)
      this.scheduleStrike(context, filter, noise, now + 0.015, params.pitch * 1.11, params.gain * 0.45, 0.55);
      this.scheduleStrike(context, filter, noise, now + 0.085, params.pitch, params.gain, 1);
      scheduleCleanup([filter, panner], 0.95);
    } else {
      // 剣を振り下ろして刃が交わる瞬間 (約 70ms 後) に金属音を合わせる
      this.scheduleScrape(context, filter, noise, now + 0.02, params.pitch * 0.95, params.gain * 0.22);
      this.scheduleStrike(context, filter, noise, now + 0.07, params.pitch, params.gain, 1);
      scheduleCleanup([filter, panner], 0.85);
    }
  }

  // 開戦: 戦太鼓の二連打 (「ド・ドン！」) と法螺貝・角笛風の低い響き
  playWar(score: number, screenX: number | null, viewportWidth: number): void {
    const stage = this.beginSpatial(score, screenX, viewportWidth);
    if (!stage) return;
    const { context, filter, panner, noise, params, now } = stage;

    // 旗竿が地に突き立つ瞬間 (約 95ms 後) に本打を合わせる
    this.scheduleDrumHit(context, filter, noise, now + 0.01, 74 * params.pitch, params.gain * 0.46, 0.17);
    this.scheduleDrumHit(context, filter, noise, now + 0.1, 58 * params.pitch, params.gain * 0.82, 0.44);

    // 角笛・法螺貝の吹奏音 (大きな戦争では完全五度を重ねて重厚にする)
    const hornBase = 196 * (0.96 + (params.pitch - 0.93) * 0.4);
    const ratios = score >= MAJOR_EVENT_SCORE ? [1, 1.004, 1.498] : [1, 1.004];
    const hornStart = now + 0.085;
    const formant = context.createBiquadFilter();
    formant.type = 'lowpass';
    formant.Q.setValueAtTime(2.1, hornStart);
    formant.frequency.setValueAtTime(280, hornStart);
    formant.frequency.exponentialRampToValueAtTime(1150, hornStart + 0.18);
    formant.frequency.exponentialRampToValueAtTime(420, hornStart + 0.8);

    const hornGain = context.createGain();
    hornGain.gain.setValueAtTime(0.0001, hornStart);
    hornGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.14 * params.gain), hornStart + 0.16);
    hornGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.1 * params.gain), hornStart + 0.44);
    hornGain.gain.exponentialRampToValueAtTime(0.0001, hornStart + 0.82);

    formant.connect(hornGain);
    hornGain.connect(filter);

    ratios.forEach((ratio, index) => {
      const osc = context.createOscillator();
      osc.type = index === 2 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(hornBase * ratio * 0.97, hornStart);
      osc.frequency.exponentialRampToValueAtTime(hornBase * ratio, hornStart + 0.09);
      osc.connect(formant);
      osc.start(hornStart);
      osc.stop(hornStart + 0.85);
    });

    scheduleCleanup([formant, hornGain, filter, panner], 1.05);
  }

  // 建国・成立: 王冠が浮かび上がるのに合わせた、澄んだ上昇和音チャイム
  playRise(score: number, screenX: number | null, viewportWidth: number): void {
    const stage = this.beginSpatial(score, screenX, viewportWidth);
    if (!stage) return;
    const { context, filter, panner, params, now } = stage;

    // 和音が濁らないよう、高さの揺らぎは穏やかにする
    const root = 523.25 * (0.97 + (params.pitch - 0.93) * 0.35);
    const notes = score >= MAJOR_EVENT_SCORE ? [1, 1.25, 1.5, 2] : [1, 1.5, 2];
    const step = score >= MAJOR_EVENT_SCORE ? 0.055 : 0.068;
    notes.forEach((ratio, index) => {
      const t0 = now + 0.015 + index * step;
      const accent = index === notes.length - 1 ? 1.1 : 0.88;
      this.scheduleChimeNote(context, filter, root * ratio, t0, params.gain * accent, 0.65);
    });
    scheduleCleanup([filter, panner], 1.1);
  }

  // 滅亡: 石柱に亀裂が入って崩れ落ちる破砕音と、低く沈む弔鐘の余韻
  playFall(score: number, screenX: number | null, viewportWidth: number): void {
    const stage = this.beginSpatial(score, screenX, viewportWidth);
    if (!stage) return;
    const { context, filter, panner, noise, params, now } = stage;

    // 1. 石柱に亀裂が入る乾いた破砕音 (約 55ms 後)
    const crack = context.createBufferSource();
    crack.buffer = noise;
    const crackBand = context.createBiquadFilter();
    crackBand.type = 'bandpass';
    crackBand.frequency.setValueAtTime(1400 * params.pitch, now + 0.05);
    crackBand.frequency.exponentialRampToValueAtTime(620 * params.pitch, now + 0.1);
    crackBand.Q.setValueAtTime(2.0, now + 0.05);
    const crackGain = context.createGain();
    crackGain.gain.setValueAtTime(0.0001, now + 0.05);
    crackGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.34 * params.gain), now + 0.054);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    crack.connect(crackBand);
    crackBand.connect(crackGain);
    crackGain.connect(filter);
    crack.start(now + 0.05, Math.random() * 0.1);
    crack.stop(now + 0.12);

    // 2. 瓦礫が崩れ落ちる砂塵ノイズ
    const crumble = context.createBufferSource();
    crumble.buffer = noise;
    const crumbleBand = context.createBiquadFilter();
    crumbleBand.type = 'bandpass';
    crumbleBand.frequency.setValueAtTime(760 * params.pitch, now + 0.08);
    crumbleBand.frequency.exponentialRampToValueAtTime(200 * params.pitch, now + 0.44);
    crumbleBand.Q.setValueAtTime(1.1, now + 0.08);
    const crumbleGain = context.createGain();
    crumbleGain.gain.setValueAtTime(0.0001, now + 0.08);
    crumbleGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.28 * params.gain), now + 0.12);
    crumbleGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.22 * params.gain), now + 0.22);
    crumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    crumble.connect(crumbleBand);
    crumbleBand.connect(crumbleGain);
    crumbleGain.connect(filter);
    crumble.start(now + 0.08, 0.05);
    crumble.stop(now + 0.48);

    // 3. 折れた柱が倒れ込む重低音
    const thud = context.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(96 * params.pitch, now + 0.13);
    thud.frequency.exponentialRampToValueAtTime(38 * params.pitch, now + 0.4);
    const thudGain = context.createGain();
    thudGain.gain.setValueAtTime(0.0001, now + 0.13);
    thudGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.36 * params.gain), now + 0.145);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    thud.connect(thudGain);
    thudGain.connect(filter);
    thud.start(now + 0.13);
    thud.stop(now + 0.44);

    // 4. 暗く沈む短三度の弔鐘の余韻
    const tollFilter = context.createBiquadFilter();
    tollFilter.type = 'lowpass';
    tollFilter.frequency.setValueAtTime(880, now + 0.06);
    tollFilter.connect(filter);
    const tollPitch = 0.96 + (params.pitch - 0.93) * 0.35;
    for (const [freq, amp] of [
      [146.8 * tollPitch, 0.11],
      [246.9 * tollPitch, 0.11],
      [293.7 * tollPitch, 0.09],
    ] as const) {
      const osc = context.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + 0.06);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.965, now + 0.85);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, now + 0.06);
      gain.gain.linearRampToValueAtTime(Math.max(0.0002, amp * params.gain), now + 0.085);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.86);
      osc.connect(gain);
      gain.connect(tollFilter);
      osc.start(now + 0.06);
      osc.stop(now + 0.88);
    }

    scheduleCleanup([tollFilter, filter, panner], 1.05);
  }

  // 設定画面で音量を動かしたときの試聴用
  playPreview(): void {
    this.playBattle(25, 0.5, 1);
  }

  // 戦太鼓の 1 打 (皮の張力のピッチ下降 + 胴鳴り + バチのアタック)
  private scheduleDrumHit(
    context: AudioContext,
    destination: AudioNode,
    noise: AudioBuffer,
    t0: number,
    baseFreq: number,
    gain: number,
    decay: number,
  ): void {
    const head = context.createOscillator();
    head.type = 'sine';
    head.frequency.setValueAtTime(baseFreq * 2.15, t0);
    head.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, t0 + 0.028);
    head.frequency.exponentialRampToValueAtTime(baseFreq * 0.84, t0 + decay);
    const headGain = context.createGain();
    headGain.gain.setValueAtTime(0.0001, t0);
    headGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.55 * gain), t0 + 0.004);
    headGain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    head.connect(headGain);
    headGain.connect(destination);
    head.start(t0);
    head.stop(t0 + decay + 0.02);

    const shell = context.createOscillator();
    shell.type = 'triangle';
    shell.frequency.setValueAtTime(baseFreq * 1.58, t0);
    shell.frequency.exponentialRampToValueAtTime(baseFreq * 1.04, t0 + decay * 0.65);
    const shellGain = context.createGain();
    shellGain.gain.setValueAtTime(0.0001, t0);
    shellGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.22 * gain), t0 + 0.003);
    shellGain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay * 0.65);
    shell.connect(shellGain);
    shellGain.connect(destination);
    shell.start(t0);
    shell.stop(t0 + decay * 0.65 + 0.02);

    const slap = context.createBufferSource();
    slap.buffer = noise;
    const slapBand = context.createBiquadFilter();
    slapBand.type = 'bandpass';
    slapBand.frequency.setValueAtTime(520, t0);
    slapBand.Q.setValueAtTime(1.5, t0);
    const slapGain = context.createGain();
    slapGain.gain.setValueAtTime(0.0001, t0);
    slapGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.24 * gain), t0 + 0.002);
    slapGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.038);
    slap.connect(slapBand);
    slapBand.connect(slapGain);
    slapGain.connect(destination);
    slap.start(t0, Math.random() * 0.1);
    slap.stop(t0 + 0.045);
  }

  // 建国チャイムの 1 音 (基音 + 柔らかな倍音 + 澄んだ鐘の高次倍音)
  private scheduleChimeNote(
    context: AudioContext,
    destination: AudioNode,
    freq: number,
    t0: number,
    gain: number,
    decay: number,
  ): void {
    const partials: ReadonlyArray<readonly [OscillatorType, number, number, number]> = [
      ['sine', 1, 0.22, decay],
      ['triangle', 2, 0.065, decay * 0.45],
      ['sine', 2.996, 0.04, decay * 0.24],
    ];
    for (const [type, ratio, amp, dur] of partials) {
      const osc = context.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq * ratio, t0);
      const env = context.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(Math.max(0.0002, amp * gain), t0 + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(env);
      env.connect(destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }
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
