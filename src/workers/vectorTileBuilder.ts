/**
 * OpenFreeMap Vector Tile Parser & 3D Geometry Builder (Runs inside Terrain Web Worker)
 *  - Dynamically resolves OpenFreeMap TileJSON (/planet -> /backup_planet fallback)
 *  - Extrudes 3D buildings with procedural roofs (flat/gabled/hipped/pyramidal/dome) & night-lit masks
 *  - Extrudes 3D highway/rail bridges (brunnel === 'bridge')
 *  - Rasterizes 256x256 per-tile vectorMaskPixels (R=inland water, G=roads, B=aeroway, A=tree exclusion)
 *  - Generates biome-aware 3D forest trees & highway streetlights in tile-local coordinates
 */

import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { DEG2RAD, TileBounds, tileToBounds } from '../core/geodesy';
import { writeMatrix4TRS_Y } from '../world/terrainMeshBuilder';
import { computeAirportReliefMask } from '../world/proceduralFallback';
import { isPointInEbawExclusion } from '../world/ebawMasks';
import { tileCache } from '../world/tileCache';

export interface VectorTileBuildResult {
  vectorMaskPixels: Uint8Array; // 256*256*4 RGBA
  bldgPositions: Float32Array;
  bldgNormals: Float32Array;
  bldgUvs: Float32Array;
  bldgColors: Float32Array;
  bldgNightLit: Float32Array;
  bldgIndices: Uint32Array;
  bridgePositions: Float32Array;
  bridgeNormals: Float32Array;
  bridgeColors: Float32Array;
  bridgeIndices: Uint32Array;
  streetlightPositions: Float32Array; // xyz local triplets
  coniferMatrices: Float32Array;
  coniferColors: Float32Array;
  broadleafMatrices: Float32Array;
  broadleafColors: Float32Array;
}

const MASK_SIZE = 256;
const MAX_BLDG_VERTS = 42000;
const MAX_BRIDGE_VERTS = 12000;
const MAX_TREES_CONIFER = 420;
const MAX_TREES_BROADLEAF = 420;
const MAX_STREETLIGHTS = 160;

let cachedOfmTemplate: string | null = null;
let ofmResolvePromise: Promise<string | null> | null = null;
let ofmDisabledUntil = 0;

function hashInt(a: number, b: number, salt: number): number {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

async function fetchWithTimeout(url: string, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, mode: 'cors' });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveOpenFreeMapTemplate(): Promise<string | null> {
  if (cachedOfmTemplate) return cachedOfmTemplate;
  if (Date.now() < ofmDisabledUntil) return null;
  if (ofmResolvePromise) return ofmResolvePromise;

  ofmResolvePromise = (async () => {
    const endpoints = [
      'https://tiles.openfreemap.org/planet',
      'https://tiles.openfreemap.org/backup_planet',
    ];
    for (const url of endpoints) {
      try {
        const resp = await fetchWithTimeout(url, 4000);
        if (!resp.ok) continue;
        const json = (await resp.json()) as { tiles?: string[] };
        const tpl = json?.tiles?.[0];
        if (typeof tpl === 'string' && tpl.includes('{z}') && tpl.includes('{x}') && tpl.includes('{y}')) {
          cachedOfmTemplate = tpl;
          return tpl;
        }
      } catch {
        // Try next mirror
      }
    }
    ofmDisabledUntil = Date.now() + 25000;
    return null;
  })().finally(() => {
    ofmResolvePromise = null;
  });

  return ofmResolvePromise;
}

async function fetchOpenFreeMapPbf(vecZ: number, vx: number, vy: number): Promise<ArrayBuffer | null> {
  const cacheKey = `vec:ofm:${vecZ}/${vx}/${vy}`;
  const cached = await tileCache.get(cacheKey);
  if (cached && cached.byteLength > 32) return cached;

  const tpl = await resolveOpenFreeMapTemplate();
  if (!tpl) return null;

  const url = tpl
    .replace('{z}', String(vecZ))
    .replace('{x}', String(vx))
    .replace('{y}', String(vy));

  try {
    const resp = await fetchWithTimeout(url, 4800);
    if (!resp.ok) return null;
    const arr = await resp.arrayBuffer();
    if (arr.byteLength > 16) {
      void tileCache.put(cacheKey, arr);
      return arr;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function sampleHeightsBilinear(
  heights: Float32Array,
  gridSize: number,
  u: number,
  v: number
): number {
  const uc = Math.max(0, Math.min(1, u));
  const vc = Math.max(0, Math.min(1, v));
  const gx = Math.min(gridSize - 1.001, uc * (gridSize - 1));
  const gz = Math.min(gridSize - 1.001, vc * (gridSize - 1));
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const h00 = heights[iz * gridSize + ix];
  const h10 = heights[iz * gridSize + ix + 1];
  const h01 = heights[(iz + 1) * gridSize + ix];
  const h11 = heights[(iz + 1) * gridSize + ix + 1];
  return (
    h00 * (1 - fx) * (1 - fz) +
    h10 * fx * (1 - fz) +
    h01 * (1 - fx) * fz +
    h11 * fx * fz
  );
}

function sampleHeightsSlope(
  heights: Float32Array,
  gridSize: number,
  tileW: number,
  tileH: number,
  u: number,
  v: number
): number {
  const du = 1 / Math.max(8, gridSize - 1);
  const hL = sampleHeightsBilinear(heights, gridSize, u - du, v);
  const hR = sampleHeightsBilinear(heights, gridSize, u + du, v);
  const hU = sampleHeightsBilinear(heights, gridSize, u, v - du);
  const hD = sampleHeightsBilinear(heights, gridSize, u, v + du);
  const dx = (hR - hL) / Math.max(1, tileW * du * 2);
  const dz = (hD - hU) / Math.max(1, tileH * du * 2);
  return Math.hypot(dx, dz);
}

function signedArea2D(pts: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a * 0.5;
}

function pointInTriangle2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number
): boolean {
  const v0x = cx - ax;
  const v0z = cz - az;
  const v1x = bx - ax;
  const v1z = bz - az;
  const v2x = px - ax;
  const v2z = pz - az;

  const dot00 = v0x * v0x + v0z * v0z;
  const dot01 = v0x * v1x + v0z * v1z;
  const dot02 = v0x * v2x + v0z * v2z;
  const dot11 = v1x * v1x + v1z * v1z;
  const dot12 = v1x * v2x + v1z * v2z;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-10) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

/**
 * Simple ear-clipping triangulator for 2D polygon rings in XZ plane (returns index triples into pts).
 */
function triangulateRingXZ(pts: Array<[number, number]>): number[] {
  const n = pts.length;
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];

  // Ensure CCW winding in XZ
  const area = signedArea2D(pts);
  const idxList: number[] = [];
  if (area >= 0) {
    for (let i = 0; i < n; i++) idxList.push(i);
  } else {
    for (let i = n - 1; i >= 0; i--) idxList.push(i);
  }

  const tris: number[] = [];
  let guard = n * 4;
  while (idxList.length > 3 && guard-- > 0) {
    let clipped = false;
    const m = idxList.length;
    for (let i = 0; i < m; i++) {
      const i0 = idxList[(i - 1 + m) % m];
      const i1 = idxList[i];
      const i2 = idxList[(i + 1) % m];
      const ax = pts[i0][0], az = pts[i0][1];
      const bx = pts[i1][0], bz = pts[i1][1];
      const cx = pts[i2][0], cz = pts[i2][1];

      const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (cross <= 1e-7) continue;

      let hasInside = false;
      for (let k = 0; k < m; k++) {
        const ik = idxList[k];
        if (ik === i0 || ik === i1 || ik === i2) continue;
        if (pointInTriangle2D(pts[ik][0], pts[ik][1], ax, az, bx, bz, cx, cz)) {
          hasInside = true;
          break;
        }
      }
      if (hasInside) continue;

      tris.push(i0, i1, i2);
      idxList.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idxList.length === 3) {
    tris.push(idxList[0], idxList[1], idxList[2]);
  }
  return tris;
}

function rasterizeThickLine(
  mask: Uint8Array,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  radiusPx: number,
  channelOffset: number,
  val = 255,
  alsoExcludeTree = true
): void {
  const x0 = u0 * (MASK_SIZE - 1);
  const y0 = (1 - v0) * (MASK_SIZE - 1);
  const x1 = u1 * (MASK_SIZE - 1);
  const y1 = (1 - v1) * (MASK_SIZE - 1);
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  const r2 = radiusPx * radiusPx;
  const rCeil = Math.ceil(radiusPx);

  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    const minX = Math.max(0, Math.floor(cx - rCeil));
    const maxX = Math.min(MASK_SIZE - 1, Math.ceil(cx + rCeil));
    const minY = Math.max(0, Math.floor(cy - rCeil));
    const maxY = Math.min(MASK_SIZE - 1, Math.ceil(cy + rCeil));
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= r2) {
          const idx = (py * MASK_SIZE + px) * 4;
          if (val > mask[idx + channelOffset]) {
            mask[idx + channelOffset] = val;
          }
          if (alsoExcludeTree) mask[idx + 3] = 255;
        }
      }
    }
  }
}

function rasterizePolygonMask(
  mask: Uint8Array,
  ringUV: Array<[number, number]>,
  channelOffset: number,
  val = 255,
  alsoExcludeTree = true
): void {
  if (ringUV.length < 3) return;
  let minY = MASK_SIZE;
  let maxY = -1;
  let minX = MASK_SIZE;
  let maxX = -1;
  const ptsPx: Array<[number, number]> = [];
  for (let i = 0; i < ringUV.length; i++) {
    const px = ringUV[i][0] * (MASK_SIZE - 1);
    const py = (1 - ringUV[i][1]) * (MASK_SIZE - 1);
    ptsPx.push([px, py]);
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(MASK_SIZE - 1, Math.ceil(maxY));
  if (yStart > yEnd || maxX < 0 || minX >= MASK_SIZE) return;

  const nodes: number[] = [];
  for (let py = yStart; py <= yEnd; py++) {
    nodes.length = 0;
    for (let i = 0, j = ptsPx.length - 1; i < ptsPx.length; j = i++) {
      const yi = ptsPx[i][1];
      const yj = ptsPx[j][1];
      if ((yi < py && yj >= py) || (yj < py && yi >= py)) {
        const xi = ptsPx[i][0];
        const xj = ptsPx[j][0];
        nodes.push(xi + ((py - yi) / (yj - yi)) * (xj - xi));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let k = 0; k + 1 < nodes.length; k += 2) {
      const xStart = Math.max(0, Math.ceil(nodes[k]));
      const xEnd = Math.min(MASK_SIZE - 1, Math.floor(nodes[k + 1]));
      for (let px = xStart; px <= xEnd; px++) {
        const idx = (py * MASK_SIZE + px) * 4;
        if (val > mask[idx + channelOffset]) {
          mask[idx + channelOffset] = val;
        }
        if (alsoExcludeTree) mask[idx + 3] = 255;
      }
    }
  }
}

export async function buildVectorTileAssets(
  z: number,
  x: number,
  y: number,
  bounds: TileBounds,
  heights: Float32Array,
  gridSize: number,
  tileW: number,
  tileH: number,
  options: {
    fetchVector: boolean;
    maxTrees: number;
  }
): Promise<VectorTileBuildResult> {
  const vectorMaskPixels = new Uint8Array(MASK_SIZE * MASK_SIZE * 4);
  const emptyF32 = new Float32Array(0);
  const emptyU32 = new Uint32Array(0);

  if (!options.fetchVector || z < 13) {
    return {
      vectorMaskPixels,
      bldgPositions: emptyF32,
      bldgNormals: emptyF32,
      bldgUvs: emptyF32,
      bldgColors: emptyF32,
      bldgNightLit: emptyF32,
      bldgIndices: emptyU32,
      bridgePositions: emptyF32,
      bridgeNormals: emptyF32,
      bridgeColors: emptyF32,
      bridgeIndices: emptyU32,
      streetlightPositions: emptyF32,
      coniferMatrices: emptyF32,
      coniferColors: emptyF32,
      broadleafMatrices: emptyF32,
      broadleafColors: emptyF32,
    };
  }

  const vecZ = Math.min(z, 14);
  const shift = z - vecZ;
  const vx = x >> shift;
  const vy = y >> shift;
  const pbfBuf = await fetchOpenFreeMapPbf(vecZ, vx, vy);
  if (!pbfBuf) {
    return {
      vectorMaskPixels,
      bldgPositions: emptyF32,
      bldgNormals: emptyF32,
      bldgUvs: emptyF32,
      bldgColors: emptyF32,
      bldgNightLit: emptyF32,
      bldgIndices: emptyU32,
      bridgePositions: emptyF32,
      bridgeNormals: emptyF32,
      bridgeColors: emptyF32,
      bridgeIndices: emptyU32,
      streetlightPositions: emptyF32,
      coniferMatrices: emptyF32,
      coniferColors: emptyF32,
      broadleafMatrices: emptyF32,
      broadleafColors: emptyF32,
    };
  }

  let vt: VectorTile;
  try {
    vt = new VectorTile(new PbfReader(new Uint8Array(pbfBuf)));
  } catch {
    return {
      vectorMaskPixels,
      bldgPositions: emptyF32,
      bldgNormals: emptyF32,
      bldgUvs: emptyF32,
      bldgColors: emptyF32,
      bldgNightLit: emptyF32,
      bldgIndices: emptyU32,
      bridgePositions: emptyF32,
      bridgeNormals: emptyF32,
      bridgeColors: emptyF32,
      bridgeIndices: emptyU32,
      streetlightPositions: emptyF32,
      coniferMatrices: emptyF32,
      coniferColors: emptyF32,
      broadleafMatrices: emptyF32,
      broadleafColors: emptyF32,
    };
  }

  const subScale = 1 << shift;
  const subOffX = x - (vx << shift);
  const subOffY = y - (vy << shift);
  const toLocalUV = (px: number, py: number, extent: number): [number, number] => [
    (px / extent) * subScale - subOffX,
    (py / extent) * subScale - subOffY,
  ];
  const dLat = bounds.northLat - bounds.southLat;
  const dLon = bounds.eastLon - bounds.westLon;
  const uvToLatLon = (u: number, v: number): [number, number] => [
    bounds.northLat - v * dLat,
    bounds.westLon + u * dLon,
  ];

  // Check if this tile intersects EBAW quickly
  const ebawBoundsCheck =
    bounds.northLat >= 51.175 &&
    bounds.southLat <= 51.205 &&
    bounds.eastLon >= 4.43 &&
    bounds.westLon <= 4.49;

  // 1. Rasterize inland water (`water` layer -> Channel R)
  const waterLayer = vt.layers.water;
  if (waterLayer) {
    const ext = waterLayer.extent || 4096;
    for (let fIdx = 0; fIdx < waterLayer.length; fIdx++) {
      const feat = waterLayer.feature(fIdx);
      if (feat.type !== 3) continue;
      const cls = String(feat.properties?.class ?? '');
      // Skip giant ocean polygons when terrain already drops to sea level
      if (cls === 'ocean' || cls === 'sea') continue;
      const rings = feat.loadGeometry();
      if (!rings.length) continue;
      const ringUV = rings[0].map((pt) => toLocalUV(pt.x, pt.y, ext));
      rasterizePolygonMask(vectorMaskPixels, ringUV, 0, 255, true);
    }
  }

  const waterwayLayer = vt.layers.waterway;
  if (waterwayLayer) {
    const ext = waterwayLayer.extent || 4096;
    for (let fIdx = 0; fIdx < waterwayLayer.length; fIdx++) {
      const feat = waterwayLayer.feature(fIdx);
      if (feat.type !== 2) continue;
      const cls = String(feat.properties?.class ?? '');
      const radPx = cls === 'river' || cls === 'canal' ? 2.4 : 1.1;
      const lines = feat.loadGeometry();
      for (const line of lines) {
        for (let k = 0; k + 1 < line.length; k++) {
          const [u0, v0] = toLocalUV(line[k].x, line[k].y, ext);
          const [u1, v1] = toLocalUV(line[k + 1].x, line[k + 1].y, ext);
          rasterizeThickLine(vectorMaskPixels, u0, v0, u1, v1, radPx, 0, 230, true);
        }
      }
    }
  }

  // 2. Rasterize OSM aeroway (`aeroway` layer -> Channel B)
  const aerowayLayer = vt.layers.aeroway;
  if (aerowayLayer) {
    const ext = aerowayLayer.extent || 4096;
    for (let fIdx = 0; fIdx < aerowayLayer.length; fIdx++) {
      const feat = aerowayLayer.feature(fIdx);
      const geom = feat.loadGeometry();
      if (feat.type === 3 && geom.length > 0) {
        const ringUV = geom[0].map((pt) => toLocalUV(pt.x, pt.y, ext));
        rasterizePolygonMask(vectorMaskPixels, ringUV, 2, 255, true);
      } else if (feat.type === 2) {
        const cls = String(feat.properties?.class ?? '');
        const rad = cls === 'runway' ? 5.5 : 2.6;
        for (const line of geom) {
          for (let k = 0; k + 1 < line.length; k++) {
            const [u0, v0] = toLocalUV(line[k].x, line[k].y, ext);
            const [u1, v1] = toLocalUV(line[k + 1].x, line[k + 1].y, ext);
            rasterizeThickLine(vectorMaskPixels, u0, v0, u1, v1, rad, 2, 255, true);
          }
        }
      }
    }
  }

  // 3. Roads, Bridges & Streetlights (`transportation` layer -> Channel G)
  const bridgePos: number[] = [];
  const bridgeNrm: number[] = [];
  const bridgeCol: number[] = [];
  const bridgeIdx: number[] = [];
  const lightsArr: number[] = [];

  const transLayer = vt.layers.transportation;
  if (transLayer) {
    const ext = transLayer.extent || 4096;
    for (let fIdx = 0; fIdx < transLayer.length; fIdx++) {
      const feat = transLayer.feature(fIdx);
      if (feat.type !== 2) continue;
      const cls = String(feat.properties?.class ?? '');
      const brunnel = String(feat.properties?.brunnel ?? '');
      const isMajor =
        cls === 'motorway' ||
        cls === 'trunk' ||
        cls === 'primary' ||
        cls === 'secondary';
      const isPaved =
        isMajor ||
        cls === 'tertiary' ||
        cls === 'minor' ||
        cls === 'service' ||
        cls === 'raceway';
      if (!isPaved && cls !== 'rail') continue;

      const radPx =
        cls === 'motorway' || cls === 'trunk'
          ? 2.8
          : cls === 'primary' || cls === 'secondary'
            ? 2.1
            : 1.3;
      const lines = feat.loadGeometry();

      for (const line of lines) {
        for (let k = 0; k + 1 < line.length; k++) {
          const [u0, v0] = toLocalUV(line[k].x, line[k].y, ext);
          const [u1, v1] = toLocalUV(line[k + 1].x, line[k + 1].y, ext);
          if (
            (u0 < -0.1 && u1 < -0.1) ||
            (u0 > 1.1 && u1 > 1.1) ||
            (v0 < -0.1 && v1 < -0.1) ||
            (v0 > 1.1 && v1 > 1.1)
          ) {
            continue;
          }

          if (isPaved) {
            rasterizeThickLine(vectorMaskPixels, u0, v0, u1, v1, radPx, 1, 255, true);
          }

          // Streetlights along major roads inside tile
          if (
            isMajor &&
            lightsArr.length / 3 < MAX_STREETLIGHTS &&
            u0 >= 0.02 &&
            u0 <= 0.98 &&
            v0 >= 0.02 &&
            v0 <= 0.98
          ) {
            const segLenM = Math.hypot((u1 - u0) * tileW, (v1 - v0) * tileH);
            if (segLenM > 14) {
              const count = Math.min(4, Math.max(1, Math.floor(segLenM / 55)));
              for (let s = 0; s < count && lightsArr.length / 3 < MAX_STREETLIGHTS; s++) {
                const frac = (s + 0.5) / count;
                const lu = u0 + (u1 - u0) * frac;
                const lv = v0 + (v1 - v0) * frac;
                const [lat, lon] = uvToLatLon(lu, lv);
                if (ebawBoundsCheck && isPointInEbawExclusion(lat, lon)) continue;
                if (computeAirportReliefMask(lat, lon, 30) < 0.75) continue;
                const h = sampleHeightsBilinear(heights, gridSize, lu, lv);
                if (h <= 0.4) continue;
                lightsArr.push((lu - 0.5) * tileW, h + 6.2, (lv - 0.5) * tileH);
              }
            }
          }

          // Extruded 3D Bridge deck ribbons
          if (
            brunnel === 'bridge' &&
            bridgePos.length / 3 < MAX_BRIDGE_VERTS - 12 &&
            (isMajor || cls === 'tertiary' || cls === 'rail')
          ) {
            const x0 = (u0 - 0.5) * tileW;
            const z0 = (v0 - 0.5) * tileH;
            const x1 = (u1 - 0.5) * tileW;
            const z1 = (v1 - 0.5) * tileH;
            const len = Math.hypot(x1 - x0, z1 - z0);
            if (len < 3) continue;
            const halfW = cls === 'motorway' ? 6.8 : cls === 'rail' ? 3.2 : 4.8;
            const nx = -(z1 - z0) / len;
            const nz = (x1 - x0) / len;
            const y0 = Math.max(2.5, sampleHeightsBilinear(heights, gridSize, u0, v0) + 4.8);
            const y1 = Math.max(2.5, sampleHeightsBilinear(heights, gridSize, u1, v1) + 4.8);
            const yMid = Math.max(y0, y1) + Math.min(3.5, len * 0.04);

            const baseV = bridgePos.length / 3;
            const deckCol = cls === 'rail' ? [0.24, 0.23, 0.22] : [0.30, 0.31, 0.33];
            // 3-station arched bridge deck (start -> mid -> end)
            const pts: Array<[number, number, number]> = [
              [x0 - nx * halfW, y0, z0 - nz * halfW],
              [x0 + nx * halfW, y0, z0 + nz * halfW],
              [(x0 + x1) * 0.5 - nx * halfW, yMid, (z0 + z1) * 0.5 - nz * halfW],
              [(x0 + x1) * 0.5 + nx * halfW, yMid, (z0 + z1) * 0.5 + nz * halfW],
              [x1 - nx * halfW, y1, z1 - nz * halfW],
              [x1 + nx * halfW, y1, z1 + nz * halfW],
            ];
            for (const p of pts) {
              bridgePos.push(p[0], p[1], p[2]);
              bridgeNrm.push(0, 1, 0);
              bridgeCol.push(deckCol[0], deckCol[1], deckCol[2]);
            }
            bridgeIdx.push(baseV, baseV + 2, baseV + 1, baseV + 1, baseV + 2, baseV + 3);
            bridgeIdx.push(baseV + 2, baseV + 4, baseV + 3, baseV + 3, baseV + 4, baseV + 5);
          }
        }
      }
    }
  }

  // 4. Extruded 3D Buildings with Procedural Roofs (`building` layer)
  const bPos: number[] = [];
  const bNrm: number[] = [];
  const bUv: number[] = [];
  const bCol: number[] = [];
  const bNight: number[] = [];
  const bIdx: number[] = [];

  const bldgLayer = vt.layers.building;
  if (bldgLayer) {
    const ext = bldgLayer.extent || 4096;
    const isUpperLod = z >= 13;
    for (let fIdx = 0; fIdx < bldgLayer.length; fIdx++) {
      if (bPos.length / 3 >= MAX_BLDG_VERTS) break;
      const feat = bldgLayer.feature(fIdx);
      if (feat.type !== 3) continue;

      const rings = feat.loadGeometry();
      if (!rings.length || rings[0].length < 3) continue;
      const outer = rings[0];

      // Convert vertices to tile-local UV and check centroid inside tile + exclusions
      const ringUV: Array<[number, number]> = [];
      let sumU = 0;
      let sumV = 0;
      const stepSkip = outer.length > 24 ? Math.ceil(outer.length / 20) : 1;
      for (let i = 0; i < outer.length; i += stepSkip) {
        const [u, v] = toLocalUV(outer[i].x, outer[i].y, ext);
        ringUV.push([u, v]);
        sumU += u;
        sumV += v;
      }
      if (ringUV.length < 3) continue;
      // Remove duplicate closing point if present
      const first = ringUV[0];
      const last = ringUV[ringUV.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4) {
        ringUV.pop();
      }
      if (ringUV.length < 3) continue;

      const cU = sumU / (outer.length / stepSkip);
      const cV = sumV / (outer.length / stepSkip);
      if (cU < 0 || cU > 1 || cV < 0 || cV > 1) continue;

      const [cLat, cLon] = uvToLatLon(cU, cV);
      if (ebawBoundsCheck && isPointInEbawExclusion(cLat, cLon)) continue;
      if (computeAirportReliefMask(cLat, cLon, 45) < 0.85) continue;

      const baseY = sampleHeightsBilinear(heights, gridSize, cU, cV);
      if (baseY <= 0.15) continue;

      // Mark footprint in tree exclusion mask (Channel A)
      rasterizePolygonMask(vectorMaskPixels, ringUV, 3, 255, true);

      const props = feat.properties ?? {};
      const rawH = Number(props.render_height ?? props.height ?? 0);
      const levels = Number(props['building:levels'] ?? props.levels ?? 0);
      const hRand = hashInt(fIdx + x * 131, y * 197, 17);
      let heightM =
        Number.isFinite(rawH) && rawH > 2
          ? rawH
          : Number.isFinite(levels) && levels > 0
            ? levels * 3.2
            : 7.2 + hRand * 7.5;
      heightM = Math.max(3.5, Math.min(260, heightM));

      // Local XZ coordinates
      const ptsXZ: Array<[number, number]> = [];
      let minYFloor = baseY;
      let cxLocal = 0;
      let czLocal = 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

      for (let i = 0; i < ringUV.length; i++) {
        const u = ringUV[i][0];
        const v = ringUV[i][1];
        const lx = (u - 0.5) * tileW;
        const lz = (v - 0.5) * tileH;
        const ly = sampleHeightsBilinear(heights, gridSize, u, v);
        if (ly < minYFloor) minYFloor = ly;
        ptsXZ.push([lx, lz]);
        cxLocal += lx;
        czLocal += lz;
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
        if (lz < minZ) minZ = lz;
        if (lz > maxZ) maxZ = lz;
      }
      cxLocal /= ptsXZ.length;
      czLocal /= ptsXZ.length;
      const spanM = Math.min(maxX - minX, maxZ - minZ);

      // Sink foundation slightly below sloped ground so buildings never float on hillsides
      const floorY = minYFloor - 1.4;
      const eaveY = baseY + heightM;

      // Determine wall & roof palette
      const isGlassTower = heightM > 28;
      const toneRand = hashInt(fIdx * 17 + x, y, 53);
      const nightLit = hRand > 0.38 ? 0.55 + toneRand * 0.45 : 0.08;
      let wallR = 0.74, wallG = 0.70, wallB = 0.64;
      if (isGlassTower) {
        wallR = 0.24 + toneRand * 0.14;
        wallG = 0.34 + toneRand * 0.16;
        wallB = 0.44 + toneRand * 0.18;
      } else if (toneRand < 0.34) {
        // Warm European cream / sandstone
        wallR = 0.78; wallG = 0.73; wallB = 0.64;
      } else if (toneRand < 0.68) {
        // Warm terracotta / brick
        wallR = 0.62; wallG = 0.44; wallB = 0.36;
      } else {
        // Crisp light plaster / concrete
        wallR = 0.68; wallG = 0.69; wallB = 0.71;
      }

      const roofShapeRaw = String(props['roof:shape'] ?? props.roof_shape ?? '');
      const wantsPitched =
        roofShapeRaw === 'gabled' ||
        roofShapeRaw === 'hipped' ||
        roofShapeRaw === 'pyramidal' ||
        roofShapeRaw === 'dome' ||
        (!roofShapeRaw && heightM < 16 && spanM > 4.5 && spanM < 22 && toneRand > 0.35 && isUpperLod);

      const roofR = isGlassTower
        ? 0.28
        : wantsPitched && toneRand > 0.58
          ? 0.52
          : 0.28 + toneRand * 0.08;
      const roofG = isGlassTower
        ? 0.32
        : wantsPitched && toneRand > 0.58
          ? 0.24
          : 0.29 + toneRand * 0.08;
      const roofB = isGlassTower
        ? 0.36
        : wantsPitched && toneRand > 0.58
          ? 0.18
          : 0.31 + toneRand * 0.08;

      // Ensure CCW winding for outward wall normals
      if (signedArea2D(ptsXZ) < 0) ptsXZ.reverse();

      // Extrude side facade quads
      let perim = 0;
      const wallHeight = eaveY - floorY;
      const vRepeat = Math.max(1, wallHeight / 3.2);
      for (let i = 0; i < ptsXZ.length; i++) {
        const a = ptsXZ[i];
        const b = ptsXZ[(i + 1) % ptsXZ.length];
        const ex = b[0] - a[0];
        const ez = b[1] - a[1];
        const segLen = Math.hypot(ex, ez);
        if (segLen < 0.2) continue;

        // Outward normal for CCW ring in XZ (+Z South): (ez, 0, -ex) normalized? Let's verify:
        // If A=(0,0), B=(1,0) (+X East), CCW in standard math has third point C=(0,1) (+Z South).
        // Edge AB goes +X, interior is +Z, outward normal is -Z -> (ez, 0, -ex) = (0, 0, -1). Correct!
        const nx = ez / segLen;
        const nz = -ex / segLen;
        const u0 = perim / 3.4;
        perim += segLen;
        const u1 = perim / 3.4;

        const baseV = bPos.length / 3;
        bPos.push(
          a[0], floorY, a[1],
          b[0], floorY, b[1],
          b[0], eaveY, b[1],
          a[0], eaveY, a[1]
        );
        for (let k = 0; k < 4; k++) {
          bNrm.push(nx, 0, nz);
          bCol.push(wallR, wallG, wallB);
          bNight.push(nightLit);
        }
        bUv.push(u0, 0, u1, 0, u1, vRepeat, u0, vRepeat);
        bIdx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
      }

      // Roof geometry: pitched/pyramidal apex or triangulated flat roof
      if (wantsPitched && ptsXZ.length <= 12) {
        const roofH = Math.min(4.8, Math.max(1.6, spanM * 0.26));
        const apexIdx = bPos.length / 3;
        bPos.push(cxLocal, eaveY + roofH, czLocal);
        bNrm.push(0, 1, 0);
        bCol.push(roofR * 1.1, roofG * 1.1, roofB * 1.1);
        bUv.push(0.5, 0.5);
        bNight.push(0);

        for (let i = 0; i < ptsXZ.length; i++) {
          const a = ptsXZ[i];
          const b = ptsXZ[(i + 1) % ptsXZ.length];
          const ax = a[0] - cxLocal, az = a[1] - czLocal;
          const bx = b[0] - cxLocal, bz = b[1] - czLocal;
          // Face normal via cross((b - a), (apex - a))
          const ux = b[0] - a[0], uy = 0, uz = b[1] - a[1];
          const vx2 = -ax, vy2 = roofH, vz2 = -az;
          let fnx = uy * vz2 - uz * vy2;
          let fny = uz * vx2 - ux * vz2;
          let fnz = ux * vy2 - uy * vx2;
          if (fny < 0) {
            fnx = -fnx; fny = -fny; fnz = -fnz;
          }
          const nLen = Math.hypot(fnx, fny, fnz) || 1;
          const triBase = bPos.length / 3;
          bPos.push(a[0], eaveY, a[1], b[0], eaveY, b[1]);
          bNrm.push(fnx / nLen, fny / nLen, fnz / nLen, fnx / nLen, fny / nLen, fnz / nLen);
          bCol.push(roofR, roofG, roofB, roofR, roofG, roofB);
          bUv.push(0, 0, 1, 0);
          bNight.push(0, 0);
          bIdx.push(triBase, triBase + 1, apexIdx);
          void bx;
          void bz;
        }
      } else {
        const roofTris = triangulateRingXZ(ptsXZ);
        if (roofTris.length >= 3) {
          const baseV = bPos.length / 3;
          for (let i = 0; i < ptsXZ.length; i++) {
            bPos.push(ptsXZ[i][0], eaveY, ptsXZ[i][1]);
            bNrm.push(0, 1, 0);
            bCol.push(roofR, roofG, roofB);
            bUv.push(0.2, 0.2);
            bNight.push(0);
          }
          for (let i = 0; i + 2 < roofTris.length; i += 3) {
            // Winding for +Y up in XZ (+X East, +Z South): reverse ear order if needed -> (i0, i2, i1)
            bIdx.push(baseV + roofTris[i], baseV + roofTris[i + 2], baseV + roofTris[i + 1]);
          }
        }
      }
    }
  }

  // 5. Landcover Forest Polygons + Biome-Aware Trees (`landcover`, `landuse`, `park`)
  // Use a separate raster channel (temporary byte array) for forest polygons so we don't pollute vectorMaskPixels
  const forestMask = new Uint8Array(MASK_SIZE * MASK_SIZE);
  const paintForestRing = (ringUV: Array<[number, number]>, densityVal: number) => {
    if (ringUV.length < 3) return;
    let minY = MASK_SIZE, maxY = -1;
    const ptsPx: Array<[number, number]> = [];
    for (let i = 0; i < ringUV.length; i++) {
      const px = ringUV[i][0] * (MASK_SIZE - 1);
      const py = (1 - ringUV[i][1]) * (MASK_SIZE - 1);
      ptsPx.push([px, py]);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(MASK_SIZE - 1, Math.ceil(maxY));
    const nodes: number[] = [];
    for (let py = yStart; py <= yEnd; py++) {
      nodes.length = 0;
      for (let i = 0, j = ptsPx.length - 1; i < ptsPx.length; j = i++) {
        const yi = ptsPx[i][1], yj = ptsPx[j][1];
        if ((yi < py && yj >= py) || (yj < py && yi >= py)) {
          nodes.push(ptsPx[i][0] + ((py - yi) / (yj - yi)) * (ptsPx[j][0] - ptsPx[i][0]));
        }
      }
      nodes.sort((a, b) => a - b);
      for (let k = 0; k + 1 < nodes.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(nodes[k]));
        const xEnd = Math.min(MASK_SIZE - 1, Math.floor(nodes[k + 1]));
        for (let px = xStart; px <= xEnd; px++) {
          const idx = py * MASK_SIZE + px;
          if (densityVal > forestMask[idx]) forestMask[idx] = densityVal;
        }
      }
    }
  };

  for (const layerName of ['landcover', 'landuse', 'park']) {
    const lyr = vt.layers[layerName];
    if (!lyr) continue;
    const ext = lyr.extent || 4096;
    for (let fIdx = 0; fIdx < lyr.length; fIdx++) {
      const feat = lyr.feature(fIdx);
      if (feat.type !== 3) continue;
      const cls = String(feat.properties?.class ?? feat.properties?.subclass ?? '');
      let dens = 0;
      if (cls === 'wood' || cls === 'forest') dens = 220;
      else if (cls === 'park' || cls === 'orchard' || cls === 'scrub') dens = 120;
      if (dens === 0) continue;
      const geom = feat.loadGeometry();
      if (!geom.length) continue;
      const ringUV = geom[0].map((pt) => toLocalUV(pt.x, pt.y, ext));
      paintForestRing(ringUV, dens);
    }
  }

  const maxPerTileTrees = Math.min(options.maxTrees, MAX_TREES_CONIFER + MAX_TREES_BROADLEAF);
  const coniferMats = new Float32Array(MAX_TREES_CONIFER * 16);
  const coniferCols = new Float32Array(MAX_TREES_CONIFER * 3);
  const broadMats = new Float32Array(MAX_TREES_BROADLEAF * 16);
  const broadCols = new Float32Array(MAX_TREES_BROADLEAF * 3);
  let coniferCount = 0;
  let broadCount = 0;

  if (maxPerTileTrees > 0) {
    const cells = 22;
    const absLat = Math.abs(bounds.centerLat);
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        if (coniferCount + broadCount >= maxPerTileTrees) break;
        const r0 = hashInt(x * cells + i, y * cells + j, 101);
        const r1 = hashInt(x * cells + i, y * cells + j, 203);
        const u = (i + 0.15 + r0 * 0.7) / cells;
        const v = (j + 0.15 + r1 * 0.7) / cells;
        const mx = Math.max(0, Math.min(MASK_SIZE - 1, Math.floor(u * MASK_SIZE)));
        const my = Math.max(0, Math.min(MASK_SIZE - 1, Math.floor((1 - v) * MASK_SIZE)));
        const mIdx = my * MASK_SIZE + mx;

        // Skip water, roads, aeroway, and building footprints
        if (vectorMaskPixels[mIdx * 4 + 3] > 20) continue;

        const fDens = forestMask[mIdx];
        const spawnThresh = fDens >= 200 ? 0.34 : fDens >= 100 ? 0.72 : 0.94;
        const rSpawn = hashInt(x * cells + i, y * cells + j, 307);
        if (rSpawn < spawnThresh) continue;

        const [lat, lon] = uvToLatLon(u, v);
        if (ebawBoundsCheck && isPointInEbawExclusion(lat, lon)) continue;
        if (computeAirportReliefMask(lat, lon, 75) < 0.9) continue;

        const h = sampleHeightsBilinear(heights, gridSize, u, v);
        if (h <= 1.2 || h > 2050) continue;
        const slope = sampleHeightsSlope(heights, gridSize, tileW, tileH, u, v);
        if (slope > 0.42) continue;

        const lx = (u - 0.5) * tileW;
        const lz = (v - 0.5) * tileH;
        const rSize = hashInt(x * cells + i, y * cells + j, 409);
        const rType = hashInt(x * cells + i, y * cells + j, 509);
        const yaw = rSize * Math.PI * 2;
        const scaleH = 0.85 + rSize * 0.95;
        const scaleW = 0.8 + rType * 0.55;

        const coniferBias = absLat > 52 || h > 850 ? 0.82 : absLat < 24 && h < 550 ? 0.08 : 0.38;
        const isConifer = rType < coniferBias;

        if (isConifer && coniferCount < MAX_TREES_CONIFER) {
          writeMatrix4TRS_Y(coniferMats, coniferCount, lx, h - 0.2, lz, yaw, scaleW, scaleH, scaleW);
          const gTint = 0.24 + rSize * 0.14;
          coniferCols[coniferCount * 3] = 0.11 + rType * 0.06;
          coniferCols[coniferCount * 3 + 1] = gTint;
          coniferCols[coniferCount * 3 + 2] = 0.11 + rSize * 0.05;
          coniferCount++;
        } else if (!isConifer && broadCount < MAX_TREES_BROADLEAF) {
          writeMatrix4TRS_Y(broadMats, broadCount, lx, h - 0.2, lz, yaw, scaleW, scaleH, scaleW);
          const warm = absLat < 24 ? 0.08 : 0.0;
          broadCols[broadCount * 3] = 0.16 + warm + rSize * 0.10;
          broadCols[broadCount * 3 + 1] = 0.32 + rType * 0.16;
          broadCols[broadCount * 3 + 2] = 0.12 + rSize * 0.06;
          broadCount++;
        }
      }
    }
  }

  return {
    vectorMaskPixels,
    bldgPositions: new Float32Array(bPos),
    bldgNormals: new Float32Array(bNrm),
    bldgUvs: new Float32Array(bUv),
    bldgColors: new Float32Array(bCol),
    bldgNightLit: new Float32Array(bNight),
    bldgIndices: new Uint32Array(bIdx),
    bridgePositions: new Float32Array(bridgePos),
    bridgeNormals: new Float32Array(bridgeNrm),
    bridgeColors: new Float32Array(bridgeCol),
    bridgeIndices: new Uint32Array(bridgeIdx),
    streetlightPositions: new Float32Array(lightsArr),
    coniferMatrices: coniferMats.subarray(0, coniferCount * 16).slice(),
    coniferColors: coniferCols.subarray(0, coniferCount * 3).slice(),
    broadleafMatrices: broadMats.subarray(0, broadCount * 16).slice(),
    broadleafColors: broadCols.subarray(0, broadCount * 3).slice(),
  };
}
