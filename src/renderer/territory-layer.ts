// その年の領土を、地球に貼るテクスチャに描く (earth.ts が地表に重ねる)。
// テクスチャは経緯度をそのまま縦横に並べたもので、earth-day.jpg と同じ座標で貼れる。
// 国は色面と、少し暗い縁の線で描く。広い国から描き、狭い国が上になる。
//
// 国の形は行ごとに三角形に分けて覚えておき、年が変わったら、その年の行だけを GPU で描き直す
// (画像を作って送り直すより速く、年送りの再生でも引っかからない)。
// 描く先は 2 枚ある。まとめた表示 (帝国などの全体を 1 色で塗る) と、分けた表示 (構成する国ごとに、全体の色の濃淡で塗る)。
// どちらを見せるかは縮尺で決まる (globe-view.ts)。地球に貼るのは、この 2 枚を混ぜ、さらに前の年の絵から
// 溶けるように切り替えた 1 枚 (年が変わるたびに、貼っていた絵を「前の絵」に回す)。
// 色は sRGB の値のまま、色面の濃さを掛けた形 (乗算済み) で入っている
import { pointInShape } from './territory-life';
import * as THREE from 'three';
import { labelPoint } from './label-point';
import { assignHues, assignShades, displayHue, findNeighbours, hslToRgb } from './territory-colors';
import type { Territories, YearGroups } from './territory-data';

const WIDTH = 4096;
const HEIGHT = 2048;
const FILL_ALPHA = 0.76; // 色面は縁の線より薄くし、半透明の表示でも国境が読めるようにする
const BORDER_HALF_WIDTH = (1.5 * 360) / WIDTH; // 縁の線の太さの半分 (度)。外側の半分はぼかして、色面の縁のぎざぎざを隠す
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

export type TerritoryView = 'merged' | 'split';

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
  usedAt: number; // 最後に描いたときの通し番号
}

const SHAPE_VERTEX = /* glsl */ `
attribute float across;
varying float vAcross;
void main() {
  vAcross = across;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// 縁の線は、中心から外へ向けてぼかす。色面は across が 0 なので、そのまま塗る
const SHAPE_FRAGMENT = /* glsl */ `
uniform vec4 uColor;
varying float vAcross;
void main() {
  gl_FragColor = vec4(uColor.rgb, uColor.a * (1.0 - smoothstep(0.4, 1.0, abs(vAcross))));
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
      uniforms: { uColor: { value: new THREE.Vector4() } },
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

  // 毎フレーム呼ぶ。split は分けたほうを見せる割合 (0〜1)。年の顔ぶれが変わって絵を描き直したら true
  update(dt: number, split: number): boolean {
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
    const paints = view === 'merged' ? this.topPaint : this.paintSplit();
    const color = this.shapeMaterial.uniforms.uColor.value as THREE.Vector4;
    this.draws++;
    this.scene.clear();
    this.groups[view].forEach((index, order) => {
      const shape = this.shapeOf(index);
      shape.usedAt = this.draws;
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
    this.clear(source.target);
    this.renderTo(source.target, this.scene, this.camera);
    this.trimShapes();
    return true;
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
    renderer.clear(true, false, false);
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(previous);
  }

  // 行の形を三角形に分けたもの。初めて描くときに作って覚えておく
  private shapeOf(index: number): Shape {
    let shape = this.shapes.get(index);
    if (!shape) {
      const { fill, border } = buildGeometry(this.data.shape(index));
      shape = { fill: new THREE.Mesh(fill, this.shapeMaterial), border: new THREE.Mesh(border, this.shapeMaterial), usedAt: 0 };
      shape.fill.frustumCulled = false;
      shape.border.frustumCulled = false;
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
  const borderAcross: number[] = [];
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
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length === 0) continue;
        // 線の向きに少し伸ばして、角のすき間を埋める
        const ex = (dx / length) * BORDER_HALF_WIDTH * 0.5;
        const ey = (dy / length) * BORDER_HALF_WIDTH * 0.5;
        const nx = (-dy / length) * BORDER_HALF_WIDTH;
        const ny = (dx / length) * BORDER_HALF_WIDTH;
        const at = borderPositions.length / 3;
        borderPositions.push(a.x - ex + nx, a.y - ey + ny, 0, a.x - ex - nx, a.y - ey - ny, 0, b.x + ex + nx, b.y + ey + ny, 0, b.x + ex - nx, b.y + ey - ny, 0);
        borderAcross.push(1, -1, 1, -1);
        borderIndex.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
      }
    }
  }
  const offsets: number[] = [];
  if (max > 180) offsets.push(-360);
  if (min < -180) offsets.push(360);
  return {
    fill: toGeometry(fillPositions, null, fillIndex, offsets),
    border: toGeometry(borderPositions, borderAcross, borderIndex, offsets),
  };
}

function toGeometry(positions: number[], across: number[] | null, index: number[], offsets: number[]): THREE.BufferGeometry {
  const count = positions.length / 3;
  const copies = offsets.length + 1;
  const allPositions = new Float32Array(positions.length * copies);
  const allAcross = new Float32Array(count * copies);
  const allIndex = new Uint32Array(index.length * copies);
  [0, ...offsets].forEach((offset, copy) => {
    for (let i = 0; i < count; i++) {
      allPositions[(copy * count + i) * 3] = positions[i * 3] + offset;
      allPositions[(copy * count + i) * 3 + 1] = positions[i * 3 + 1];
      allAcross[copy * count + i] = across ? across[i] : 0;
    }
    for (let i = 0; i < index.length; i++) allIndex[copy * index.length + i] = index[i] + copy * count;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(allPositions, 3));
  geometry.setAttribute('across', new THREE.BufferAttribute(allAcross, 1));
  geometry.setIndex(new THREE.BufferAttribute(allIndex, 1));
  return geometry;
}
