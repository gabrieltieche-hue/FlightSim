/**
 * Traversable Volumetric 3D Cumulus & Cirrus Cloud System
 *  - Seamless periodic 3D Perlin-Worley Shape Texture (64³) & Worley Erosion Detail Texture (32³)
 *  - Spherical atmospheric shell (`cloudBaseM..cloudTopM`) allowing real IMC flight entry & above/below views
 *  - Reverse-Z safe depth clipping against mountains & aircraft via `viewportDepthTexture` + `getViewPosition`
 *  - Beer-Lambert + Beer-Powder lighting, 2-lobe Henyey-Greenstein phase, and high-altitude Cirrus wisps
 *  - Adaptive step budget via `uCloudSteps` (`medium` 20, `high` 32, `ultra` 44) and `fast2d` fallback on `low`
 */

import * as THREE from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  cameraPosition,
  cameraProjectionMatrixInverse,
  clamp,
  dot,
  exp,
  float,
  getViewPosition,
  int,
  interleavedGradientNoise,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture,
  texture3D,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
  viewportDepthTexture,
} from 'three/tsl';
import type { AtmosphereUniforms } from './tslMaterials';
import { computeAerialPerspectiveNode } from './atmosphere';

// Fast deterministic periodic 3D integer hash
function hash3(ix: number, iy: number, iz: number, period: number, salt: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const pz = ((iz % period) + period) % period;
  let n =
    Math.imul(px, 374761393) +
    Math.imul(py, 668265263) +
    Math.imul(pz, 2147483647) +
    Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicPerlin3D(u: number, v: number, w: number, freq: number, salt: number): number {
  const x = u * freq;
  const y = v * freq;
  const z = w * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz, freq, salt);
  const c100 = hash3(ix + 1, iy, iz, freq, salt);
  const c010 = hash3(ix, iy + 1, iz, freq, salt);
  const c110 = hash3(ix + 1, iy + 1, iz, freq, salt);
  const c001 = hash3(ix, iy, iz + 1, freq, salt);
  const c101 = hash3(ix + 1, iy, iz + 1, freq, salt);
  const c011 = hash3(ix, iy + 1, iz + 1, freq, salt);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, freq, salt);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function periodicWorley3D(u: number, v: number, w: number, cells: number, salt: number): number {
  const x = u * cells;
  const y = v * cells;
  const z = w * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);

  let minD2 = 9.0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const jx = cx + hash3(cx, cy, cz, cells, salt + 11);
        const jy = cy + hash3(cx, cy, cz, cells, salt + 37);
        const jz = cz + hash3(cx, cy, cz, cells, salt + 73);
        const ddx = x - jx;
        const ddy = y - jy;
        const ddz = z - jz;
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        if (d2 < minD2) minD2 = d2;
      }
    }
  }
  return 1.0 - Math.min(1.0, Math.sqrt(minD2));
}

let cachedShapeTex3D: THREE.Data3DTexture | null = null;
export function getCloudShape3DTexture(): THREE.Data3DTexture {
  if (cachedShapeTex3D) return cachedShapeTex3D;
  const size = 48;
  const data = new Uint8Array(size * size * size * 4);
  for (let z = 0; z < size; z++) {
    const w = z / size;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const perlin =
          periodicPerlin3D(u, v, w, 4, 1) * 0.55 +
          periodicPerlin3D(u, v, w, 8, 2) * 0.30 +
          periodicPerlin3D(u, v, w, 16, 3) * 0.15;
        const w1 = periodicWorley3D(u, v, w, 4, 10);
        const w2 = periodicWorley3D(u, v, w, 8, 20);
        const w3 = periodicWorley3D(u, v, w, 12, 30);
        const worleyFbm = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
        // Perlin-Worley remap (Schneider / Horizon Zero Dawn style)
        const pw = Math.max(0, Math.min(1, (perlin - (1.0 - worleyFbm) * 0.45) / 0.68));
        const idx = (z * size * size + y * size + x) * 4;
        data[idx] = Math.round(pw * 255);
        data[idx + 1] = Math.round(w1 * 255);
        data[idx + 2] = Math.round(w2 * 255);
        data[idx + 3] = Math.round(w3 * 255);
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedShapeTex3D = tex;
  return tex;
}

let cachedDetailTex3D: THREE.Data3DTexture | null = null;
export function getCloudDetail3DTexture(): THREE.Data3DTexture {
  if (cachedDetailTex3D) return cachedDetailTex3D;
  const size = 24;
  const data = new Uint8Array(size * size * size * 4);
  for (let z = 0; z < size; z++) {
    const w = z / size;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const d1 = periodicWorley3D(u, v, w, 4, 41);
        const d2 = periodicWorley3D(u, v, w, 8, 53);
        const d3 = periodicWorley3D(u, v, w, 12, 67);
        const fbm = d1 * 0.625 + d2 * 0.25 + d3 * 0.125;
        const idx = (z * size * size + y * size + x) * 4;
        data[idx] = Math.round(fbm * 255);
        data[idx + 1] = Math.round(d1 * 255);
        data[idx + 2] = Math.round(d2 * 255);
        data[idx + 3] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedDetailTex3D = tex;
  return tex;
}

export interface VolumetricCloudController {
  material: THREE.MeshBasicNodeMaterial;
  uSteps: THREE.UniformNode<"float">;
  uBaseAltM: THREE.UniformNode<"float">;
  uTopAltM: THREE.UniformNode<"float">;
}

/**
 * Traversable 3D Volumetric Cumulus + High-Altitude Cirrus Material
 * Mounted on the sky cloud proxy sphere centered on cameraPosition (`depthTest: false`,
 * depth-clipped cleanly against terrain & aircraft via `viewportDepthTexture`).
 */
export function createVolumetricCloudSystem(
  atmo: AtmosphereUniforms,
  cloud2dNoiseTex: THREE.DataTexture,
  initialSteps = 32
): VolumetricCloudController {
  const shapeTex = getCloudShape3DTexture();
  const detailTex = getCloudDetail3DTexture();

  const uSteps = uniform(initialSteps);
  const uBaseAltM = uniform(1750.0);
  const uTopAltM = uniform(3150.0);

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.depthTest = false;

  // Dual-lobe Henyey-Greenstein phase function (silver lining + ambient back-scatter)
  const hgPhase = (cosTheta: THREE.Node<"float">, g: number) => {
    const g2 = g * g;
    return float(1.0 - g2).div(
      pow(max(float(1.0 + g2).sub(float(2.0 * g).mul(cosTheta)), float(0.02)), float(1.5)).mul(12.566)
    );
  };

  const sampleCloudDensity = (
    worldPt: THREE.Node<"vec3">,
    baseY: THREE.Node<"float">,
    topY: THREE.Node<"float">
  ) => {
    const hNorm = clamp(worldPt.y.sub(baseY).div(max(topY.sub(baseY), float(100.0))), float(0.0), float(1.0));
    // Rounded cumulus height profile (flat base, billowing anvil top)
    const heightGrad = smoothstep(float(0.0), float(0.16), hNorm).mul(
      smoothstep(float(1.0), float(0.62), hNorm)
    );

    const drift = vec3(
      atmo.uWindOffset.x.mul(145.0).add(time.mul(7.0)),
      float(0.0),
      atmo.uWindOffset.y.mul(145.0).add(time.mul(2.5))
    );
    const pMacro = worldPt.add(drift).mul(0.00011);
    const shapeSample = texture3D(shapeTex, pMacro);
    const baseShape = shapeSample.r.mul(0.75).add(shapeSample.g.mul(0.25));

    const coverage = clamp(atmo.uCloudCoverage, float(0.0), float(1.0));
    const threshold = float(0.84).sub(coverage.mul(0.58));
    let d = smoothstep(threshold, threshold.add(0.22), baseShape.mul(heightGrad.mul(1.18).add(0.1)));

    // Worley detail erosion at edges
    const detail = texture3D(detailTex, worldPt.add(drift).mul(0.00052)).r;
    d = clamp(d.sub(float(1.0).sub(detail).mul(0.24).mul(float(1.0).sub(d.mul(0.65)))), float(0.0), float(1.0));
    return d;
  };

  const raymarchResult = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const sunDir = normalize(atmo.uSunDir);
    const cosTheta = clamp(dot(dir, sunDir), float(-1.0), float(1.0));

    // True opaque scene ray distance (Reverse-Z safe via getViewPosition)
    const rawDepth = viewportDepthTexture(screenUV).r;
    const viewPos = getViewPosition(screenUV, rawDepth, cameraProjectionMatrixInverse);
    const hasSceneHit = rawDepth.greaterThan(float(0.00001));
    const sceneDist = hasSceneHit.select(viewPos.length(), float(90000.0));

    // World slab altitude bounds (relative to active floating origin)
    const baseY = uBaseAltM.sub(atmo.uGroundOriginAlt);
    const topY = uTopAltM.sub(atmo.uGroundOriginAlt);
    const camY = cameraPosition.y;

    // Slab intersection tMin / tMax
    const invDy = float(1.0).div(dir.y.abs().max(float(0.004)).mul(dir.y.sign().add(dir.y.equal(0).select(1.0, 0.0))));
    const tA = baseY.sub(camY).mul(invDy);
    const tB = topY.sub(camY).mul(invDy);
    const tSlabMin = min(tA, tB);
    const tSlabMax = max(tA, tB);

    const insideSlab = camY.greaterThanEqual(baseY).and(camY.lessThanEqual(topY));
    let tStart = insideSlab.select(float(14.0), max(tSlabMin, float(14.0)));
    let tEnd = min(tSlabMax, min(sceneDist, float(36000.0)));

    const validMarch = tEnd.greaterThan(tStart.add(5.0)).and(atmo.uCloudCoverage.greaterThan(float(0.02)));

    const accumCol = vec3(0.0).toVar();
    const transmittance = float(1.0).toVar();

    // Forward/backward Mie phase (silver lining)
    const phaseVal = mix(hgPhase(cosTheta, 0.72), hgPhase(cosTheta, -0.25), float(0.32)).mul(3.4).add(0.42);
    const dayLit = mix(vec3(0.99, 0.99, 1.0), vec3(0.055, 0.075, 0.13), atmo.uNightFactor)
      .mul(mix(vec3(1.0), atmo.uSunColor, float(0.55).mul(float(1.0).sub(atmo.uNightFactor))));
    const ambientCol = mix(
      atmo.uHorizonColor.mul(0.52).add(vec3(0.18, 0.22, 0.30)),
      vec3(0.02, 0.028, 0.055),
      atmo.uNightFactor
    );

    If(validMarch, () => {
      const stepsInt = int(clamp(uSteps, float(8.0), float(48.0)));
      const marchLen = tEnd.sub(tStart);
      const stepLen = marchLen.div(float(stepsInt));
      const jitter = interleavedGradientNoise(screenCoordinate.xy);

      Loop({ start: int(0), end: stepsInt, type: 'int', condition: '<' }, ({ i }) => {
        If(transmittance.lessThan(float(0.025)), () => {
          Break();
        });

        const t = tStart.add(stepLen.mul(float(i).add(jitter)));
        const samplePt = cameraPosition.add(dir.mul(t));

        const dens = sampleCloudDensity(samplePt, baseY, topY);
        If(dens.greaterThan(float(0.005)), () => {
          // 1-step directional shadow ray toward sun + Beer-Powder edge glow
          const sunPt = samplePt.add(sunDir.mul(190.0));
          const sunDens = sampleCloudDensity(sunPt, baseY, topY);
          const opticalSun = sunDens.mul(2.15);
          const beer = exp(opticalSun.negate());
          const powder = float(1.0).sub(exp(dens.mul(-3.2)));
          const lightEnergy = beer.mul(powder.mul(0.85).add(0.25)).mul(phaseVal);

          // Soft fade right before opaque aircraft / mountain surface
          const depthFade = smoothstep(t, t.add(110.0), sceneDist);
          const distFade = float(1.0).sub(smoothstep(float(22000.0), float(35500.0), t));
          const ext = dens.mul(stepLen).mul(0.0024).mul(depthFade).mul(distFade);

          const stepTrans = exp(ext.negate());
          const scatter = dayLit.mul(lightEnergy).add(ambientCol.mul(0.45));
          const integ = scatter.mul(float(1.0).sub(stepTrans));

          accumCol.addAssign(integ.mul(transmittance));
          transmittance.mulAssign(stepTrans);
        });
      });
    });

    // High-altitude Cirrus wisps (~8,800 m) visible above cumulus deck
    const cirrusAlt = float(8800.0).sub(atmo.uGroundOriginAlt);
    const tCirrus = cirrusAlt.sub(camY).div(max(dir.y.abs(), float(0.05)));
    const hitCirrus = dir.y.greaterThan(float(0.025))
      .and(camY.lessThan(cirrusAlt))
      .and(tCirrus.lessThan(sceneDist));
    If(hitCirrus, () => {
      const cUV = cameraPosition.xz
        .add(dir.xz.mul(min(tCirrus, float(55000.0))))
        .add(atmo.uWindOffset.mul(210.0))
        .mul(0.000042);
      const cNoise = texture(cloud2dNoiseTex, cUV).r.mul(0.65).add(
        texture(cloud2dNoiseTex, vec2(cUV.x.mul(2.8), cUV.y.mul(1.1)).add(0.31)).g.mul(0.35)
      );
      const cMask = smoothstep(float(0.58), float(0.86), cNoise)
        .mul(smoothstep(float(0.025), float(0.18), dir.y))
        .mul(float(0.34).add(atmo.uCloudCoverage.mul(0.25)));
      const cCol = mix(
        vec3(0.95, 0.96, 1.0).mul(mix(vec3(1.0), atmo.uSunColor, float(0.45))),
        vec3(0.05, 0.06, 0.11),
        atmo.uNightFactor
      );
      accumCol.addAssign(cCol.mul(cMask).mul(transmittance));
      transmittance.mulAssign(float(1.0).sub(cMask));
    });

    const alpha = clamp(float(1.0).sub(transmittance), float(0.0), float(0.94));
    const safeRgb = accumCol.div(max(alpha, float(0.001)));
    const horizonPoint = cameraPosition.add(dir.mul(min(tEnd, float(32000.0))));
    const aerialCloud = computeAerialPerspectiveNode(horizonPoint, safeRgb, atmo);

    return vec4(aerialCloud, alpha);
  });

  const cloudOut = raymarchResult();
  mat.colorNode = cloudOut.rgb;
  mat.opacityNode = cloudOut.a;

  return {
    material: mat,
    uSteps,
    uBaseAltM,
    uTopAltM,
  };
}
