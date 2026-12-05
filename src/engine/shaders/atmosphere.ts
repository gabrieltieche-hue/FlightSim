/**
 * Physical Rayleigh / Mie / Ozone Atmospheric Sky, Aerial Perspective & Dynamic IBL
 * Inspired by Hillaire (2020) Production-Ready Atmosphere:
 *  - Analytic optical air-mass scattering + ozone Chappuis absorption belt
 *  - Anti-aliased starfield, Milky Way galactic band, and lunar disc at night
 *  - Shared 3D aerial perspective node for terrain, ocean, and world geometry
 *  - Offscreen IBL dome scene baked via PMREMGenerator for dynamic PBR reflections
 */

import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  mix,
  normalize,
  positionWorld,
  pow,
  sin,
  smoothstep,
  vec3,
} from 'three/tsl';
import type { AtmosphereUniforms } from './tslMaterials';

export function computePhysicalSkyColorNode(
  dirInput: THREE.Node<"vec3">,
  atmo: AtmosphereUniforms,
  includeStarsAndSun: boolean
) {
  const dir = normalize(dirInput);
  const upAmt = clamp(dir.y, float(-0.2), float(1.0));
  const sunDir = normalize(atmo.uSunDir);
  const sunDot = clamp(dot(dir, sunDir), float(-1.0), float(1.0));
  const sunElev = sunDir.y;

  // Optical air-mass along view ray (Chapman-inspired inverse zenith factor)
  const cosView = max(dir.y, float(0.015));
  const airMass = float(1.0).div(cosView.add(float(0.15).mul(pow(float(93.885).sub(cosView.mul(50.0)), float(-1.253))).max(float(0.06))));
  const optDepth = clamp(airMass.mul(0.085), float(0.04), float(1.8));

  // Sun air-mass extinction (warm amber-red sunset, crisp white zenith)
  const sunCos = max(sunElev, float(0.0));
  const sunAirMass = float(1.0).div(sunCos.add(float(0.095)));
  const rayleighBeta = vec3(0.18, 0.44, 0.98);
  const ozoneBeta = vec3(0.065, 0.188, 0.0085);
  const sunTransmit = exp(
    rayleighBeta.mul(sunAirMass.mul(0.14)).add(ozoneBeta.mul(sunAirMass.mul(0.28))).negate()
  );

  // Rayleigh & Mie phase functions
  const rayleighPhase = float(0.75).mul(float(1.0).add(sunDot.mul(sunDot)));
  const g = float(0.76);
  const g2 = g.mul(g);
  const mieDenom = pow(max(float(1.0).add(g2).sub(g.mul(2.0).mul(sunDot)), float(0.01)), float(1.5));
  const miePhase = float(1.0).sub(g2).div(mieDenom).mul(0.22);

  // Day/twilight sky radiance from single-scatter + multi-scatter ambient term
  const zenithCol = vec3(0.055, 0.24, 0.66);
  const horizonBase = mix(
    vec3(0.56, 0.77, 0.95),
    vec3(0.96, 0.50, 0.24),
    smoothstep(float(0.28), float(-0.04), sunElev)
  );
  const multiScatter = mix(zenithCol, horizonBase, pow(float(1.0).sub(clamp(upAmt, float(0.0), float(1.0))), float(2.2)));
  const rayleighScatter = rayleighBeta.mul(rayleighPhase).mul(optDepth).mul(sunTransmit).mul(0.55);
  const mieScatter = vec3(1.0, 0.88, 0.74).mul(miePhase).mul(optDepth.mul(0.55)).mul(sunTransmit);

  const dayVisibility = smoothstep(float(-0.14), float(0.08), sunElev);
  let sky = multiScatter.add(rayleighScatter).add(mieScatter).mul(dayVisibility.mul(0.92).add(0.08));

  // Night sky base + twilight ozone purple-blue belt
  const nightZenith = vec3(0.008, 0.014, 0.036);
  const nightHorizon = vec3(0.032, 0.052, 0.105);
  const nightDome = mix(
    nightZenith,
    nightHorizon,
    pow(float(1.0).sub(clamp(upAmt, float(0.0), float(1.0))), float(2.6))
  );
  sky = mix(sky, nightDome, atmo.uNightFactor);

  // Storm / overcast atmospheric desaturation
  const storm = clamp(atmo.uCloudCoverage.mul(0.36).add(atmo.uRainIntensity.mul(0.42)), float(0.0), float(0.85));
  const overcastDay = mix(vec3(0.22, 0.26, 0.32), vec3(0.44, 0.48, 0.55), clamp(float(1.0).sub(upAmt), float(0.0), float(1.0)));
  const overcastNight = vec3(0.022, 0.028, 0.042);
  sky = mix(sky, mix(overcastDay, overcastNight, atmo.uNightFactor), storm);

  if (includeStarsAndSun) {
    // Solar disc & coronal aureole
    const sunDisc = smoothstep(float(0.9991), float(0.99975), sunDot).mul(9.5);
    const sunHalo = pow(max(sunDot, float(0.0)), float(42.0)).mul(0.85);
    const sunVis = smoothstep(float(-0.04), float(0.04), sunElev).mul(float(1.0).sub(storm.mul(0.85)));
    sky = sky.add(atmo.uSunColor.mul(sunDisc.add(sunHalo)).mul(sunVis));

    // Lunar disc & cool night halo opposite sun
    const moonDir = normalize(vec3(sunDir.x.negate(), abs(sunDir.y).mul(0.55).add(0.22), sunDir.z.negate()));
    const moonDot = clamp(dot(dir, moonDir), float(0.0), float(1.0));
    const moonDisc = smoothstep(float(0.99945), float(0.99985), moonDot).mul(2.4);
    const moonHalo = pow(moonDot, float(64.0)).mul(0.22);
    sky = sky.add(vec3(0.78, 0.86, 1.0).mul(moonDisc.add(moonHalo)).mul(atmo.uNightFactor).mul(float(1.0).sub(storm)));

    // Anti-aliased starfield + subtle Milky Way galactic ribbon
    const starVis = atmo.uNightFactor.mul(smoothstep(float(0.02), float(0.24), upAmt)).mul(float(1.0).sub(storm.mul(0.9)));
    const grid = floor(dir.mul(260.0));
    const fracCell = fract(dir.mul(260.0)).sub(0.5);
    const cellDist = dot(fracCell, fracCell);
    const starHash = fract(sin(dot(grid, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const starPoint = smoothstep(float(0.992), float(0.9996), starHash)
      .mul(smoothstep(float(0.24), float(0.02), cellDist));
    const starTint = mix(vec3(0.82, 0.90, 1.0), vec3(1.0, 0.88, 0.72), fract(starHash.mul(19.3)));
    sky = sky.add(starTint.mul(starPoint.mul(2.2)).mul(starVis));

    const galacticPlane = abs(dot(dir, normalize(vec3(0.45, 0.52, -0.72))));
    const milkyWay = exp(galacticPlane.mul(-6.5)).mul(0.032).mul(starVis);
    sky = sky.add(vec3(0.48, 0.58, 0.82).mul(milkyWay));
  }

  // Smooth ground-albedo hemisphere below horizon
  const belowMask = smoothstep(float(0.02), float(-0.14), dir.y);
  const groundAlbedo = mix(atmo.uHorizonColor.mul(0.62), vec3(0.018, 0.022, 0.036), atmo.uNightFactor);
  sky = mix(sky, groundAlbedo, belowMask);

  return sky;
}

export function createPhysicalSkyMaterial(
  atmo: AtmosphereUniforms
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.depthWrite = false;

  mat.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    return computePhysicalSkyColorNode(dir, atmo, true);
  })();

  return mat;
}

/**
 * Shared 3D Physical Aerial Perspective replacing flat FogExp2:
 * Computes distance + altitude-aware Rayleigh in-scattering toward the horizon & solar forward lobe.
 */
export function computeAerialPerspectiveNode(
  worldPos: THREE.Node<"vec3">,
  baseColor: THREE.Node<"vec3">,
  atmo: AtmosphereUniforms
) {
  const viewVec = worldPos.sub(cameraPosition);
  const dist = viewVec.length();
  const viewDir = viewVec.div(max(dist, float(0.001)));
  const sunDirN = normalize(atmo.uSunDir);

  // Altitude attenuation: air becomes thinner at high flight levels (e.g. 40,000 ft)
  const camAltKm = max(cameraPosition.y.add(atmo.uGroundOriginAlt), float(0.0)).mul(0.001);
  const airDensity = exp(camAltKm.mul(-0.085));
  const rainTurbidity = float(1.0).add(atmo.uRainIntensity.mul(3.6)).add(atmo.uCloudCoverage.mul(0.45));

  const hazeDist = dist.mul(airDensity).mul(rainTurbidity);
  const nearScatter = float(1.0).sub(exp(hazeDist.mul(-0.000018)));
  const farHorizon = smoothstep(float(24000.0), float(75000.0), dist);
  const aerialT = clamp(nearScatter.mul(0.78).add(farHorizon.mul(0.45)), float(0.0), float(0.95));

  const sunAlign = pow(max(dot(viewDir, sunDirN), float(0.0)), float(5.0));
  const scatterColor = mix(
    atmo.uHorizonColor,
    atmo.uSunColor.mul(0.92),
    sunAlign.mul(0.36).mul(float(1.0).sub(atmo.uNightFactor))
  );

  return mix(baseColor, scatterColor, aerialT);
}

/**
 * Creates a lightweight offscreen sky+ground dome scene for dynamic PMREM IBL baking.
 */
export function createDynamicIblScene(atmo: AtmosphereUniforms): {
  scene: THREE.Scene;
  dispose: () => void;
} {
  const iblScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(20, 24, 14);
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;

  mat.colorNode = Fn(() => {
    const dir = normalize(positionWorld);
    return computePhysicalSkyColorNode(dir, atmo, false);
  })();

  const dome = new THREE.Mesh(geo, mat);
  iblScene.add(dome);

  return {
    scene: iblScene,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
