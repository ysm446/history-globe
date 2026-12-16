// 風場テクスチャと、風を引くシェーダーの共有部分。雲を風に沿って流すのに使う (cloud-blend.ts)

import * as THREE from 'three';
import { WindField } from './wind';

// 風場 (u, v) を半精度浮動小数点テクスチャに焼く。補間は GPU のバイリニアフィルタに任せる
function createWindDataTexture(wind: WindField): THREE.DataTexture {
  const { nx, ny, uValues: u, vValues: v } = wind;
  const data = new Uint16Array(nx * ny * 4);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let k = 0; k < nx * ny; k++) {
    data[k * 4] = THREE.DataUtils.toHalfFloat(u[k]);
    data[k * 4 + 1] = THREE.DataUtils.toHalfFloat(v[k]);
    data[k * 4 + 2] = 0;
    data[k * 4 + 3] = one;
  }
  const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = THREE.RepeatWrapping; // 経度方向は日付変更線をまたいで補間する
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export interface WindUniforms {
  uWind: { value: THREE.DataTexture | null }; // 風データが届くまでは null
  uGrid: { value: THREE.Vector4 }; // lo1, la1, dx, dy
  uGridSize: { value: THREE.Vector2 }; // nx, ny
}

export function createWindUniforms(): WindUniforms {
  return {
    uWind: { value: null },
    uGrid: { value: new THREE.Vector4() },
    uGridSize: { value: new THREE.Vector2() },
  };
}

// wind が null なら風をなくす
export function updateWindUniforms(uniforms: WindUniforms, wind: WindField | null): void {
  uniforms.uWind.value?.dispose();
  uniforms.uWind.value = wind && createWindDataTexture(wind);
  if (!wind) return;
  uniforms.uGrid.value.set(wind.lo1, wind.la1, wind.dx, wind.dy);
  uniforms.uGridSize.value.set(wind.nx, wind.ny);
}

// 経緯度から風 (u, v) を引く (m/s。u は東向き、v は北向き)
export const WIND_LOOKUP_GLSL = /* glsl */ `
uniform sampler2D uWind;
uniform vec4 uGrid;
uniform vec2 uGridSize;
vec2 windAt(vec2 lonlat) {
  float c = mod(lonlat.x - uGrid.x, 360.0) / uGrid.z;
  float r = (uGrid.y - lonlat.y) / uGrid.w;
  return texture2D(uWind, vec2((c + 0.5) / uGridSize.x, (r + 0.5) / uGridSize.y)).xy;
}
`;
