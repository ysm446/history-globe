// その年の領土を、地球に貼るテクスチャに描く (earth.ts が地表に重ねる)。
// テクスチャは経緯度をそのまま縦横に並べたもので、earth-day.jpg と同じ座標で貼れる。
// 国は色面と、少し暗い縁の線で描く。広い国から描き、狭い国が上になる。
//
// 国の形は行ごとに三角形に分けて覚えておき、年が変わったら、その年の行だけを GPU で描き直す
// (画像を作って送り直すより速く、年送りの再生でも引っかからない)。
// 描く先は 2 枚ある。まとめた表示 (帝国などの全体を 1 色で塗る) と、分けた表示 (構成する国ごとに、全体の色の濃淡で塗る)。
// どちらを見せるかは縮尺で決まる (globe-view.ts)。地球に貼るのは、この 2 枚を混ぜ、さらに前の年の絵から
// 溶けるように切り替えた 1 枚 (年が変わるたびに、貼っていた絵を「前の絵」に回す)。
// 色は sRGB の値のまま、色面の濃さを掛けた形 (乗算済み) で入っている。
//
// 塗り方は 2 つある (TerritoryStyle)。fill は国の中を同じ濃さで塗る。edge は縁を濃くし、内側へ向けて薄くする。
// edge は 3 回に分けて描く。(1) 国の中を薄く塗り、ステンシルに国の番号を書く。(2) 縁の線から内側へ伸ばした帯を、
// その国の番号の所にだけ描く。帯の奥行きを縁からの距離にして、いちばん近い縁の濃さが残るようにする。(3) 縁の線。
// 奥行きとステンシルが要るので、専用の 1 枚 (scratch) に描いてから、描く先へ写す
import { pointInShape } from './territory-life';
import * as THREE from 'three';
import { labelPoint } from './label-point';
import { assignHues, assignShades, displayHue, findNeighbours, hslToRgb } from './territory-colors';
import type { Territories, YearGroups } from './territory-data';
import { sameWindow, type DetailWindow } from './territory-detail';

const WIDTH = 4096;
const HEIGHT = 2048;
const FILL_ALPHA = 0.76; // 色面は縁の線より薄くし、半透明の表示でも国境が読めるようにする
const BORDER_HALF_PIXELS = 1.5; // 縁の線の太さの半分 (描く先の画素の数)。外側の半分はぼかして、色面の縁のぎざぎざを隠す
const DETAIL_BORDER_HALF_PIXELS = 2.2; // 寄ったときの絵では、画面の画素より細かいので少し太くする
const BORDER_DARKER = 0.3; // 縁の線は色面よりこれだけ暗くする (明るさ)
const FADE_SECONDS = 0.35; // 年が変わったとき、前の絵から溶けるように切り替える時間
const CACHE_LIMIT = 1500; // 形を覚えておく行の数。超えたら、しばらく描いていない行から捨てる
// 同じ全体に属する国の濃淡。[色相のずれ (度), 明るさのずれ]。色相のずれは、隣の全体と見分けられる範囲に収める
const SHADES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [9, 0.09],
  [-9, -0.09],
  [14, -0.04],
  [-14, 0.05],
  [0, 0.15],
];

const FLASH_STRENGTH = 0.55; // 持ち主が替わった所の光の強さ (0〜1)
const GLOW_DEGREES = 0.7; // edge の、縁から内側へ薄れていく幅 (緯度の度)。寄ったときは窓に合わせて狭める
const GLOW_PER_WINDOW = 0.013; // 寄ったときの幅は、窓の高さのこの割合まで
const GLOW_EDGE_ALPHA = 0.92; // edge の縁の濃さ
const GLOW_INNER_ALPHA = 0.1; // edge の、縁から離れた所の濃さ

export type TerritoryView = 'merged' | 'split';
export type TerritoryStyle = 'fill' | 'edge';

export interface TerritoryName {
  key: number; // entities の番号
  name: string;
  lon: number;
  lat: number;
  area: number; // km²
  war?: string; // 戦争中なら、その戦争の名前
}

interface Paint {
  hue: number;
  saturation: number;
  lightness: number;
}

interface Shape {
  fill: THREE.Mesh;
  border: THREE.Mesh;
  glow: THREE.Mesh; // edge の、縁から内側へ薄れる帯。形は border と同じ
  usedAt: number; // 最後に描いたときの通し番号
}

// 縁の線は、国境の線の上の点 (position) を、線の幅 (uHalfWidth、緯度の度) だけ横 (offset) へずらして帯にする。
// 幅を描くときに決めるので、世界全体の絵と寄ったときの絵で同じ形を使える。
// 経度 1 度は緯度が高いほど短いので、横へずらす分を広げて、地球の上で同じ太さにする
const SHAPE_VERTEX = /* glsl */ `
attribute float across;
attribute vec2 offset;
uniform float uHalfWidth;
varying float vAcross;
void main() {
  vAcross = across;
  vec2 shift = offset * uHalfWidth;
  shift.x /= max(cos(radians(position.y)), 0.2);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy + shift, 0.0, 1.0);
}`;

// 縁の線は、中心から外へ向けてぼかす。色面は across が 0 なので、そのまま塗る
const SHAPE_FRAGMENT = /* glsl */ `
uniform vec4 uColor;
varying float vAcross;
void main() {
  gl_FragColor = vec4(uColor.rgb, uColor.a * (1.0 - smoothstep(0.4, 1.0, abs(vAcross))));
}`;

// edge の帯。across は国の内側が正。奥行きを縁 (線分) からの距離にして、いちばん近い縁の帯だけが残るようにする。
// 帯は線分の両端から幅の分だけ先へ伸ばし、端のまわりは丸く測る (角で四角い継ぎ目が出ないように)。
// along は [端の向き (始点 -1、終点 1), 線分の長さ, 線分の向き x, y]
const GLOW_VERTEX = /* glsl */ `
attribute float across;
attribute vec2 offset;
attribute vec4 along;
uniform float uHalfWidth;
varying float vAcross;
varying float vRun; // 線分に沿った位置 (幅が 1。始点が 0)
varying float vLength; // 線分の長さ (幅が 1)
void main() {
  vAcross = across;
  vLength = along.y / uHalfWidth;
  vRun = along.x < 0.0 ? -1.0 : vLength + 1.0;
  vec2 shift = (offset + along.zw * along.x * 0.5) * uHalfWidth;
  shift.x /= max(cos(radians(position.y)), 0.2);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy + shift, 0.0, 1.0);
}`;

const GLOW_FRAGMENT = /* glsl */ `
uniform vec4 uColor;
uniform vec2 uAlpha; // 縁の濃さ、内側の濃さ
varying float vAcross;
varying float vRun;
varying float vLength;
void main() {
  if (vAcross < 0.0) discard;
  float beyond = max(max(-vRun, vRun - vLength), 0.0);
  float far = length(vec2(vAcross, beyond));
  if (far >= 1.0) discard;
  gl_FragDepth = far * 0.998;
  float near = 1.0 - far;
  float alpha = mix(uAlpha.y, uAlpha.x, near * near);
  gl_FragColor = vec4(uColor.rgb * alpha, alpha);
}`;

// edge の国の中。薄く塗る (乗算済みの色をそのまま書く)
const FLAT_FRAGMENT = /* glsl */ `
uniform vec4 uColor;
void main() {
  gl_FragColor = vec4(uColor.rgb * uColor.a, uColor.a);
}`;

const MIX_FRAGMENT = /* glsl */ `
uniform sampler2D uPrevious;
uniform sampler2D uMerged;
uniform sampler2D uSplit;
uniform float uSplitAmount;
uniform float uFade;
uniform float uFlash;
varying vec2 vUv;
void main() {
  vec4 now = uSplitAmount <= 0.0 ? texture2D(uMerged, vUv)
    : uSplitAmount >= 1.0 ? texture2D(uSplit, vUv)
    : mix(texture2D(uMerged, vUv), texture2D(uSplit, vUv), uSplitAmount);
  if (uFade >= 1.0) {
    gl_FragColor = now;
    return;
  }
  vec4 previous = texture2D(uPrevious, vUv);
  vec4 mixed = mix(previous, now, uFade);
  // 持ち主が替わった所 (前の絵と色が違う所) を、溶ける間だけ白く光らせる
  float changed = smoothstep(0.1, 0.35, distance(previous, now));
  gl_FragColor = mix(mixed, vec4(1.0), changed * sin(3.14159265 * uFade) * uFlash);
}`;

function plainTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
}

export class TerritoryLayer {
  private readonly camera = new THREE.OrthographicCamera(-180, 180, 90, -90, -1, 1);
  private readonly scene = new THREE.Scene();
  private readonly shapeMaterial: THREE.ShaderMaterial;
  // edge で使う材質。国の中、内側へ薄れる帯、縁の線
  private readonly flatMaterial: THREE.ShaderMaterial;
  private readonly glowMaterial: THREE.ShaderMaterial;
  private readonly edgeBorderMaterial: THREE.ShaderMaterial;
  private scratch: THREE.WebGLRenderTarget | null = null; // edge を描く 1 枚 (奥行きとステンシルつき)
  private style: TerritoryStyle = 'fill';
  private readonly shapes = new Map<number, Shape>();
  private readonly sources: Record<TerritoryView, { target: THREE.WebGLRenderTarget | null; drawnKey: string }> = {
    merged: { target: null, drawnKey: '' },
    split: { target: null, drawnKey: '' },
  };
  // 地球に貼る絵。outputs[shown] が今の絵で、もう一方は溶かす元の、前の絵
  private readonly outputs: THREE.WebGLRenderTarget[];
  private shown = 0;
  private readonly mixMaterial: THREE.ShaderMaterial;
  private readonly mixScene = new THREE.Scene();
  private readonly mixCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private fade = 1;
  private flash = 0;
  // 寄ったときに、カメラの見ている辺りだけを細かく描いた絵。details[detailShown] が今の絵で、もう一方は溶かす元
  private details: THREE.WebGLRenderTarget[] | null = null;
  private detailShown = 0;
  private detailFade = 1;
  private detailWindow: DetailWindow | null = null; // 描きたい窓
  private detailDrawn: { window: DetailWindow; view: TerritoryView; key: string } | null = null;
  private mixedSplit = -1; // 今の絵を作ったときの、分けたほうの割合
  private mixedKey = '';
  private draws = 0;

  private readonly points = new Map<number, { lon: number; lat: number }>(); // 行ごとの名前の位置
  private readonly hues = new Map<number, number>(); // 国 (entities の番号) ごとの、前に決めた色相
  private groups: YearGroups = { merged: [], split: [], owner: new Map() };
  private yearKey = '';
  private topPaint = new Map<number, Paint>(); // まとめた表示の行ごとの色
  private splitPaint: Map<number, Paint> | null = null; // 分けた表示の行ごとの色。使うときに決める

  constructor(
    private readonly data: Territories,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    this.shapeMaterial = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Vector4() }, uHalfWidth: { value: 0 } },
      vertexShader: SHAPE_VERTEX,
      fragmentShader: SHAPE_FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      // 色は乗算済みで足していく。濃さは、下の絵を隠す分として積む
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    // 縁の線は、上に重なっている国 (番号が大きい) の中には描かない
    this.edgeBorderMaterial = this.shapeMaterial.clone();
    this.edgeBorderMaterial.stencilWrite = true; // ステンシルの判定を有効にする (書き換えはしない)
    this.edgeBorderMaterial.stencilWriteMask = 0;
    this.edgeBorderMaterial.stencilFunc = THREE.GreaterEqualStencilFunc;
    this.flatMaterial = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Vector4() }, uHalfWidth: { value: 0 } },
      vertexShader: SHAPE_VERTEX,
      fragmentShader: FLAT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    });
    this.glowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Vector4() },
        uHalfWidth: { value: 0 },
        uAlpha: { value: new THREE.Vector2(GLOW_EDGE_ALPHA, GLOW_INNER_ALPHA) },
      },
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
      depthTest: true,
      depthWrite: true,
      depthFunc: THREE.LessDepth,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
      stencilWrite: true,
      stencilWriteMask: 0,
      stencilFunc: THREE.EqualStencilFunc,
    });
    this.outputs = [0, 1].map(() => {
      const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.RepeatWrapping,
        anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
      });
      return target;
    });
    this.mixMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uPrevious: { value: null },
        uMerged: { value: null },
        uSplit: { value: null },
        uSplitAmount: { value: 0 },
        uFade: { value: 1 },
        uFlash: { value: 0 },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: MIX_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.mixScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mixMaterial));
    this.clear(this.outputs[0]);
    this.clear(this.outputs[1]);
  }

  // 地球に貼る絵。年が変わると別のテクスチャに替わるので、毎フレーム取り直す
  get texture(): THREE.Texture {
    return this.outputs[this.shown].texture;
  }

  // 見る年を決める。前の年と同じ顔ぶれなら何もしない。絵は update で描く。
  // flash は、持ち主が替わった所を光らせるか (年が少し進んだとき。大きく飛んだときは全体が光るので付けない)
  setYear(year: number, flash = false): void {
    const groups = this.data.groupsAt(year);
    const key = `${groups.merged.join(',')}|${groups.split.join(',')}`;
    if (key === this.yearKey) return;
    this.flash = flash ? FLASH_STRENGTH : 0;
    this.yearKey = key;
    this.groups = groups;
    this.splitPaint = null;
    // 色相は、まとめた表示の国どうしで隣と離す。分けた表示は、属する全体の色相の濃淡にする
    const outlines = new Map(groups.merged.map((index) => [index, this.data.shape(index)]));
    const hues = assignHues(groups.merged, findNeighbours(outlines), (index) => this.data.records[index].e, this.hues);
    this.topPaint = new Map(
      groups.merged.map((index) => {
        const entity = this.data.records[index].e;
        return [index, { hue: hues.get(index)!, saturation: 0.48 + (entity % 3) * 0.06, lightness: 0.54 + (entity % 2) * 0.05 }];
      }),
    );
  }

  // 塗り方を替える。絵は update で描き直し、前の絵から溶かす
  setStyle(style: TerritoryStyle): void {
    if (style === this.style) return;
    this.style = style;
    this.sources.merged.drawnKey = '';
    this.sources.split.drawnKey = '';
    this.detailDrawn = null;
    this.shown = 1 - this.shown;
    this.fade = 0;
    this.flash = 0;
  }

  // 寄ったときに細かく描く範囲を決める (territory-detail.ts)。null で使わない
  setDetailWindow(window: DetailWindow | null): void {
    this.detailWindow = window;
  }

  // 細かく描いた絵と、それを貼る範囲。rect は [西の端の u, 南の端の v, 幅の逆数, 高さの逆数] (世界全体の絵の座標)
  get detail(): { texture: THREE.Texture; previous: THREE.Texture; fade: number; rect: [number, number, number, number] } | null {
    if (!this.details || !this.detailDrawn || !this.detailWindow) return null;
    const { lon0, lat0, lonSpan, latSpan } = this.detailDrawn.window;
    return {
      texture: this.details[this.detailShown].texture,
      previous: this.details[1 - this.detailShown].texture,
      fade: this.detailFade,
      rect: [(lon0 + 180) / 360, (lat0 + 90) / 180, 360 / lonSpan, 180 / latSpan],
    };
  }

  // 細かい絵を、今の年と窓に合わせる。年だけが変わったときは、前の絵から溶かす
  private updateDetail(dt: number, split: number): void {
    const window = this.detailWindow;
    if (!window) {
      this.detailDrawn = null;
      return;
    }
    const view: TerritoryView = split > 0.5 ? 'split' : 'merged';
    const drawn = this.detailDrawn;
    if (drawn && drawn.key === this.yearKey && drawn.view === view && sameWindow(drawn.window, window)) {
      this.detailFade = Math.min(1, this.detailFade + dt / FADE_SECONDS);
      return;
    }
    this.details ??= [0, 1].map(
      () =>
        new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          anisotropy: Math.min(8, this.renderer.capabilities.getMaxAnisotropy()),
        }),
    );
    const melt = drawn !== null && drawn.view === view && sameWindow(drawn.window, window);
    if (melt) this.detailShown = 1 - this.detailShown;
    this.detailFade = melt ? 0 : 1;
    this.detailDrawn = { window, view, key: this.yearKey };
    const target = this.details[this.detailShown];
    const camera = new THREE.OrthographicCamera(window.lon0, window.lon0 + window.lonSpan, window.lat0 + window.latSpan, window.lat0, -1, 1);
    // 日付変更線をまたぐ窓は、はみ出した分をもう一度描く
    const again = window.lon0 + window.lonSpan > 180 && window.lonSpan < 360;
    this.paint(
      target,
      view,
      camera,
      (DETAIL_BORDER_HALF_PIXELS * window.latSpan) / HEIGHT,
      Math.min(GLOW_DEGREES, window.latSpan * GLOW_PER_WINDOW),
      again,
    );
  }

  // 毎フレーム呼ぶ。split は分けたほうを見せる割合 (0〜1)。年の顔ぶれが変わって絵を描き直したら true
  update(dt: number, split: number): boolean {
    const changed = this.mixGlobal(dt, split);
    this.updateDetail(dt, split);
    return changed;
  }

  private mixGlobal(dt: number, split: number): boolean {
    const changed = this.mixedKey !== this.yearKey;
    if (changed) {
      // 貼っていた絵を「前の絵」に回し、そこから溶けるように切り替える
      this.shown = 1 - this.shown;
      this.fade = 0;
      this.mixedKey = this.yearKey;
    }
    let drawn = false;
    if (split < 1) drawn = this.draw('merged') || drawn;
    if (split > 0) drawn = this.draw('split') || drawn;
    if (this.fade >= 1 && !drawn && split === this.mixedSplit) return changed;
    this.fade = Math.min(1, this.fade + dt / FADE_SECONDS);
    this.mixedSplit = split;
    const uniforms = this.mixMaterial.uniforms;
    uniforms.uPrevious.value = this.outputs[1 - this.shown].texture;
    uniforms.uMerged.value = this.sources.merged.target?.texture ?? null;
    uniforms.uSplit.value = this.sources.split.target?.texture ?? null;
    uniforms.uSplitAmount.value = split;
    uniforms.uFade.value = this.fade;
    uniforms.uFlash.value = this.flash;
    this.renderTo(this.outputs[this.shown], this.mixScene, this.mixCamera);
    return changed;
  }

  // view の絵が今の年のものになっているようにする。描き直したら true
  private draw(view: TerritoryView): boolean {
    const source = this.sources[view];
    if (source.drawnKey === this.yearKey && source.target) return false;
    source.target ??= plainTarget();
    source.drawnKey = this.yearKey;
    this.paint(source.target, view, this.camera, (BORDER_HALF_PIXELS * 180) / HEIGHT, GLOW_DEGREES, false);
    return true;
  }

  // view の国を target に描く。borderHalf は縁の線の太さの半分、glow は edge の薄れていく幅 (どちらも緯度の度)。
  // again は、camera を 360 度西へずらしてもう一度描くか (日付変更線をまたぐ窓)
  private paint(target: THREE.WebGLRenderTarget, view: TerritoryView, camera: THREE.OrthographicCamera, borderHalf: number, glow: number, again: boolean): void {
    const edge = this.style === 'edge';
    this.fillScene(view);
    this.shapeMaterial.uniforms.uHalfWidth.value = borderHalf;
    this.edgeBorderMaterial.uniforms.uHalfWidth.value = borderHalf;
    this.glowMaterial.uniforms.uHalfWidth.value = glow;
    let canvas = target;
    if (edge) {
      this.scratch ??= new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
        depthBuffer: true,
        stencilBuffer: true,
        magFilter: THREE.NearestFilter,
        minFilter: THREE.NearestFilter,
      });
      canvas = this.scratch;
    }
    this.clear(canvas);
    this.renderTo(canvas, this.scene, camera);
    if (again) {
      camera.left -= 360;
      camera.right -= 360;
      camera.updateProjectionMatrix();
      this.renderTo(canvas, this.scene, camera);
    }
    if (edge) {
      // 描いた 1 枚を、そのまま描く先へ写す
      const uniforms = this.mixMaterial.uniforms;
      uniforms.uMerged.value = canvas.texture;
      uniforms.uSplitAmount.value = 0;
      uniforms.uFade.value = 1;
      this.renderTo(target, this.mixScene, this.mixCamera);
    }
    this.trimShapes();
  }

  // view の国の形を、描く順と色を決めて場面に並べる
  private fillScene(view: TerritoryView): void {
    const paints = view === 'merged' ? this.topPaint : this.paintSplit();
    const color = this.shapeMaterial.uniforms.uColor.value as THREE.Vector4;
    this.draws++;
    this.scene.clear();
    const rows = this.groups[view];
    if (this.style === 'edge') {
      rows.forEach((index, order) => {
        const shape = this.shapeOf(index);
        shape.usedAt = this.draws;
        const { hue, saturation, lightness } = paints.get(index)!;
        const fill = hslToRgb(displayHue(hue), Math.min(1, saturation + 0.12), lightness);
        const border = hslToRgb(displayHue(hue), saturation, Math.max(0.08, lightness - BORDER_DARKER));
        // ステンシルに書く国の番号。上に描く国ほど大きい。255 を超える分は、近い順番の国と同じ番号になる
        const id = 1 + Math.floor((order * 254) / Math.max(rows.length, 254));
        const use = (mesh: THREE.Mesh, material: THREE.ShaderMaterial, renderOrder: number, rgb: number[], alpha: number) => {
          mesh.material = material;
          mesh.renderOrder = renderOrder;
          mesh.onBeforeRender = () => {
            (material.uniforms.uColor.value as THREE.Vector4).set(rgb[0], rgb[1], rgb[2], alpha);
            material.stencilRef = id;
            material.uniformsNeedUpdate = true;
          };
          this.scene.add(mesh);
        };
        use(shape.fill, this.flatMaterial, order, fill, GLOW_INNER_ALPHA);
        use(shape.glow, this.glowMaterial, rows.length + order, fill, 1);
        use(shape.border, this.edgeBorderMaterial, rows.length * 2 + order, border, 1);
      });
      return;
    }
    rows.forEach((index, order) => {
      const shape = this.shapeOf(index);
      shape.usedAt = this.draws;
      shape.fill.material = this.shapeMaterial;
      shape.border.material = this.shapeMaterial;
      const { hue, saturation, lightness } = paints.get(index)!;
      const fill = hslToRgb(displayHue(hue), saturation, lightness);
      const border = hslToRgb(displayHue(hue), saturation, Math.max(0.08, lightness - BORDER_DARKER));
      // 色は 1 つの材質を使い回し、描く直前に入れる
      shape.fill.renderOrder = order * 2;
      shape.fill.onBeforeRender = () => {
        color.set(fill[0], fill[1], fill[2], FILL_ALPHA);
        this.shapeMaterial.uniformsNeedUpdate = true;
      };
      shape.border.renderOrder = order * 2 + 1;
      shape.border.onBeforeRender = () => {
        color.set(border[0], border[1], border[2], 1);
        this.shapeMaterial.uniformsNeedUpdate = true;
      };
      this.scene.add(shape.fill, shape.border);
    });
  }

  private renderTo(target: THREE.WebGLRenderTarget, scene: THREE.Scene, camera: THREE.Camera): void {
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(previous);
    renderer.autoClear = autoClear;
  }

  private clear(target: THREE.WebGLRenderTarget): void {
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    const color = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(previous);
  }

  // 行の形を三角形に分けたもの。初めて描くときに作って覚えておく
  private shapeOf(index: number): Shape {
    let shape = this.shapes.get(index);
    if (!shape) {
      const { fill, border } = buildGeometry(this.data.shape(index));
      shape = {
        fill: new THREE.Mesh(fill, this.shapeMaterial),
        border: new THREE.Mesh(border, this.shapeMaterial),
        glow: new THREE.Mesh(border, this.glowMaterial),
        usedAt: 0,
      };
      shape.fill.frustumCulled = false;
      shape.border.frustumCulled = false;
      shape.glow.frustumCulled = false;
      this.shapes.set(index, shape);
    }
    return shape;
  }

  private trimShapes(): void {
    if (this.shapes.size <= CACHE_LIMIT) return;
    const oldest = [...this.shapes].sort((a, b) => a[1].usedAt - b[1].usedAt).slice(0, this.shapes.size - CACHE_LIMIT);
    for (const [index, shape] of oldest) {
      if (shape.usedAt === this.draws) break; // 今描いた行は捨てない
      shape.fill.geometry.dispose();
      shape.border.geometry.dispose();
      this.shapes.delete(index);
    }
  }

  private paintSplit(): Map<number, Paint> {
    if (this.splitPaint) return this.splitPaint;
    const { split, owner } = this.groups;
    const members = split.filter((index) => owner.has(index));
    const outlines = new Map(members.map((index) => [index, this.data.shape(index)]));
    // 濃淡は、同じ全体に属する隣どうしで変える
    const neighbours = findNeighbours(outlines);
    for (const [index, others] of neighbours) {
      for (const other of others) if (owner.get(other) !== owner.get(index)) others.delete(other);
    }
    const shades = assignShades(members, neighbours, SHADES.length);
    this.splitPaint = new Map(
      split.map((index) => {
        const top = owner.get(index);
        if (top === undefined) return [index, this.topPaint.get(index)!];
        const base = this.topPaint.get(top)!;
        const [hueShift, lightShift] = SHADES[shades.get(index) ?? 0];
        return [index, { hue: base.hue + hueShift, saturation: base.saturation, lightness: base.lightness + lightShift }];
      }),
    );
    return this.splitPaint;
  }

  // 今の年の国名と、名前を置く位置。広い国から順。同じ国の行が複数あるときは、広いほうだけ
  // 今の年の、その国 (entities の番号) の行。なければ -1。複数あるときは広いほう
  recordOf(entity: number, view: TerritoryView): number {
    return this.groups[view].find((index) => this.data.records[index].e === entity) ?? -1;
  }

  // 今の年の、その国 (entities の番号) の塗りの色 (色相は度、彩度と明るさは 0〜1)。出ていなければ null。
  paintOf(entity: number, view: TerritoryView): { hue: number; saturation: number; lightness: number } | null {
    let record = this.recordOf(entity, view);
    if (record < 0) {
      // 構成する国か、別の全体に含まれる全体 (どちらの表示にも、そのままでは出ていない)。
      // その国の行か、それに属する行のうち、いちばん広いものの色にする
      const member = this.groups.split.find((index) => this.data.records[index].e === entity || this.data.records[index].memberOf?.includes(entity));
      if (member !== undefined) record = view === 'merged' ? (this.groups.owner.get(member) ?? member) : member;
    }
    if (record < 0) return null;
    const paint = (view === 'split' ? this.paintSplit() : this.topPaint).get(record);
    return paint ? { hue: displayHue(paint.hue), saturation: paint.saturation, lightness: paint.lightness } : null;
  }

  // 今の年に、その地点を領土にしている国の行。なければ -1。重なっているときは狭いほう (上に描いているほう)
  recordAt(lon: number, lat: number, view: TerritoryView): number {
    const rows = this.groups[view];
    for (let i = rows.length - 1; i >= 0; i--) {
      if (pointInShape(lon, lat, this.data.shape(rows[i]))) return rows[i];
    }
    return -1;
  }

  // atWar は、戦争中の国 (entities の番号) と戦争の名前。まとめた表示では、構成する国が戦争中なら全体も戦争中とする
  names(view: TerritoryView, atWar?: ReadonlyMap<number, string>): TerritoryName[] {
    const wars = new Map(atWar);
    if (atWar && view === 'merged') {
      for (const [member, top] of this.groups.owner) {
        const war = atWar.get(this.data.records[member].e);
        const whole = this.data.records[top].e;
        if (war && !wars.has(whole)) wars.set(whole, war);
      }
    }
    const seen = new Set<number>();
    const names: TerritoryName[] = [];
    for (const index of this.groups[view]) {
      const record = this.data.records[index];
      if (seen.has(record.e)) continue;
      seen.add(record.e);
      let point = this.points.get(index);
      if (!point) {
        point = labelPoint(this.data.shape(index));
        this.points.set(index, point);
      }
      names.push({ key: record.e, name: this.data.name(index), lon: point.lon, lat: point.lat, area: record.area, war: wars.get(record.e) });
    }
    return names;
  }
}

// 国の形 (多角形 → 輪 → 経度, 緯度を交互に並べた配列) を、色面の三角形と、縁の線の帯にする。
// 日付変更線をまたぐ形は経度をつなげ、はみ出した分を反対の端にも描く
function buildGeometry(polygons: number[][][]): { fill: THREE.BufferGeometry; border: THREE.BufferGeometry } {
  const fillPositions: number[] = [];
  const fillIndex: number[] = [];
  const borderPositions: number[] = [];
  const borderOffsets: number[] = []; // 線の上の点から、帯の角までのずらし方 (線の幅の半分が 1)
  const borderAcross: number[] = [];
  const borderAlong: number[] = []; // 頂点ごとに [端の向き, 線分の長さ, 線分の向き x, y] (edge の帯が使う)
  const borderIndex: number[] = [];
  let min = Infinity;
  let max = -Infinity;
  for (const polygon of polygons) {
    let anchor = 0; // 外周の最初の経度。穴はこの近くへ寄せる
    const rings = polygon.map((ring, ringIndex) => {
      const points: THREE.Vector2[] = [];
      let shift = 0;
      for (let i = 0; i < ring.length; i += 2) {
        if (i === 0) {
          if (ringIndex === 0) anchor = ring[0];
          else shift = Math.round((anchor - ring[0]) / 360) * 360;
        } else {
          const step = ring[i] - ring[i - 2];
          if (step > 180) shift -= 360;
          else if (step < -180) shift += 360;
        }
        const x = ring[i] + shift;
        min = Math.min(min, x);
        max = Math.max(max, x);
        points.push(new THREE.Vector2(x, ring[i + 1]));
      }
      return points;
    });
    const base = fillPositions.length / 3;
    for (const ring of rings) for (const point of ring) fillPositions.push(point.x, point.y, 0);
    for (const face of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) {
      fillIndex.push(base + face[0], base + face[1], base + face[2]);
    }
    rings.forEach((ring, ringIndex) => {
      // across は国の内側を正にする。左回りの輪は進む向きの左が輪の中で、穴では輪の外が国の内側
      let twice = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        twice += a.x * b.y - b.x * a.y;
      }
      const inside = twice > 0 === (ringIndex === 0) ? 1 : -1;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length === 0) continue;
        // 線の向きに少し伸ばして、角のすき間を埋める
        const ex = (dx / length) * 0.5;
        const ey = (dy / length) * 0.5;
        const nx = -dy / length;
        const ny = dx / length;
        const at = borderPositions.length / 3;
        borderPositions.push(a.x, a.y, 0, a.x, a.y, 0, b.x, b.y, 0, b.x, b.y, 0);
        borderOffsets.push(-ex + nx, -ey + ny, -ex - nx, -ey - ny, ex + nx, ey + ny, ex - nx, ey - ny);
        borderAcross.push(inside, -inside, inside, -inside);
        // 長さは、経度 1 度が緯度の高い所で短くなる分を縮めて、幅と同じ物差しにする
        const run = Math.hypot(dx * Math.max(Math.cos(((a.y + b.y) * Math.PI) / 360), 0.2), dy);
        const ux = dx / length;
        const uy = dy / length;
        borderAlong.push(-1, run, ux, uy, -1, run, ux, uy, 1, run, ux, uy, 1, run, ux, uy);
        borderIndex.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
      }
    });
  }
  const offsets: number[] = [];
  if (max > 180) offsets.push(-360);
  if (min < -180) offsets.push(360);
  return {
    fill: toGeometry(fillPositions, null, null, null, fillIndex, offsets),
    border: toGeometry(borderPositions, borderAcross, borderOffsets, borderAlong, borderIndex, offsets),
  };
}

function toGeometry(
  positions: number[],
  across: number[] | null,
  shifts: number[] | null,
  along: number[] | null,
  index: number[],
  offsets: number[],
): THREE.BufferGeometry {
  const count = positions.length / 3;
  const copies = offsets.length + 1;
  const allPositions = new Float32Array(positions.length * copies);
  const allAcross = new Float32Array(count * copies);
  const allShifts = new Float32Array(count * copies * 2);
  const allAlong = along ? new Float32Array(count * copies * 4) : null;
  if (allAlong && along) for (let copy = 0; copy < copies; copy++) allAlong.set(along, copy * count * 4);
  const allIndex = new Uint32Array(index.length * copies);
  [0, ...offsets].forEach((offset, copy) => {
    for (let i = 0; i < count; i++) {
      allPositions[(copy * count + i) * 3] = positions[i * 3] + offset;
      allPositions[(copy * count + i) * 3 + 1] = positions[i * 3 + 1];
      allAcross[copy * count + i] = across ? across[i] : 0;
      if (shifts) {
        allShifts[(copy * count + i) * 2] = shifts[i * 2];
        allShifts[(copy * count + i) * 2 + 1] = shifts[i * 2 + 1];
      }
    }
    for (let i = 0; i < index.length; i++) allIndex[copy * index.length + i] = index[i] + copy * count;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(allPositions, 3));
  geometry.setAttribute('across', new THREE.BufferAttribute(allAcross, 1));
  geometry.setAttribute('offset', new THREE.BufferAttribute(allShifts, 2));
  if (allAlong) geometry.setAttribute('along', new THREE.BufferAttribute(allAlong, 4));
  geometry.setIndex(new THREE.BufferAttribute(allIndex, 1));
  return geometry;
}
