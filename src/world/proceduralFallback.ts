/**
 * Deterministic Planetary Terrain & High-Detail Biome Synthesis
 * Used for instant high-resolution bootstrap terrain, runway/airport DEM flattening,
 * and crisp 256x256/512x512 satellite-style fallback orthophotos.
 */

import { WORLD_AIRPORTS, AirportDef } from '../core/airports';
import { DEG2RAD, TileBounds, haversineDistanceAndBearing } from '../core/geodesy';

// Fast deterministic 2D hash
function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2(x: number, y: number, octaves = 5): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    value += amp * (smoothNoise2(x * freq, y * freq) * 2.0 - 1.0);
    freq *= 2.03;
    amp *= 0.5;
  }
  return value;
}

export function ridgedFbm2(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(smoothNoise2(x * freq, y * freq) * 2.0 - 1.0);
    value += amp * n * n;
    freq *= 2.1;
    amp *= 0.5;
  }
  return value;
}

let activeDynamicAirport: AirportDef | null = null;

export function setActiveDynamicAirport(airport: AirportDef | null): void {
  activeDynamicAirport = airport;
}

/**
 * Find nearest airport within `maxDistM` to blend runway flattening & elevation cleanly.
 */
export function findNearestAirport(
  lat: number,
  lon: number,
  maxDistM = 35000
): { airport: AirportDef; distanceM: number } | null {
  let best: AirportDef | null = null;
  let bestDist = maxDistM;
  if (activeDynamicAirport) {
    const a = activeDynamicAirport;
    if (Math.abs(a.lat - lat) <= 0.6 && Math.abs(a.lon - lon) <= 0.8) {
      const { distanceM } = haversineDistanceAndBearing(lat, lon, a.lat, a.lon);
      if (distanceM < bestDist) {
        bestDist = distanceM;
        best = a;
      }
    }
  }
  for (const a of WORLD_AIRPORTS) {
    if (Math.abs(a.lat - lat) > 0.5 || Math.abs(a.lon - lon) > 0.7) continue;
    const { distanceM } = haversineDistanceAndBearing(lat, lon, a.lat, a.lon);
    if (distanceM < bestDist) {
      bestDist = distanceM;
      best = a;
    }
  }
  return best ? { airport: best, distanceM: bestDist } : null;
}

function getRunwayLocalCoords(
  lat: number,
  lon: number,
  airport: AirportDef
): { alongM: number; acrossM: number } {
  const dNorthM = (lat - airport.lat) * 111132.0;
  const dEastM = (lon - airport.lon) * 111320.0 * Math.cos(airport.lat * DEG2RAD);
  const hdgRad = airport.runwayHeadingDeg * DEG2RAD;
  const fwdX = Math.sin(hdgRad);
  const fwdZ = Math.cos(hdgRad);
  const alongM = dEastM * fwdX + dNorthM * fwdZ;
  const acrossM = dEastM * fwdZ - dNorthM * fwdX;
  return { alongM, acrossM };
}

/**
 * Smoothly flatten real Mapterhorn/Terrarium DEM heights inside and around airport runways
 * so 3D runways sit flush on real elevation tiles.
 */
export function flattenAirportRunwayElevation(
  lat: number,
  lon: number,
  rawElevM: number,
  padPadM = 0
): number {
  const nearest = findNearestAirport(lat, lon, 6000);
  if (!nearest) return rawElevM;

  const { airport } = nearest;
  const { alongM, acrossM } = getRunwayLocalCoords(lat, lon, airport);
  const halfLen = Math.max(360, airport.runwayLengthM * 0.56 + 60) + padPadM;
  const halfWid = Math.max(210, airport.runwayWidthM * 2.4 + 140) + padPadM;

  const excessAlong = Math.max(0, Math.abs(alongM) - halfLen);
  const excessAcross = Math.max(0, Math.abs(acrossM) - halfWid);
  const distFromPad = Math.hypot(excessAlong, excessAcross);

  if (distFromPad <= 0) return airport.elevationM;
  const blendDist = 260.0 + padPadM * 0.85;
  if (distFromPad >= blendDist) return rawElevM;

  const t = distFromPad / blendDist;
  const smooth = t * t * (3.0 - 2.0 * t);
  return airport.elevationM * (1.0 - smooth) + rawElevM * smooth;
}

/**
 * Returns [0..1] displacement mask: 0 on flat airport runways/aprons, smoothly 1 outside.
 */
export function computeAirportReliefMask(lat: number, lon: number, padPadM = 0): number {
  const nearest = findNearestAirport(lat, lon, 6000);
  if (!nearest) return 1.0;

  const { airport } = nearest;
  const { alongM, acrossM } = getRunwayLocalCoords(lat, lon, airport);
  const halfLen = Math.max(360, airport.runwayLengthM * 0.54 + 55) + padPadM;
  const halfWid = Math.max(205, airport.runwayWidthM * 2.2 + 130) + padPadM;

  const excessAlong = Math.max(0, Math.abs(alongM) - halfLen);
  const excessAcross = Math.max(0, Math.abs(acrossM) - halfWid);
  const distFromPad = Math.hypot(excessAlong, excessAcross);
  if (distFromPad <= 0) return 0.0;
  const blendDist = 180.0 + padPadM * 0.75;
  if (distFromPad >= blendDist) return 1.0;
  const t = distFromPad / blendDist;
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Smooth coastal bathymetry curve: gently submerges sea-level DEM vertices below the -1.9m
 * ocean plane without sharp vertical cliff jumps that cause blocky shoreline cutouts.
 */
export function smoothCoastalElevation(elevM: number): number {
  if (elevM >= 0.95) return elevM;
  const t = Math.max(0, Math.min(1, (0.95 - elevM) / 1.15));
  const smooth = t * t * (3.0 - 2.0 * t);
  return elevM - smooth * 2.45;
}

/**
 * Inject high-frequency fractal rock ridges, gullies, moraine steps, and dunes
 * onto base DEM elevations (scaled by reliefMask so runways & sea stay untouched).
 */
export function applyMicroTopographyDisplacement(
  lat: number,
  lon: number,
  baseElevM: number,
  reliefMask: number,
  detailScale = 1.0
): number {
  if (reliefMask <= 0.001 || baseElevM <= 0.12 || detailScale <= 0.001) return baseElevM;
  const wx = lon * 111.32 * Math.cos(lat * DEG2RAD);
  const wy = lat * 110.57;

  // High-frequency mountain/foothill crags & erosion gullies (70m - 420m wavelengths)
  const crag = ridgedFbm2(wx * 2.6 + 3.1, wy * 2.6 - 1.7, 3) - 0.35;
  const undulation = fbm2(wx * 5.2 - 2.2, wy * 5.2 + 4.9, 3);
  const fineRoll = fbm2(wx * 16.0 + 1.1, wy * 16.0 - 3.4, 2);

  // Stronger craggy displacement at higher elevations (alpine ridges/hills)
  const altScale = Math.min(1.0, Math.max(0.08, (baseElevM - 15) / 650));
  const coastalWeight = Math.min(1.0, Math.max(0.0, (baseElevM - 0.35) / 4.5));
  const deltaM =
    (crag * 28.0 * altScale + undulation * 9.5 * (0.20 + altScale * 0.80) + fineRoll * 3.0) *
    reliefMask *
    coastalWeight *
    detailScale;

  return baseElevM + deltaM;
}

/**
 * Returns the exact runway asphalt deck height (meters MSL) if (lat, lon) is over a known runway, or null.
 */
export function sampleRunwayDeckHeight(lat: number, lon: number): number | null {
  const nearest = findNearestAirport(lat, lon, 3200);
  if (!nearest) return null;
  const { airport } = nearest;
  const { alongM, acrossM } = getRunwayLocalCoords(lat, lon, airport);
  if (
    Math.abs(alongM) <= airport.runwayLengthM * 0.52 &&
    Math.abs(acrossM) <= airport.runwayWidthM * 0.72
  ) {
    return airport.elevationM + 0.35;
  }
  return null;
}

/**
 * Sample synthetic planetary terrain height (meters MSL) at (lat, lon)
 * with tight runway plateau flattening near known airports and dramatic surrounding relief.
 */
export function sampleProceduralElevation(lat: number, lon: number, padPadM = 0): number {
  const nearest = findNearestAirport(lat, lon, 65000);
  const wx = lon * 111.32 * Math.cos(lat * DEG2RAD);
  const wy = lat * 110.57;

  const base = 45 + fbm2(wx * 0.03, wy * 0.03, 4) * 180;
  const ridge = ridgedFbm2(wx * 0.075 + 13.7, wy * 0.075 - 5.2, 5);
  const subRidge = ridgedFbm2(wx * 0.42 - 4.1, wy * 0.42 + 9.3, 4);

  if (nearest) {
    const { airport } = nearest;
    const { distanceM } = nearest;
    const rKm = distanceM / 1000;
    let regionalHeight = airport.elevationM;

    if (airport.biomeHint === 'alpine') {
      const valley = fbm2(wx * 0.11, wy * 0.11, 5) * 440;
      const peaks = Math.pow(ridge, 1.25) * 1880 + subRidge * 210;
      regionalHeight = airport.elevationM - 240 + valley + peaks;
    } else if (airport.biomeHint === 'coastal') {
      const coastalRidge = Math.max(-28, fbm2(wx * 0.09, wy * 0.09, 4) * 280 + ridge * 260 + subRidge * 65 - 75);
      regionalHeight = airport.elevationM + coastalRidge;
    } else if (airport.biomeHint === 'urban') {
      regionalHeight = airport.elevationM + fbm2(wx * 0.08, wy * 0.08, 4) * 55 + ridge * 45 + subRidge * 18;
    } else if (airport.biomeHint === 'desert') {
      const dunes = Math.sin(wx * 2.2 + fbm2(wx * 0.4, wy * 0.4, 2) * 3.4) * 22;
      regionalHeight = airport.elevationM + Math.max(0, fbm2(wx * 0.05, wy * 0.05, 3) * 65 + dunes + subRidge * 24);
    } else {
      regionalHeight = airport.elevationM + fbm2(wx * 0.11, wy * 0.11, 4) * 310 + ridge * 520 + subRidge * 95;
    }

    const mask = computeAirportReliefMask(lat, lon, padPadM);
    const macroBlend = Math.max(0, Math.min(1, (rKm - 25) / 40));
    const macroH = regionalHeight * (1 - macroBlend) + (base + ridge * 350 + subRidge * 70) * macroBlend;
    return airport.elevationM * (1 - mask) + macroH * mask;
  }

  return Math.max(-40, base + Math.pow(ridge, 1.35) * 740 + subRidge * 110);
}

/**
 * Synthesize high-detail satellite orthophoto color for a pixel at (lat, lon, elev, slope).
 */
export function synthesizeSatellitePixel(
  lat: number,
  lon: number,
  elev: number,
  slope: number,
  biomeHint: AirportDef['biomeHint'] | 'mixed',
  hillshade = 1.0
): [number, number, number] {
  if (elev <= 0.35) {
    const depthFactor = Math.min(1, Math.max(0, -elev / 30));
    const r = Math.round(28 * (1 - depthFactor) + 10 * depthFactor);
    const g = Math.round(88 * (1 - depthFactor) + 34 * depthFactor);
    const b = Math.round(122 * (1 - depthFactor) + 72 * depthFactor);
    return [r, g, b];
  }

  // Coastal wet sand / pebble beach band
  if (elev < 3.5 && biomeHint === 'coastal') {
    const beachT = Math.max(0, Math.min(1, (3.5 - elev) / 3.2));
    return [
      Math.round(168 * beachT + 92 * (1 - beachT)),
      Math.round(154 * beachT + 106 * (1 - beachT)),
      Math.round(124 * beachT + 74 * (1 - beachT)),
    ];
  }

  const wx = lon * 111.32 * Math.cos(lat * DEG2RAD);
  const wy = lat * 110.57;

  // Multi-scale organic + sharp cadastral farmland + secondary road synthesis
  const macro = fbm2(wx * 1.4, wy * 1.4, 3) * 0.5 + 0.5;
  const meso = fbm2(wx * 4.8, wy * 4.8, 3) * 0.5 + 0.5;
  const micro = fbm2(wx * 16.0, wy * 16.0, 3) * 0.5 + 0.5;
  const fine = hash2(Math.floor(wx * 220), Math.floor(wy * 220));

  // Warped dual-angle cadastral parcel grid for authentic European/world farmland
  const warpX = wx + (meso - 0.5) * 0.08;
  const warpY = wy + (macro - 0.5) * 0.08;
  const rx = warpX * 0.85 + warpY * 0.52;
  const ry = -warpX * 0.52 + warpY * 0.85;
  const fx = rx * 6.4;
  const fy = ry * 6.4;
  const parcelId = hash2(Math.floor(fx), Math.floor(fy));
  const parcelCrop = hash2(Math.floor(fx) + 37, Math.floor(fy) + 91);
  const edgeX = Math.abs(fx - Math.floor(fx) - 0.5);
  const edgeY = Math.abs(fy - Math.floor(fy) - 0.5);
  const hedgerow = edgeX > 0.462 || edgeY > 0.462 ? 1 : 0;

  let r = 82;
  let g = 104;
  let b = 64;

  if (biomeHint === 'desert') {
    const ripple = Math.sin(wx * 52 + micro * 5.2) * 10;
    r = 186 + micro * 30 + ripple;
    g = 152 + micro * 25 + ripple * 0.8;
    b = 108 + micro * 18 + ripple * 0.5;
  } else if (biomeHint === 'urban') {
    const arterialU = Math.abs((wx * 3.8) % 1);
    const arterialV = Math.abs((wy * 3.8) % 1);
    const streetU = Math.abs((wx * 14.5) % 1);
    const streetV = Math.abs((wy * 14.5) % 1);
    const isRoad = arterialU < 0.045 || arterialV < 0.045 || streetU < 0.065 || streetV < 0.065;
    const isPark = macro > 0.58 || parcelId < 0.30;
    if (isRoad) {
      r = 52 + fine * 14;
      g = 56 + fine * 14;
      b = 62 + fine * 14;
    } else if (isPark) {
      r = 46 + parcelCrop * 30 + micro * 20;
      g = 86 + parcelId * 34 + micro * 26;
      b = 40 + parcelCrop * 14 + micro * 12;
      if (hedgerow) {
        r *= 0.68;
        g *= 0.74;
        b *= 0.64;
      }
    } else if (parcelId > 0.66) {
      // Crisp European terracotta & warm brick residential blocks
      r = 122 + fine * 18 + micro * 22;
      g = 78 + fine * 12 + micro * 16;
      b = 60 + fine * 10 + micro * 14;
    } else {
      // Crisp light slate / concrete commercial industrial aprons
      r = 88 + parcelCrop * 28 + micro * 18;
      g = 90 + parcelCrop * 26 + micro * 18;
      b = 84 + parcelCrop * 22 + micro * 16;
    }
  } else {
    const forestMask = smoothNoise2(wx * 1.6 + 4.1, wy * 1.6 - 2.3) + (micro - 0.5) * 0.24;
    if (forestMask > 0.54) {
      // Rich evergreen/broadleaf canopy stipple
      const canopySpec = (fine - 0.5) * 32;
      r = 34 + micro * 20 + canopySpec * 0.65;
      g = 68 + micro * 28 + canopySpec;
      b = 31 + micro * 14 + canopySpec * 0.55;
    } else if (parcelCrop > 0.78) {
      // Warm harvest meadow / golden pasture without high-contrast tan spots
      r = 96 + parcelId * 22 + micro * 16;
      g = 108 + parcelId * 22 + micro * 16;
      b = 58 + micro * 12;
      if (hedgerow) {
        r *= 0.74;
        g *= 0.80;
        b *= 0.70;
      }
    } else if (parcelCrop < 0.18) {
      // Rich tilled olive-loam pasture
      r = 72 + parcelId * 16 + micro * 12;
      g = 86 + parcelId * 18 + micro * 14;
      b = 50 + micro * 10;
      if (hedgerow) {
        r *= 0.78;
        g *= 0.84;
        b *= 0.74;
      }
    } else {
      // Vibrant clover, meadow & irrigated crop parcels
      r = 60 + parcelId * 28 + micro * 18;
      g = 96 + parcelId * 28 + micro * 20;
      b = 48 + parcelId * 14 + micro * 12;
      if (hedgerow) {
        r *= 0.76;
        g *= 0.82;
        b *= 0.72;
      }
    }
  }

  // Steep rock / cliff strata exposure
  const rockMask = Math.max(0, Math.min(1, (slope - 0.16) * 2.6));
  if (rockMask > 0.01) {
    const strata = 0.74 + 0.52 * smoothNoise2(wx * 28, elev * 0.095 + wy * 28);
    const rr = (106 + micro * 32) * strata;
    const rg = (102 + micro * 30) * strata;
    const rb = (96 + micro * 26) * strata;
    r = r * (1 - rockMask) + rr * rockMask;
    g = g * (1 - rockMask) + rg * rockMask;
    b = b * (1 - rockMask) + rb * rockMask;
  }

  // Alpine snowline
  const snowLine = Math.max(1950, 4150 - Math.abs(lat) * 32);
  if (elev > snowLine && slope < 0.62) {
    const snowMask =
      Math.max(0, Math.min(1, (elev - snowLine) / 480)) *
      Math.max(0, 1 - Math.max(0, slope - 0.25) * 1.8);
    r = r * (1 - snowMask) + 236 * snowMask;
    g = g * (1 - snowMask) + 242 * snowMask;
    b = b * (1 - snowMask) + 248 * snowMask;
  }

  // Apply subtle baked hillshading so mountain relief pops crisply
  const shade = Math.max(0.66, Math.min(1.20, hillshade));
  return [
    Math.max(0, Math.min(255, Math.round(r * shade))),
    Math.max(0, Math.min(255, Math.round(g * shade))),
    Math.max(0, Math.min(255, Math.round(b * shade))),
  ];
}

/**
 * Fast full-tile RGBA orthophoto synthesis from a height grid.
 */
export function synthesizeTileOrthoRGBA(
  bounds: TileBounds,
  heights: Float32Array,
  gridSize: number,
  texSize: number,
  biomeHint: AirportDef['biomeHint'] | 'mixed'
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(texSize * texSize * 4);
  const dLat = bounds.northLat - bounds.southLat;
  const dLon = bounds.eastLon - bounds.westLon;
  const cellLatM = (dLat * 111132) / Math.max(1, gridSize - 1);
  const cellLonM =
    (dLon * 111320 * Math.cos(bounds.centerLat * DEG2RAD)) / Math.max(1, gridSize - 1);

  for (let py = 0; py < texSize; py++) {
    const v = py / (texSize - 1);
    const lat = bounds.northLat - v * dLat;
    const gyf = v * (gridSize - 1);
    const gy = Math.min(gridSize - 2, Math.floor(gyf));
    const fy = gyf - gy;

    for (let px = 0; px < texSize; px++) {
      const u = px / (texSize - 1);
      const lon = bounds.westLon + u * dLon;
      const gxf = u * (gridSize - 1);
      const gx = Math.min(gridSize - 2, Math.floor(gxf));
      const fx = gxf - gx;

      const h00 = heights[gy * gridSize + gx];
      const h10 = heights[gy * gridSize + gx + 1];
      const h01 = heights[(gy + 1) * gridSize + gx];
      const h11 = heights[(gy + 1) * gridSize + gx + 1];
      const h =
        h00 * (1 - fx) * (1 - fy) +
        h10 * fx * (1 - fy) +
        h01 * (1 - fx) * fy +
        h11 * fx * fy;

      const dhdx = ((h10 - h00) * (1 - fy) + (h11 - h01) * fy) / Math.max(1, cellLonM);
      const dhdz = ((h01 - h00) * (1 - fx) + (h11 - h10) * fx) / Math.max(1, cellLatM);
      const slope = Math.min(1, Math.hypot(dhdx, dhdz));
      // Sun from NW/W subtle relief shading
      const hillshade = 1.0 + (-dhdx * 0.45 + -dhdz * 0.35) * 0.48;

      const [r, g, b] = synthesizeSatellitePixel(lat, lon, h, slope, biomeHint, hillshade);
      const idx = (py * texSize + px) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }
  return pixels;
}
