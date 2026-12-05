/**
 * Three.js TSL (Three Shading Language) WebGPU + WebGL2 Node Materials:
 *  - Hex-Tiled Zero-Repetition Centimeter Terrain Material (adapted from Fableflight terrain.wgsl)
 *  - Fableflight `hornet_paint` Multi-View Projected & UV-Mapped Aircraft Material (`plane.wgsl`)
 *  - Physical Rayleigh/Mie Sky, Stars & Silver-Lined Cumulus/Cirrus Cloud Dome
 *  - Analytic 5-Wave Gerstner Ocean Surface & Night-Lit City Architecture
 */

import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  attribute,
  float,
  vec2,
  vec3,
  vec4,
  uv,
  texture,
  positionGeometry,
  positionLocal,
  positionWorld,
  normalGeometry,
  normalLocal,
  normalWorld,
  normalWorldGeometry,
  modelWorldMatrix,
  cameraViewMatrix,
  cameraPosition,
  time,
  mix,
  smoothstep,
  clamp,
  dot,
  normalize,
  pow,
  abs,
  sin,
  cos,
  max,
  min,
  fract,
  floor,
} from 'three/tsl';
import { computeAerialPerspectiveNode } from './atmosphere';

export function createAtmosphereUniforms() {
  return {
    uSunDir: uniform(new THREE.Vector3(0.5, 0.7, -0.5).normalize()),
    uSunColor: uniform(new THREE.Color(0xfff4e0)),
    uHorizonColor: uniform(new THREE.Color(0x8bb6db)),
    uNightFactor: uniform(0.0),
    uCloudCoverage: uniform(0.38),
    uWindOffset: uniform(new THREE.Vector2(0, 0)),
    uRainIntensity: uniform(0.0),
    uGroundOriginAlt: uniform(0.0),
  };
}

export type AtmosphereUniforms = ReturnType<typeof createAtmosphereUniforms>;

// Deterministic periodic 2D hash for seamless tileable textures
function tileHash(ix: number, iy: number, period: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = Math.imul(px, 374761393) + Math.imul(py, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileHash2(ix: number, iy: number, period: number, salt: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableNoise(u: number, v: number, freq: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = tileHash(ix, iy, freq);
  const b = tileHash(ix + 1, iy, freq);
  const c = tileHash(ix, iy + 1, freq);
  const d = tileHash(ix + 1, iy + 1, freq);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileablePebbles(u: number, v: number, cells: number): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let minD1 = 9.0;
  let minD2 = 9.0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const jx = tileHash2(cx, cy, cells, 17);
      const jy = tileHash2(cx, cy, cells, 53);
      const px = cx + 0.18 + jx * 0.64;
      const py = cy + 0.18 + jy * 0.64;
      const d = Math.hypot(x - px, y - py);
      if (d < minD1) {
        minD2 = minD1;
        minD1 = d;
      } else if (d < minD2) {
        minD2 = d;
      }
    }
  }
  const edge = Math.max(0, Math.min(1, (minD2 - minD1) * 1.9));
  return Math.pow(edge, 0.55);
}

let cachedCloudNoiseTex: THREE.DataTexture | null = null;
export function getCloudNoiseTexture(): THREE.DataTexture {
  if (cachedCloudNoiseTex) return cachedCloudNoiseTex;
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro =
        tileableNoise(u, v, 4) * 0.48 +
        tileableNoise(u, v, 8) * 0.28 +
        tileableNoise(u, v, 16) * 0.15 +
        tileableNoise(u, v, 32) * 0.09;
      const fine =
        tileableNoise(u, v, 12) * 0.52 +
        tileableNoise(u, v, 24) * 0.30 +
        tileableNoise(u, v, 48) * 0.18;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(Math.min(1, Math.max(0, macro)) * 255);
      data[idx + 1] = Math.round(Math.min(1, Math.max(0, fine)) * 255);
      data[idx + 2] = data[idx];
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  cachedCloudNoiseTex = tex;
  return tex;
}

let cachedDetailAtlasTex: THREE.DataTexture | null = null;
export function getTerrainDetailAtlasTexture(): THREE.DataTexture {
  if (cachedDetailAtlasTex) return cachedDetailAtlasTex;
  const size = 512;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ay = v * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      const rVal =
        tileableNoise(u, v, 8) * 0.28 +
        tileableNoise(u, v, 16) * 0.26 +
        tileableNoise(u, v, 32) * 0.22 +
        tileableNoise(u, v, 64) * 0.14 +
        tileableNoise(u, v, 128) * 0.10;

      const warp = tileableNoise(u, v, 6) * 0.20;
      const strataA = 1.0 - Math.abs(tileableNoise(u, (v + warp) % 1, 14) * 2.0 - 1.0);
      const strataB = 1.0 - Math.abs(tileableNoise((u + warp * 0.6) % 1, v, 28) * 2.0 - 1.0);
      const sharpCrag = 1.0 - Math.abs(tileableNoise(u, v, 56) * 2.0 - 1.0);
      const gVal = Math.pow(strataA * 0.50 + strataB * 0.32 + sharpCrag * 0.18, 0.88);

      const waveWarp = (tileableNoise(u, v, 6) - 0.5) * 1.5;
      const primaryWave = Math.sin(ay * 10.0 + waveWarp) * 0.5 + 0.5;
      const asymRipple = Math.pow(Math.sin(ay * 20.0 + waveWarp * 1.8) * 0.5 + 0.5, 0.72);
      const soilGrain = tileableNoise(u, v, 72) * 0.20;
      const bVal = primaryWave * 0.48 + asymRipple * 0.34 + soilGrain;

      const largeCobbles = tileablePebbles(u, v, 12);
      const fineGravel = tileablePebbles((u + 0.37) % 1, (v + 0.21) % 1, 28);
      const sandGrit = tileableNoise(u + 0.13, v + 0.41, 112);
      const aVal = largeCobbles * 0.55 + fineGravel * 0.33 + sandGrit * 0.12;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(Math.min(1, Math.max(0, rVal)) * 255);
      data[idx + 1] = Math.round(Math.min(1, Math.max(0, gVal)) * 255);
      data[idx + 2] = Math.round(Math.min(1, Math.max(0, bVal)) * 255);
      data[idx + 3] = Math.round(Math.min(1, Math.max(0, aVal)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedDetailAtlasTex = tex;
  return tex;
}

export function sampleVertexDisplacementOffset(
  wx: number,
  wz: number,
  slope: number,
  reliefWeight: number
): number {
  void wx;
  void wz;
  void slope;
  void reliefWeight;
  return 0;
}

let sharedEmptyMaskTex: THREE.DataTexture | null = null;
function getEmptyVectorMaskTexture(): THREE.DataTexture {
  if (sharedEmptyMaskTex) return sharedEmptyMaskTex;
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  sharedEmptyMaskTex = tex;
  return tex;
}

/**
 * Per-Tile Real-World Satellite/Aerial Terrain Node Material:
 *  - Authentic satellite/orthophoto preservation
 *  - Triplanar rock strata projection on steep cliffs (zero vertical UV stretching)
 *  - Close-range Steep Parallax / POM micro-relief (<350m)
 *  - Dynamic rain puddles & wet road specular (<0.08 roughness for SSR)
 *  - OpenFreeMap vector water (rivers/lakes) & road snow-exclusion masks
 *  - Physical Rayleigh/Mie/Ozone 3D aerial perspective
 */
export function createTerrainNodeMaterial(
  tileTex: THREE.Texture,
  atmo: AtmosphereUniforms,
  isSoftwareGl: boolean,
  vectorMaskTex?: THREE.Texture
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.metalness = 0.0;
  mat.envMapIntensity = 0.20;

  const vMaskTex = vectorMaskTex ?? getEmptyVectorMaskTexture();
  const detailTex = getTerrainDetailAtlasTexture();
  const cloudNoiseTex = getCloudNoiseTexture();

  // Dual rotated lattice blend (eliminates repeating grid artifacts at close range)
  const sampleAntiTile = (st: typeof positionWorld.xz) => {
    const stB = vec2(
      st.x.mul(0.866).sub(st.y.mul(0.5)).add(0.37),
      st.x.mul(0.5).add(st.y.mul(0.866)).add(0.71)
    );
    const a = texture(detailTex, st);
    const b = texture(detailTex, stB);
    const blend = sin(st.x.mul(1.37).add(st.y.mul(0.91))).mul(0.5).add(0.5);
    return mix(a, b, blend);
  };

  // Triplanar cliff sampling blends XY + ZY rock strata on steep faces
  const sampleCliffTriplanar = (worldP: typeof positionWorld, nWorld: typeof normalWorldGeometry) => {
    const absN = abs(nWorld);
    const wX = absN.x;
    const wY = absN.y;
    const wZ = absN.z;
    const wSum = max(wX.add(wY).add(wZ), float(0.001));
    const sx = texture(detailTex, vec2(worldP.z, worldP.y).mul(0.042)).g;
    const sy = sampleAntiTile(worldP.xz.mul(0.055)).g;
    const sz = texture(detailTex, vec2(worldP.x, worldP.y).mul(0.042)).g;
    return sx.mul(wX).add(sy.mul(wY)).add(sz.mul(wZ)).div(wSum);
  };

  const sampleMicroRelief = (pXZ: THREE.Node<"vec2">, cliffMask: THREE.Node<"float">, dist: THREE.Node<"float">) => {
    const detMeso = sampleAntiTile(pXZ.mul(0.018));
    const viewDirXZ = normalize(cameraPosition.sub(positionWorld)).xz;
    const pomFade = isSoftwareGl
      ? float(0.0)
      : float(1.0).sub(smoothstep(float(85.0), float(340.0), dist));
    const pomOffset = viewDirXZ.mul(detMeso.r.sub(0.5)).mul(0.045).mul(pomFade);

    const detMicro = sampleAntiTile(pXZ.mul(0.32).add(pomOffset));
    const detCm = texture(detailTex, pXZ.mul(2.1).add(pomOffset.mul(2.5)));

    const groundH = detMeso.r.mul(0.36).add(detMicro.r.mul(0.40)).add(detCm.r.mul(0.24));
    const triCliff = sampleCliffTriplanar(positionWorld, normalWorldGeometry);
    const rockH = triCliff.mul(0.48).add(detMicro.g.mul(0.34)).add(detCm.g.mul(0.18));
    const h = mix(groundH, rockH, cliffMask);

    return { h, detMeso, detMicro, detCm, triCliff };
  };

  const classifySurface = (
    sat: THREE.Node<"vec3">,
    geomSlope: THREE.Node<"float">,
    vMask: THREE.Node<"vec4">
  ) => {
    const worldAlt = positionWorld.y.add(atmo.uGroundOriginAlt);
    const lum = dot(sat, vec3(0.299, 0.587, 0.114));
    const inlandWater = smoothstep(float(0.35), float(0.72), vMask.r);
    const roadMask = smoothstep(float(0.35), float(0.72), vMask.g);
    const aerowayMask = smoothstep(float(0.35), float(0.72), vMask.b);

    const cliffMask = smoothstep(float(0.18), float(0.42), geomSlope)
      .mul(smoothstep(float(28.0), float(110.0), worldAlt))
      .mul(float(1.0).sub(roadMask));
    const snowAltMask = smoothstep(float(1750.0), float(2350.0), worldAlt);
    const snowMask = smoothstep(float(0.45), float(0.78), lum)
      .mul(snowAltMask)
      .mul(float(1.0).sub(cliffMask.mul(0.84)))
      .mul(float(1.0).sub(max(roadMask, inlandWater)));
    const satWater = smoothstep(float(0.02), float(0.09), sat.b.sub(sat.r))
      .mul(smoothstep(float(0.32), float(0.14), lum))
      .mul(smoothstep(float(0.06), float(0.01), geomSlope));
    const waterPixel = max(inlandWater, satWater);
    const shoreMask = smoothstep(float(4.5), float(0.2), worldAlt)
      .mul(smoothstep(float(-0.4), float(0.2), worldAlt))
      .mul(float(1.0).sub(cliffMask));
    return { worldAlt, lum, cliffMask, snowMask, waterPixel, inlandWater, roadMask, aerowayMask, shoreMask };
  };

  mat.normalNode = Fn(() => {
    const sat = texture(tileTex).rgb;
    const vMask = texture(vMaskTex);
    const geomSlope = clamp(float(1.0).sub(normalWorldGeometry.y), float(0.0), float(1.0));
    const bio = classifySurface(sat, geomSlope, vMask);

    const dist = positionWorld.sub(cameraPosition).length();
    const eps = clamp(dist.mul(0.0022), float(0.08), float(2.4));
    const pXZ = positionWorld.xz;

    const sC = sampleMicroRelief(pXZ, bio.cliffMask, dist);
    const sX = sampleMicroRelief(pXZ.add(vec2(eps, 0.0)), bio.cliffMask, dist);
    const sZ = sampleMicroRelief(pXZ.add(vec2(0.0, eps)), bio.cliffMask, dist);

    const dhdx = sX.h.sub(sC.h).div(eps);
    const dhdz = sZ.h.sub(sC.h).div(eps);

    const closeFade = float(1.0).sub(smoothstep(float(350.0), float(1400.0), dist));
    const reliefGain = mix(float(0.36), float(2.75), bio.cliffMask)
      .mul(float(1.0).sub(bio.waterPixel.mul(0.92)))
      .mul(float(1.0).sub(bio.roadMask.mul(0.55)))
      .mul(closeFade.mul(0.75).add(bio.cliffMask.mul(0.50)));

    const nWorld = normalize(
      vec3(
        normalWorldGeometry.x.sub(dhdx.mul(reliefGain)),
        normalWorldGeometry.y,
        normalWorldGeometry.z.sub(dhdz.mul(reliefGain))
      )
    );

    return normalize(cameraViewMatrix.mul(vec4(nWorld, 0.0)).xyz);
  })();

  mat.colorNode = Fn(() => {
    const sat = texture(tileTex).rgb;
    const vMask = texture(vMaskTex);
    const dist = positionWorld.sub(cameraPosition).length();
    const geomSlope = clamp(float(1.0).sub(normalWorldGeometry.y), float(0.0), float(1.0));
    const bio = classifySurface(sat, geomSlope, vMask);

    const microFade = float(1.0).sub(smoothstep(float(220.0), float(900.0), dist));
    const cmFade = float(1.0).sub(smoothstep(float(60.0), float(320.0), dist));
    const surf = sampleMicroRelief(positionWorld.xz, bio.cliffMask, dist);

    const microVar = surf.detMicro.r.sub(0.5).mul(0.14).mul(microFade);
    const cmVar = surf.detCm.r.sub(0.5).mul(0.16).mul(cmFade);
    const detailGain = float(1.0).add(
      microVar.add(cmVar).mul(float(1.0).sub(bio.waterPixel)).mul(float(1.0).sub(bio.snowMask.mul(0.6)))
    );

    let col = sat.mul(detailGain);

    // Triplanar cliff rock strata in mountains
    const rockMix = surf.triCliff.mul(0.55).add(surf.detMicro.g.mul(0.28)).add(surf.detCm.g.mul(0.17));
    const rockCol = mix(vec3(0.22, 0.21, 0.20), vec3(0.56, 0.54, 0.50), rockMix);
    col = mix(col, mix(col, rockCol, float(0.52)), bio.cliffMask);

    // Inland rivers/canals/lakes water tint & Fresnel sky sheen
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = clamp(dot(normalWorldGeometry, viewDir), float(0.0), float(1.0));
    const waterFresnel = pow(float(1.0).sub(nDotV), float(3.4));
    const riverBase = mix(vec3(0.03, 0.14, 0.18), vec3(0.01, 0.03, 0.05), atmo.uNightFactor);
    const riverCol = mix(riverBase, atmo.uHorizonColor.mul(0.85), waterFresnel.mul(0.75));
    col = mix(col, riverCol, bio.inlandWater.mul(0.88));

    // Crisp subtle asphalt contrast for OSM paved roads
    const roadAsphalt = mix(vec3(0.17, 0.18, 0.20), col.mul(0.68), float(0.45));
    col = mix(col, roadAsphalt, bio.roadMask.mul(0.42).mul(microFade));

    // Rain puddles & wet surface darkening
    const puddleRaw = surf.detMeso.r.mul(0.65).add(surf.detMicro.r.mul(0.35));
    const puddleThresh = float(0.68).sub(atmo.uRainIntensity.mul(0.36));
    const rainPuddle = smoothstep(puddleThresh, puddleThresh.add(0.12), puddleRaw)
      .mul(smoothstep(float(0.03), float(0.20), atmo.uRainIntensity))
      .mul(smoothstep(float(0.08), float(0.015), geomSlope))
      .mul(float(1.0).sub(bio.snowMask))
      .mul(float(1.0).sub(bio.waterPixel));
    const wetDark = max(rainPuddle.mul(0.85), atmo.uRainIntensity.mul(bio.roadMask).mul(0.65));
    col = col.mul(mix(float(1.0), float(0.62), wetDark));

    // Real-time drifting cloud shadows across terrain
    const sunDirN = normalize(atmo.uSunDir);
    const cloudRayXZ = positionWorld.xz
      .add(sunDirN.xz.mul(float(2300.0).div(max(sunDirN.y, float(0.22)))))
      .add(atmo.uWindOffset.mul(160.0))
      .add(vec2(time.mul(9.0), time.mul(3.0)))
      .mul(0.000085);
    const cloudMacro = texture(cloudNoiseTex, cloudRayXZ).r;
    const cloudFine = texture(cloudNoiseTex, cloudRayXZ.mul(2.4).add(vec2(0.17, 0.31))).g;
    const cloudRaw = cloudMacro.mul(0.70).add(cloudFine.mul(0.30));
    const cloudThresh = float(0.88).sub(atmo.uCloudCoverage.mul(0.58));
    const cloudDensity = smoothstep(cloudThresh, cloudThresh.add(0.24), cloudRaw);
    const cloudShadow = mix(
      float(1.0),
      float(0.80),
      cloudDensity.mul(float(1.0).sub(atmo.uNightFactor)).mul(0.80)
    );
    col = col.mul(cloudShadow);

    // Subtle cool sky tint in alpine snow shadows
    const snowShadow = mix(
      vec3(0.78, 0.87, 0.98),
      vec3(1.0, 0.99, 0.97),
      clamp(dot(normalWorld, sunDirN), float(0.0), float(1.0))
    );
    col = mix(col, col.mul(snowShadow), bio.snowMask.mul(0.65));

    // Physical Rayleigh/Mie aerial perspective
    col = computeAerialPerspectiveNode(positionWorld, col, atmo);

    return clamp(col, vec3(0.0), vec3(1.4));
  })();

  mat.roughnessNode = Fn(() => {
    const sat = texture(tileTex).rgb;
    const vMask = texture(vMaskTex);
    const geomSlope = clamp(float(1.0).sub(normalWorldGeometry.y), float(0.0), float(1.0));
    const bio = classifySurface(sat, geomSlope, vMask);

    const detMeso = sampleAntiTile(positionWorld.xz.mul(0.018));
    const puddleThresh = float(0.68).sub(atmo.uRainIntensity.mul(0.36));
    const rainPuddle = smoothstep(puddleThresh, puddleThresh.add(0.12), detMeso.r)
      .mul(smoothstep(float(0.03), float(0.20), atmo.uRainIntensity))
      .mul(smoothstep(float(0.08), float(0.015), geomSlope))
      .mul(float(1.0).sub(bio.snowMask));

    let rough = mix(float(0.88), float(0.46), bio.snowMask);
    rough = mix(rough, float(0.58), bio.roadMask.mul(0.6));
    const wetFactor = max(
      max(bio.shoreMask.mul(0.65), bio.waterPixel),
      max(rainPuddle, atmo.uRainIntensity.mul(bio.roadMask).mul(0.85))
    );
    return mix(rough, float(0.07), wetFactor);
  })();

  return mat;
}

/**
 * Fableflight `hornet_paint` + Material Node Shader (`src/shaders/plane.wgsl` faithful port)
 * Projects 1-view UV maps (A350 liveries) or multi-view 3/4/6 orthogonal paint sheets packed into
 * a single 2D atlas texture onto FFAC geometry with accurate PBR metalness & roughness per vertex.
 */
export function createFablePlaneMaterial(options: {
  paintAtlasTex: THREE.Texture | null;
  views: number;
  span: number;
  length: number;
  centreX: number;
  centreZ: number;
  cols: number;
  rows: number;
  hasUv: boolean;
  nightFactorUniform: AtmosphereUniforms['uNightFactor'];
  rainIntensityUniform?: AtmosphereUniforms['uRainIntensity'];
  isSoftwareGl?: boolean;
}): THREE.MeshPhysicalNodeMaterial {
  const mat = new THREE.MeshPhysicalNodeMaterial();
  mat.vertexColors = true;
  mat.envMapIntensity = 0.72;

  const uWingFlex = uniform(0.0);
  const uWingHalfSpan = uniform(Math.max(3.0, options.span * 0.5));
  mat.userData.uWingFlex = uWingFlex;
  mat.userData.uWingHalfSpan = uWingHalfSpan;

  const uPaint = options.paintAtlasTex;
  const viewsF = float(options.views);
  const boxX = float(options.span);
  const boxY = float(options.length);
  const offX = float(options.span * 0.5);
  const offY = float(options.centreX + options.length * 0.5);
  const offZ = float(options.span * 0.5 - options.centreZ);
  const colsF = float(options.cols);
  const rowsF = float(options.rows);
  const isA350Six = options.views > 5.5;

  const sampleAtlasLayer = (uLocal: typeof float.arguments, vLocal: typeof float.arguments, layerIdx: typeof float.arguments) => {
    if (!uPaint) return vec3(1.0, 1.0, 1.0);
    const uClamped = clamp(uLocal, float(0.002), float(0.998));
    // Canvas coordinates flip V relative to WebGL texture V=0 bottom unless flipY=true
    const vClamped = float(1.0).sub(clamp(vLocal, float(0.002), float(0.998)));
    const col = layerIdx.mod(colsF);
    const row = floor(layerIdx.div(colsF));
    const atlasU = col.add(uClamped).div(colsF);
    const atlasV = float(1.0).sub(row.add(float(1.0).sub(vClamped)).div(rowsF));
    return texture(uPaint, vec2(atlasU, atlasV)).rgb;
  };

  // Quadratic aeroelastic wing flex along wingspan in body space (flaps/ailerons follow wing!)
  if (!options.isSoftwareGl) {
    mat.positionNode = Fn(() => {
      const aBodyPos = attribute('aBodyPos', 'vec3');
      const aMat = attribute('aFfacMat', 'vec4');
      const matId = aMat.x;
      const isWheelOrStrut = smoothstep(float(2.6), float(2.9), matId).mul(
        float(1.0).sub(smoothstep(float(4.1), float(4.4), matId))
      );
      const rootSpan = uWingHalfSpan.mul(0.18);
      const normSpan = clamp(
        abs(aBodyPos.x).sub(rootSpan).div(max(uWingHalfSpan.sub(rootSpan), float(1.0))),
        float(0.0),
        float(1.0)
      );
      const flexY = normSpan.mul(normSpan).mul(uWingFlex).mul(float(1.0).sub(isWheelOrStrut));
      return positionLocal.add(vec3(float(0.0), flexY, float(0.0)));
    })();

    // Subtle micro panel seam & rivet bump along fuselage/wing body grid
    mat.normalNode = Fn(() => {
      const aBodyPos = attribute('aBodyPos', 'vec3');
      const seamX = abs(fract(aBodyPos.x.mul(0.85)).sub(0.5));
      const seamZ = abs(fract(aBodyPos.z.mul(0.65)).sub(0.5));
      const grooveX = smoothstep(float(0.485), float(0.498), seamX);
      const grooveZ = smoothstep(float(0.485), float(0.498), seamZ);
      const bumpOffset = vec3(grooveX.mul(0.035), float(0.0), grooveZ.mul(0.035));
      return normalize(cameraViewMatrix.mul(vec4(normalize(normalWorldGeometry.add(bumpOffset)), 0.0)).xyz);
    })();
  }

  mat.colorNode = Fn(() => {
    const aMat = attribute('aFfacMat', 'vec4');
    const aBodyPos = attribute('aBodyPos', 'vec3');
    const aBodyNrm = attribute('aBodyNrm', 'vec3');
    const baseCol = attribute('color', 'vec3');

    const matId = aMat.x;
    const patId = aMat.y;

    let col = baseCol.mul(1.0);

    if (uPaint) {
      const isPaintedSkin = smoothstep(float(16.5), float(16.9), patId).mul(
        float(1.0).sub(smoothstep(float(17.1), float(17.5), patId))
      );

      if (options.views === 1 && options.hasUv) {
        const texCol = texture(uPaint, vec2(uv().x, float(1.0).sub(uv().y))).rgb;
        col = mix(col, texCol, isPaintedSkin);
      } else {
        const n = normalize(aBodyNrm);
        const wx = pow(max(n.y, float(0.0)), float(4.0));
        const wy = pow(max(n.y.negate(), float(0.0)), float(4.0));
        const wz = pow(abs(n.x), float(4.0));
        const wSum = max(wx.add(wy).add(wz), float(0.001));
        const w0 = wx.div(wSum);
        const w1 = wy.div(wSum);
        const w2 = wz.div(wSum);

        const vCoord = aBodyPos.z.add(offY).div(boxY);
        const topSample = sampleAtlasLayer(aBodyPos.x.add(offX).div(boxX), vCoord, float(0.0));
        const botSample = sampleAtlasLayer(offX.sub(aBodyPos.x).div(boxX), vCoord, float(1.0));

        const sideRight = smoothstep(float(3.5), float(3.9), viewsF).mul(smoothstep(float(-0.02), float(0.02), n.x));
        let sideLayer = float(2.0).add(sideRight);
        if (isA350Six) {
          const bodyX = mix(float(3.8), float(2.3), clamp(aBodyPos.z.add(30.93 - 48.0).div(10.0), float(0.0), float(1.0)));
          const nearBody = float(1.0).sub(smoothstep(bodyX.sub(0.15), bodyX.add(0.15), abs(aBodyPos.x)));
          sideLayer = sideLayer.add(nearBody.mul(2.0));
        }
        const sideSample = sampleAtlasLayer(aBodyPos.y.add(offZ).div(boxX), vCoord, sideLayer);

        const triCol = topSample.mul(w0).add(botSample.mul(w1)).add(sideSample.mul(w2));
        col = mix(col, triCol, isPaintedSkin);
      }
    }

    // Subdued dark matte finish for rubber tires (matId === 4) & carbon exhaust (11)
    const isRubber = smoothstep(float(3.6), float(3.9), matId).mul(float(1.0).sub(smoothstep(float(4.1), float(4.4), matId)));
    col = mix(col, vec3(0.04, 0.042, 0.046), isRubber.mul(0.85));

    return col;
  })();

  mat.roughnessNode = Fn(() => {
    const aMat = attribute('aFfacMat', 'vec4');
    const id = aMat.x;
    const isAlu = smoothstep(float(1.6), float(1.9), id).mul(float(1.0).sub(smoothstep(float(2.1), float(2.4), id)));
    const isSteel = smoothstep(float(2.6), float(2.9), id).mul(float(1.0).sub(smoothstep(float(3.1), float(3.4), id)));
    const isRubber = smoothstep(float(3.6), float(3.9), id).mul(float(1.0).sub(smoothstep(float(4.1), float(4.4), id)));
    const isSatin = smoothstep(float(14.6), float(14.9), id).mul(float(1.0).sub(smoothstep(float(15.1), float(15.4), id)));

    let r = float(0.24).mul(1.0);
    r = mix(r, float(0.20), isAlu);
    r = mix(r, float(0.30), isSteel);
    r = mix(r, float(0.88), isRubber);
    r = mix(r, float(0.55), isSatin);
    if (options.rainIntensityUniform) {
      r = mix(r, float(0.08), options.rainIntensityUniform.mul(0.75));
    }
    return r;
  })();

  mat.metalnessNode = Fn(() => {
    const aMat = attribute('aFfacMat', 'vec4');
    const id = aMat.x;
    const isAlu = smoothstep(float(1.6), float(1.9), id).mul(float(1.0).sub(smoothstep(float(2.1), float(2.4), id)));
    const isSteel = smoothstep(float(2.6), float(2.9), id).mul(float(1.0).sub(smoothstep(float(3.1), float(3.4), id)));
    const isExhaust = smoothstep(float(10.6), float(10.9), id).mul(float(1.0).sub(smoothstep(float(11.1), float(11.4), id)));
    return clamp(isAlu.mul(0.88).add(isSteel.mul(0.82)).add(isExhaust.mul(0.72)).add(0.14), float(0.05), float(0.95));
  })();

  mat.clearcoatNode = Fn(() => {
    const aMat = attribute('aFfacMat', 'vec4');
    const id = aMat.x;
    const isRubber = smoothstep(float(3.6), float(3.9), id).mul(float(1.0).sub(smoothstep(float(4.1), float(4.4), id)));
    const isExhaust = smoothstep(float(10.6), float(10.9), id).mul(float(1.0).sub(smoothstep(float(11.1), float(11.4), id)));
    const isSatin = smoothstep(float(14.6), float(14.9), id).mul(float(1.0).sub(smoothstep(float(15.1), float(15.4), id)));
    const matte = max(isRubber, max(isExhaust, isSatin));
    return float(0.82).mul(float(1.0).sub(matte));
  })();

  mat.clearcoatRoughnessNode = options.rainIntensityUniform
    ? mix(float(0.12), float(0.05), options.rainIntensityUniform)
    : float(0.12);

  mat.emissiveNode = Fn(() => {
    const aMat = attribute('aFfacMat', 'vec4');
    const id = aMat.x;
    const isLamp = smoothstep(float(7.6), float(7.9), id).mul(float(1.0).sub(smoothstep(float(8.1), float(8.4), id)));
    const isDisplay = smoothstep(float(13.6), float(13.9), id).mul(float(1.0).sub(smoothstep(float(14.1), float(14.4), id)));
    const col = attribute('color', 'vec3');
    const lampGlow = col.mul(isLamp.mul(float(0.6).add(options.nightFactorUniform.mul(1.8))));
    const mfdGlow = col.mul(isDisplay.mul(1.1));
    return lampGlow.add(mfdGlow);
  })();

  return mat;
}

/**
 * Aircraft Canopy / Windshield Node Material:
 * Fresnel sky/cockpit tint + animated airspeed-streaked rain droplets + wiper sweep arc.
 */
export function createAircraftGlassMaterial(
  atmo: AtmosphereUniforms,
  isSoftwareGl: boolean
): THREE.MeshPhysicalNodeMaterial {
  const mat = new THREE.MeshPhysicalNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.metalness = 0.12;
  mat.roughness = 0.06;
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.04;

  const uAirspeedKt = uniform(0.0);
  const uWiperPhase = uniform(0.0);
  mat.userData.uAirspeedKt = uAirspeedKt;
  mat.userData.uWiperPhase = uWiperPhase;

  const computeDroplets = () => {
    const streakSpeed = float(1.4).add(uAirspeedKt.mul(0.025));
    const p = positionLocal.xy.mul(vec2(14.0, 9.0)).sub(vec2(0.0, time.mul(streakSpeed)));
    const cell = floor(p);
    const f = fract(p).sub(0.5);
    const rnd = fract(sin(dot(cell, vec2(127.1, 311.7))).mul(43758.5453));
    const stretchY = float(1.0).add(min(uAirspeedKt.mul(0.018), float(2.8)));
    const d = vec2(f.x, f.y.div(stretchY)).length();
    const dropMask = smoothstep(float(0.32), float(0.11), d).mul(smoothstep(float(0.45), float(0.85), rnd));

    // Wiper blade sweeps across lower windshield zone clearing droplets behind it
    const wiperPos = sin(uWiperPhase).mul(0.5).add(0.5);
    const localXNorm = clamp(positionLocal.x.mul(0.65).add(0.5), float(0.0), float(1.0));
    const inWiperBand = smoothstep(float(-0.45), float(-0.08), positionLocal.y).mul(
      float(1.0).sub(smoothstep(float(0.28), float(0.48), positionLocal.y))
    );
    const swept = smoothstep(float(0.12), float(0.02), abs(localXNorm.sub(wiperPos))).mul(inWiperBand);
    return dropMask.mul(smoothstep(float(0.05), float(0.25), atmo.uRainIntensity)).mul(float(1.0).sub(swept));
  };

  mat.colorNode = Fn(() => {
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = clamp(abs(dot(normalWorldGeometry, viewDir)), float(0.0), float(1.0));
    const fresnel = pow(float(1.0).sub(nDotV), float(3.2));
    const glassBase = mix(vec3(0.42, 0.72, 0.90), atmo.uHorizonColor, fresnel.mul(0.75));
    if (isSoftwareGl) return glassBase;
    const drops = computeDroplets();
    return mix(glassBase, vec3(0.92, 0.96, 1.0), drops.mul(0.65));
  })();

  mat.opacityNode = Fn(() => {
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = clamp(abs(dot(normalWorldGeometry, viewDir)), float(0.0), float(1.0));
    const fresnel = pow(float(1.0).sub(nDotV), float(2.6));
    const baseOp = float(isSoftwareGl ? 0.24 : 0.22).add(fresnel.mul(0.34));
    if (isSoftwareGl) return clamp(baseOp, float(0.16), float(0.62));
    const drops = computeDroplets();
    return clamp(baseOp.add(drops.mul(0.36)), float(0.16), float(0.85));
  })();

  return mat;
}

export function createGrassScatterMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.vertexColors = true;
  mat.side = THREE.DoubleSide;
  mat.roughness = 0.86;
  mat.metalness = 0.0;
  mat.envMapIntensity = 0.12;

  mat.positionNode = Fn(() => {
    const worldPos = modelWorldMatrix.mul(vec4(positionLocal, 1.0));
    const tipFactor = clamp(positionGeometry.y.mul(0.9), float(0.0), float(1.0));
    const gustPhase = worldPos.x.mul(0.24).add(worldPos.z.mul(0.19)).add(time.mul(2.4));
    const swayX = sin(gustPhase).add(atmo.uWindOffset.x.mul(0.04)).mul(0.22).mul(tipFactor).mul(tipFactor);
    const swayZ = cos(gustPhase.mul(0.85)).mul(0.15).mul(tipFactor).mul(tipFactor);
    return positionLocal.add(vec3(swayX, float(0.0), swayZ));
  })();

  return mat;
}

export function createSkyDomeMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.depthWrite = false;

  mat.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const upAmt = clamp(dir.y, float(-0.15), float(1.0));
    const sunDir = normalize(atmo.uSunDir);
    const sunDot = clamp(dot(dir, sunDir), float(-1.0), float(1.0));
    const sunElev = sunDir.y;

    const dayZenith = vec3(0.06, 0.25, 0.64);
    const dayHorizon = vec3(0.56, 0.77, 0.94);
    const duskZenith = vec3(0.08, 0.14, 0.34);
    const duskHorizon = vec3(0.95, 0.48, 0.24);
    const nightZenith = vec3(0.012, 0.018, 0.042);
    const nightHorizon = vec3(0.04, 0.06, 0.12);

    const twilightFactor = smoothstep(float(0.28), float(-0.08), sunElev).mul(
      smoothstep(float(-0.22), float(0.02), sunElev)
    );
    const nightFactor = atmo.uNightFactor;

    let zenith = mix(dayZenith, duskZenith, twilightFactor);
    zenith = mix(zenith, nightZenith, nightFactor);

    let horizon = mix(dayHorizon, duskHorizon, twilightFactor);
    horizon = mix(horizon, nightHorizon, nightFactor);

    const storm = atmo.uCloudCoverage.mul(0.32).add(atmo.uRainIntensity.mul(0.35));
    zenith = mix(zenith, vec3(0.20, 0.24, 0.30), storm.mul(float(1.0).sub(nightFactor)));
    horizon = mix(horizon, vec3(0.42, 0.46, 0.52), storm.mul(float(1.0).sub(nightFactor)));

    const rayleighT = pow(float(1.0).sub(clamp(upAmt, float(0.0), float(1.0))), float(2.5));
    let sky = mix(zenith, horizon, rayleighT);

    const mieGlow = pow(max(sunDot, float(0.0)), float(10.0)).mul(0.48);
    const sunDisc = smoothstep(float(0.9985), float(0.9996), sunDot).mul(6.0);
    const sunVisible = smoothstep(float(-0.08), float(0.06), sunElev);
    sky = sky.add(atmo.uSunColor.mul(mieGlow.add(sunDisc)).mul(sunVisible));

    const sg = floor(dir.mul(220.0));
    const starRand = fract(sin(dot(sg, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const starSpark = smoothstep(float(0.994), float(0.9995), starRand)
      .mul(nightFactor)
      .mul(smoothstep(float(0.02), float(0.25), upAmt))
      .mul(float(1.0).sub(atmo.uCloudCoverage.mul(0.85)));
    sky = sky.add(vec3(starSpark.mul(1.8)));

    const belowMask = smoothstep(float(0.02), float(-0.12), dir.y);
    sky = mix(sky, horizon.mul(0.72), belowMask);

    return sky;
  })();

  return mat;
}

export function createCloudLayerMaterial(
  atmo: AtmosphereUniforms,
  isSoftwareGl: boolean
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.transparent = true;
  mat.depthWrite = false;

  const noiseTex = getCloudNoiseTexture();

  const sampleCloud = (uvCoord: typeof cameraPosition.xz) => {
    const macro = texture(noiseTex, uvCoord).r;
    const fine = texture(noiseTex, uvCoord.mul(2.4).add(vec2(0.17, 0.31))).g;
    return macro.mul(0.70).add(fine.mul(0.30));
  };

  mat.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const up = max(dir.y, float(0.06));
    const sunDir = normalize(atmo.uSunDir);
    const sunDot = clamp(dot(dir, sunDir), float(0.0), float(1.0));
    const silverLining = pow(sunDot, float(7.0)).mul(0.72);

    const rayDist = min(float(2300.0).div(up), float(29000.0));
    const cloudUV = cameraPosition.xz
      .add(dir.xz.mul(rayDist))
      .add(atmo.uWindOffset.mul(160.0))
      .add(vec2(time.mul(9.0), time.mul(3.0)))
      .mul(0.000085);

    const shadowUV = cloudUV.add(sunDir.xz.mul(0.024));
    const densityCenter = sampleCloud(cloudUV);
    const densitySun = sampleCloud(shadowUV);
    const selfLit = clamp(float(0.62).add(densityCenter.sub(densitySun).mul(2.6)), float(0.22), float(1.0));

    const dayLight = mix(vec3(0.99, 0.99, 1.0), vec3(0.07, 0.09, 0.15), atmo.uNightFactor);
    const shadowBase = mix(vec3(0.45, 0.54, 0.68), vec3(0.025, 0.035, 0.06), atmo.uNightFactor);
    const sunTint = atmo.uSunColor.mul(float(1.0).sub(atmo.uNightFactor));

    const litCol = mix(shadowBase, dayLight, selfLit).add(sunTint.mul(silverLining));
    const horizonHaze = smoothstep(float(0.24), float(0.02), dir.y).mul(0.68);
    void isSoftwareGl;
    return mix(litCol, atmo.uHorizonColor, horizonHaze);
  })();

  mat.opacityNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const up = dir.y;
    const validBand = smoothstep(float(0.014), float(0.14), up);
    const horizonFade = smoothstep(float(0.018), float(0.24), up);
    const coverage = atmo.uCloudCoverage;

    const rayDist = min(float(2300.0).div(max(up, float(0.06))), float(29000.0));
    const cloudUV = cameraPosition.xz
      .add(dir.xz.mul(rayDist))
      .add(atmo.uWindOffset.mul(160.0))
      .add(vec2(time.mul(9.0), time.mul(3.0)))
      .mul(0.000085);

    const raw = sampleCloud(cloudUV);
    const threshold = float(0.86).sub(coverage.mul(0.66));
    const density = smoothstep(threshold, threshold.add(0.22), raw);

    return clamp(density.mul(validBand).mul(horizonFade).mul(0.90), float(0.0), float(0.92));
  })();

  return mat;
}

export function createOceanMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.envMapIntensity = 0.42;

  const computeOceanWaveNormalWorld = (wx: typeof positionWorld.x, wz: typeof positionWorld.z, dist: typeof positionWorld.x) => {
    const t = time;
    const warpA = sin(wx.mul(0.011).add(cos(wz.mul(0.017)).mul(1.8)).add(t.mul(0.28))).mul(2.4);
    const warpB = cos(wx.mul(0.023).sub(sin(wz.mul(0.019)).mul(1.5)).sub(t.mul(0.37))).mul(1.7);
    const p1 = wx.mul(0.031).add(wz.mul(0.053)).add(warpA).add(t.mul(0.67));
    const p2 = wx.mul(-0.067).add(wz.mul(0.089)).add(warpB).sub(t.mul(0.97));
    const p3 = wx.mul(0.13).add(wz.mul(-0.11)).add(cos(p1).mul(1.3)).add(t.mul(1.31));
    const p4 = wx.mul(-0.23).add(wz.mul(-0.29)).add(sin(p2).mul(1.1)).sub(t.mul(1.63));
    const p5 = wx.mul(0.019).sub(wz.mul(0.047)).add(warpA.mul(0.7)).add(t.mul(0.49));

    const nearFade = float(1.0).sub(smoothstep(float(180.0), float(1350.0), dist));
    const midFade = float(1.0).sub(smoothstep(float(1800.0), float(18000.0), dist));

    const dHx = cos(p1).mul(0.014).mul(midFade)
      .add(cos(p2).mul(-0.015).mul(midFade))
      .add(cos(p5).mul(0.011).mul(midFade))
      .add(cos(p3).mul(0.014).mul(nearFade))
      .add(cos(p4).mul(-0.012).mul(nearFade));
    const dHz = cos(p1).mul(0.013).mul(midFade)
      .add(cos(p2).mul(0.020).mul(midFade))
      .add(cos(p5).mul(-0.016).mul(midFade))
      .add(cos(p3).mul(-0.011).mul(nearFade))
      .add(cos(p4).mul(-0.013).mul(nearFade));

    return normalize(vec3(dHx.negate(), float(1.0), dHz.negate()));
  };

  mat.normalNode = Fn(() => {
    const dist = positionWorld.sub(cameraPosition).length();
    const nWorld = computeOceanWaveNormalWorld(positionWorld.x, positionWorld.z, dist);
    return normalize(cameraViewMatrix.mul(vec4(nWorld, 0.0)).xyz);
  })();

  mat.colorNode = Fn(() => {
    const dist = positionWorld.sub(cameraPosition).length();
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nWave = computeOceanWaveNormalWorld(positionWorld.x, positionWorld.z, dist);
    const nDotV = clamp(dot(nWave, viewDir), float(0.0), float(1.0));
    const fresnel = pow(float(1.0).sub(nDotV), float(3.8));

    const swellCrest = sin(positionWorld.x.mul(0.032).add(positionWorld.z.mul(0.021)).add(time.mul(0.55)))
      .mul(cos(positionWorld.z.mul(0.039).sub(positionWorld.x.mul(0.027))))
      .mul(0.5)
      .add(0.5);

    // Beer-Lambert multi-band coastal absorption & turquoise shallow scatter
    const coastalShoal = sin(positionWorld.x.mul(0.0014).add(cos(positionWorld.z.mul(0.0018)).mul(1.2)))
      .mul(0.5)
      .add(0.5);
    const beerAbsorption = mix(vec3(0.010, 0.055, 0.145), vec3(0.024, 0.215, 0.265), coastalShoal.mul(0.62).add(swellCrest.mul(0.38)));
    const waterBaseDay = mix(beerAbsorption, vec3(0.78, 0.88, 0.94), smoothstep(float(0.87), float(0.99), swellCrest).mul(0.14));
    const waterBase = mix(waterBaseDay, vec3(0.008, 0.018, 0.045), atmo.uNightFactor);
    const skyReflect = mix(atmo.uHorizonColor.mul(0.86), vec3(0.03, 0.05, 0.11), atmo.uNightFactor);

    const halfDir = normalize(normalize(atmo.uSunDir).add(viewDir));
    const specDot = max(dot(nWave, halfDir), float(0.0));
    const sunSpec = pow(specDot, float(20.0)).mul(0.26).add(pow(specDot, float(76.0)).mul(0.75))
      .mul(float(1.0).sub(atmo.uNightFactor));

    const col = mix(waterBase, skyReflect, fresnel.mul(0.72)).add(atmo.uSunColor.mul(sunSpec));
    return computeAerialPerspectiveNode(positionWorld, col, atmo);
  })();

  mat.roughnessNode = float(0.09);
  mat.metalnessNode = float(0.22);

  return mat;
}

/**
 * Shared OpenFreeMap 3D Building Material:
 * Facade grid windows + specular glass towers + warm HDR night lights + aerial perspective.
 */
export function createVectorBuildingMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.vertexColors = true;
  mat.envMapIntensity = 0.45;

  const isWall = smoothstep(float(0.45), float(0.15), abs(normalWorldGeometry.y));

  mat.colorNode = Fn(() => {
    const baseCol = attribute('color', 'vec3');
    const aUv = uv();
    const winU = abs(fract(aUv.x).sub(0.5));
    const winV = abs(fract(aUv.y).sub(0.5));
    const isWindow = smoothstep(float(0.34), float(0.26), winU)
      .mul(smoothstep(float(0.34), float(0.24), winV))
      .mul(isWall);

    const glassDark = vec3(0.14, 0.19, 0.26);
    const facade = mix(baseCol, glassDark, isWindow.mul(0.72));
    return computeAerialPerspectiveNode(positionWorld, facade, atmo);
  })();

  mat.roughnessNode = Fn(() => {
    const aUv = uv();
    const winU = abs(fract(aUv.x).sub(0.5));
    const winV = abs(fract(aUv.y).sub(0.5));
    const isWindow = smoothstep(float(0.34), float(0.26), winU)
      .mul(smoothstep(float(0.34), float(0.24), winV))
      .mul(isWall);
    return mix(float(0.84), float(0.12), isWindow);
  })();

  mat.metalnessNode = Fn(() => {
    const aUv = uv();
    const winU = abs(fract(aUv.x).sub(0.5));
    const winV = abs(fract(aUv.y).sub(0.5));
    const isWindow = smoothstep(float(0.34), float(0.26), winU)
      .mul(smoothstep(float(0.34), float(0.24), winV))
      .mul(isWall);
    return mix(float(0.05), float(0.55), isWindow);
  })();

  mat.emissiveNode = Fn(() => {
    const aUv = uv();
    const nightLit = attribute('aNightLit', 'float');
    const winU = abs(fract(aUv.x).sub(0.5));
    const winV = abs(fract(aUv.y).sub(0.5));
    const isWindow = smoothstep(float(0.32), float(0.24), winU)
      .mul(smoothstep(float(0.32), float(0.24), winV))
      .mul(isWall);

    // Random floor/window activation per grid cell
    const cellId = floor(aUv.x).mul(19.3).add(floor(aUv.y).mul(41.7));
    const cellHash = fract(sin(cellId.add(positionWorld.x.mul(0.13))).mul(43758.5453));
    const litCell = smoothstep(float(0.45), float(0.65), cellHash.add(nightLit.mul(0.45)));
    const colorTemp = smoothstep(float(0.72), float(0.85), cellHash);
    const warmWindow = mix(vec3(1.4, 0.95, 0.48), vec3(0.95, 1.15, 1.35), colorTemp);
    return warmWindow.mul(isWindow).mul(litCell).mul(nightLit).mul(atmo.uNightFactor).mul(1.25);
  })();

  return mat;
}

export function createBridgeMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.vertexColors = true;
  mat.roughness = 0.78;
  mat.metalness = 0.04;
  mat.side = THREE.DoubleSide;
  mat.colorNode = Fn(() => {
    const col = attribute('color', 'vec3');
    return computeAerialPerspectiveNode(positionWorld, col, atmo);
  })();
  return mat;
}

export function createFoliageMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.vertexColors = true;
  mat.roughness = 0.88;
  mat.metalness = 0.0;
  mat.envMapIntensity = 0.14;
  mat.positionNode = Fn(() => {
    const worldPos = modelWorldMatrix.mul(vec4(positionLocal, 1.0));
    const swayMask = clamp(positionGeometry.y.mul(0.12), float(0.0), float(1.0));
    const phase = worldPos.x.mul(0.14).add(worldPos.z.mul(0.11)).add(time.mul(1.8));
    const sx = sin(phase).mul(0.18).mul(swayMask);
    const sz = cos(phase.mul(0.9)).mul(0.14).mul(swayMask);
    return positionLocal.add(vec3(sx, float(0.0), sz));
  })();
  mat.colorNode = Fn(() => {
    const col = attribute('color', 'vec3');
    return computeAerialPerspectiveNode(positionWorld, col, atmo);
  })();
  return mat;
}

export function createStreetlightMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.roughness = 0.9;
  mat.metalness = 0.0;
  mat.colorNode = vec3(1.0, 0.78, 0.36);
  mat.emissiveNode = Fn(() => {
    return vec3(2.2, 1.45, 0.65).mul(smoothstep(float(0.08), float(0.45), atmo.uNightFactor));
  })();
  mat.opacityNode = smoothstep(float(0.08), float(0.35), atmo.uNightFactor);
  return mat;
}
