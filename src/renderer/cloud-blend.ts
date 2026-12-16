// 雲の画像の入れ替え。新しい時刻の雲が届いたら、いま見えている雲から一定の時間で線形に混ぜて入れ替える
// (過去の時刻へ戻したときなどに、雲が一瞬で切り替わらないように)。
// 混ぜた結果は GPU の描画先に持ち、地表の影、平らな雲、立体の雲はすべてそれを引く。
// 描画先は 2 枚を交互に使い、入れ替えの途中で次の雲が届いたら、そのとき見えている状態から混ぜ直す。
// 雲を風に沿って流すのもここで行う (cloud-flow.ts)。流している間は毎フレーム描き直す
import * as THREE from 'three';
import { flowLayers } from './cloud-flow';
import { FULLSCREEN_VS } from './glsl';
import { WIND_LOOKUP_GLSL, type WindUniforms } from './wind-texture';

export const CLOUD_BLEND_SECONDS = 1.5;

const BLEND_FS = /* glsl */ `
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform float uMix;
uniform float uFlow; // 1 で雲を風に沿って流す
uniform vec2 uFlowHours; // 重ねる 2 枚を、それぞれ風で何時間分ずらすか
uniform float uFlowSecond; // 2 枚目の割合
varying vec2 vUv;
${WIND_LOOKUP_GLSL}

const float DEGREES_PER_HOUR = 3600.0 / 111195.0; // 風速 1 m/s で 1 時間に進む角度 (度)

// 風で hours 時間分流れたあとに、この場所へ来る雲の位置
vec2 flowUv(vec2 uv, float hours) {
  vec2 lonLat = vec2(uv.x * 360.0 - 180.0, 90.0 - uv.y * 180.0);
  vec2 wind = windAt(lonLat);
  // 極の近くは経度の 1 度が短く、ずれが大きくなりすぎるので、流れを弱めて止める
  float nearPole = 1.0 - smoothstep(70.0, 86.0, abs(lonLat.y));
  float cosLat = max(cos(radians(lonLat.y)), 0.2);
  vec2 moved = vec2(wind.x / cosLat, wind.y) * DEGREES_PER_HOUR * hours * nearPole;
  return uv - vec2(moved.x / 360.0, -moved.y / 180.0);
}

void main() {
  float from = textureLod(uFrom, vUv, 0.0).r;
  float to;
  if (uFlow > 0.5) {
    float first = textureLod(uTo, flowUv(vUv, uFlowHours.x), 0.0).r;
    float second = textureLod(uTo, flowUv(vUv, uFlowHours.y), 0.0).r;
    to = mix(first, second, uFlowSecond);
  } else {
    to = textureLod(uTo, vUv, 0.0).r;
  }
  gl_FragColor = vec4(mix(from, to, uMix), 0.0, 0.0, 1.0);
}
`;

function cloudTarget(nx: number, ny: number): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(nx, ny, {
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.wrapS = THREE.RepeatWrapping;
  return target;
}

export class CloudBlend {
  private targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private shown = 0; // 見えているのは targets[shown]
  private incoming: THREE.DataTexture | null = null;
  private amount = 1; // 新しい雲の割合
  private dirty = false;
  private flowSpeed = 0; // 1 秒に、風で何時間分流すか。0 は流さない
  private flowSpan = 6; // 1 周期でずらす時間 (時間)
  private flowPosition = 0; // 周期の中の位置
  private readonly material = new THREE.ShaderMaterial({
    uniforms: {
      uFrom: { value: null },
      uTo: { value: null },
      uMix: { value: 1 },
      uFlow: { value: 0 },
      uFlowHours: { value: new THREE.Vector2() },
      uFlowSecond: { value: 0 },
      uWind: { value: null },
      uGrid: { value: new THREE.Vector4() },
      uGridSize: { value: new THREE.Vector2() },
    },
    vertexShader: FULLSCREEN_VS,
    fragmentShader: BLEND_FS,
    depthTest: false,
    depthWrite: false,
  });
  private readonly scene: THREE.Scene;
  private readonly camera = new THREE.Camera();

  constructor() {
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene = new THREE.Scene().add(quad);
  }

  // 見えている雲。届くまでは null
  get texture(): THREE.Texture | null {
    return this.targets?.[this.shown].texture ?? null;
  }

  // 新しい雲の割合 (0〜1)。入れ替えの途中でなければ 1
  get progress(): number {
    return this.amount;
  }

  // data は 1 画素 1 バイトの雲の濃さ。1 行目が北端、左端が経度 -180 度。
  // 見えている雲のテクスチャが替わるので、呼んだあとは texture を引き直す
  setData(nx: number, ny: number, data: Uint8Array): void {
    const texture = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, nx, ny, THREE.RedFormat, THREE.UnsignedByteType);
    // 流すときは画素の間を引くので、なめらかにつなぐ
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.needsUpdate = true;
    this.incoming?.dispose();
    this.incoming = texture;
    if (!this.targets || this.targets[0].width !== nx || this.targets[0].height !== ny) {
      // 初めての雲 (または大きさが変わったとき) は、混ぜずにそのまま出す
      this.targets?.forEach((target) => target.dispose());
      this.targets = [cloudTarget(nx, ny), cloudTarget(nx, ny)];
      this.shown = 0;
      this.amount = 1;
    } else {
      // いま見えている描画先を混ぜ始めの雲にして、もう 1 枚へ描く
      this.shown = 1 - this.shown;
      this.amount = 0;
    }
    this.dirty = true;
  }

  // 雲を流すのに使う風。雲と同じ時刻のものを渡す。値は wind の中身が替わると一緒に替わる
  setFlowWind(wind: WindUniforms): void {
    const { uniforms } = this.material;
    uniforms.uWind = wind.uWind;
    uniforms.uGrid = wind.uGrid;
    uniforms.uGridSize = wind.uGridSize;
    this.dirty = true;
  }

  // speed は 1 秒に風で何時間分流すか (0 で止めて元の雲に戻す)。span は 1 周期でずらす時間 (時間)。
  // span が大きいほど雲は遠くまで流れるが、重ねた 2 枚のずれが見えやすくなる
  setFlow(speed: number, span: number): void {
    this.flowSpeed = Math.max(0, speed);
    this.flowSpan = Math.max(0.1, span);
    this.dirty = true;
  }

  // 雲が流れているか (流すには風が要る)
  get flowing(): boolean {
    return this.flowSpeed > 0 && this.material.uniforms.uWind.value !== null;
  }

  // 毎フレーム呼ぶ。visible は雲が画面に出ているか (出ていない間は流さない)
  update(dt: number, visible: boolean): void {
    if (this.flowing && visible) {
      this.flowPosition = (this.flowPosition + (dt * this.flowSpeed) / this.flowSpan) % 1;
      this.dirty = true;
    }
    if (this.amount >= 1) return;
    this.amount = Math.min(1, this.amount + dt / CLOUD_BLEND_SECONDS);
    this.dirty = true;
  }

  // 画面を描く前に呼ぶ。描き直したら true
  render(renderer: THREE.WebGLRenderer): boolean {
    if (!this.dirty || !this.targets || !this.incoming) return false;
    const uniforms = this.material.uniforms;
    uniforms.uFrom.value = this.targets[1 - this.shown].texture;
    uniforms.uTo.value = this.incoming;
    uniforms.uMix.value = this.amount;
    uniforms.uFlow.value = this.flowing ? 1 : 0;
    if (this.flowing) {
      const layers = flowLayers(this.flowPosition, this.flowSpan);
      uniforms.uFlowHours.value.set(layers.hours[0], layers.hours[1]);
      uniforms.uFlowSecond.value = layers.secondWeight;
    }
    const previousTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.targets[this.shown]);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previousTarget);
    this.dirty = false;
    return true;
  }
}
