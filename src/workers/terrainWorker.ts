/**
 * Background Web Worker for Real-World Open-Data Terrain, Satellite & Vector Streaming:
 *  - Real 3D Elevation via Mapterhorn WebP DEM (512x512 Terrarium) with sparse z>12 fallback
 *    to AWS Terrarium PNG / Mapterhorn z12 parent (never drops to procedural on sparse 404s)
 *  - Real Sub-Meter Satellite/Aerial Imagery: Esri World Imagery + IGN 20cm France + USGS NAIP USA + Sentinel-2
 *  - OpenFreeMap Vector Tiles (buildings, roofs, bridges, streetlights, biome trees, road/water masks)
 *  - Per-host resilience backoff & IndexedDB caching
 */

import {
  decodeTerrariumHeight,
  geodeticToLocalScene,
  selectImageryRegion,
  tileToBounds,
} from '../core/geodesy';
import {
  findNearestAirport,
  flattenAirportRunwayElevation,
  computeAirportReliefMask,
  applyMicroTopographyDisplacement,
  sampleProceduralElevation,
  smoothCoastalElevation,
  synthesizeTileOrthoRGBA,
} from '../world/proceduralFallback';
import { tileCache } from '../world/tileCache';
import { buildSkirtedTerrainBuffers } from '../world/terrainMeshBuilder';
import { LatLonPoly, setEbawExclusionPolygonsRaw } from '../world/ebawMasks';
import { buildVectorTileAssets } from './vectorTileBuilder';

export interface TileRequest {
  type?: 'tile';
  id: string;
  epoch: number;
  z: number;
  x: number;
  y: number;
  gridSize: number;
  fetchVector: boolean;
  maxTrees?: number;
  priority?: number;
}

export interface EbawMaskUpdateMsg {
  type: 'ebawMasks';
  polys: LatLonPoly[];
}

export interface TileResponse {
  id: string;
  epoch: number;
  z: number;
  x: number;
  y: number;
  gridSize: number;
  heights: Float32Array;
  tileW: number;
  tileH: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  reliefWeights: Float32Array;
  indices: Uint16Array | Uint32Array;
  minHeight: number;
  maxHeight: number;
  imageryBitmap: ImageBitmap | null;
  imageryPixels: Uint8ClampedArray | null;
  imagerySize: number;
  imageryProvider: string;
  elevationSource: string;
  priority?: number;
  vectorMaskPixels: Uint8Array;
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
  streetlightPositions: Float32Array;
  coniferMatrices: Float32Array;
  coniferColors: Float32Array;
  broadleafMatrices: Float32Array;
  broadleafColors: Float32Array;
}

// Per-host circuit breaker: failures on one host never block other providers
const hostFailCount = new Map<string, number>();
const hostBackoffUntil = new Map<string, number>();

function isHostAvailable(host: string): boolean {
  const until = hostBackoffUntil.get(host) ?? 0;
  return Date.now() > until;
}

function markHostSuccess(host: string): void {
  hostFailCount.set(host, 0);
}

function markHostFailure(host: string): void {
  const count = (hostFailCount.get(host) ?? 0) + 1;
  hostFailCount.set(host, count);
  if (count >= 4) {
    hostBackoffUntil.set(host, Date.now() + 12000);
    hostFailCount.set(host, 0);
  }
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

async function decodeImageBufferToRGBA(
  buf: ArrayBuffer
): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return null;
  }
  try {
    const blob = new Blob([buf]);
    const bmp = await createImageBitmap(blob);
    const width = bmp.width || 256;
    const height = bmp.height || 256;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bmp.close();
      return null;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bmp, 0, 0, width, height);
    bmp.close();
    return { data: ctx.getImageData(0, 0, width, height).data, width, height };
  } catch {
    return null;
  }
}

async function cropSatelliteSubtileIfNeeded(
  bmp: ImageBitmap,
  cropX = 0,
  cropY = 0,
  cropScale = 1
): Promise<ImageBitmap> {
  if (cropScale <= 1 || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    return bmp;
  }
  try {
    const outSize = Math.max(256, Math.min(512, bmp.width));
    const canvas = new OffscreenCanvas(outSize, outSize);
    const ctx = canvas.getContext('2d');
    if (!ctx) return bmp;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const sw = bmp.width / cropScale;
    const sh = bmp.height / cropScale;
    ctx.drawImage(bmp, cropX * sw, cropY * sh, sw, sh, 0, 0, outSize, outSize);
    const cropped = await createImageBitmap(canvas);
    bmp.close();
    return cropped;
  } catch {
    return bmp;
  }
}

let mapterhornTemplate: string | null = null;
let mapterhornMetaChecked = false;
async function getMapterhornTemplate(): Promise<string> {
  if (mapterhornTemplate) return mapterhornTemplate;
  if (!mapterhornMetaChecked) {
    mapterhornMetaChecked = true;
    try {
      const resp = await fetchWithTimeout('https://tiles.mapterhorn.com/tilejson.json', 2500);
      if (resp.ok) {
        const json = (await resp.json()) as { tiles?: string[] };
        if (json?.tiles?.[0]?.includes('{z}')) {
          mapterhornTemplate = json.tiles[0];
          return mapterhornTemplate;
        }
      }
    } catch {
      // Fall back to canonical endpoint
    }
  }
  mapterhornTemplate = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
  return mapterhornTemplate;
}

async function fetchDemCandidate(
  url: string,
  cacheKey: string,
  host: string,
  label: string,
  treat404AsSparse = false
): Promise<{ buf: ArrayBuffer; source: string } | null> {
  const cached = await tileCache.get(cacheKey);
  if (cached && cached.byteLength > 32) {
    return { buf: cached, source: label };
  }
  if (!isHostAvailable(host)) return null;
  try {
    const resp = await fetchWithTimeout(url, 4500);
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      if (buf.byteLength > 32) {
        markHostSuccess(host);
        void tileCache.put(cacheKey, buf);
        return { buf, source: label };
      }
    } else if (treat404AsSparse && resp.status === 404) {
      // Sparse regional LiDAR 404 is expected above z12 on Mapterhorn — do not trip host breaker
      return null;
    } else {
      markHostFailure(host);
    }
  } catch {
    markHostFailure(host);
  }
  return null;
}

async function loadElevationTile(
  z: number,
  x: number,
  y: number,
  gridSize: number
): Promise<{ heights: Float32Array; source: string }> {
  const bounds = tileToBounds(z, x, y);
  let rawBuffer: ArrayBuffer | null = null;
  let source = 'procedural-wgs84';
  let demZ = Math.min(z, 14);

  const maptTpl = await getMapterhornTemplate();
  const maptHost = 'tiles.mapterhorn.com';
  const s3Host = 's3.amazonaws.com';

  // 1. Try Mapterhorn 512x512 Terrarium WebP at requested zoom (capped at 15)
  const tryMaptZ = Math.min(z, 15);
  const mShift = z - tryMaptZ;
  const mx = x >> mShift;
  const my = y >> mShift;
  const maptUrl = maptTpl
    .replace('{z}', String(tryMaptZ))
    .replace('{x}', String(mx))
    .replace('{y}', String(my));
  const maptHit = await fetchDemCandidate(
    maptUrl,
    `dem:mapt:${tryMaptZ}/${mx}/${my}`,
    maptHost,
    tryMaptZ >= 13 ? 'Mapterhorn LiDAR' : 'Mapterhorn DEM',
    tryMaptZ > 12
  );

  if (maptHit) {
    rawBuffer = maptHit.buf;
    source = maptHit.source;
    demZ = tryMaptZ;
  } else {
    // 2. Sparse z>12 fallback: try AWS Terrarium z<=14, then Mapterhorn z12 global 512x512 parent
    const awsZ = Math.min(z, 14);
    const aShift = z - awsZ;
    const ax = x >> aShift;
    const ay = y >> aShift;
    const awsHit = await fetchDemCandidate(
      `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${awsZ}/${ax}/${ay}.png`,
      `dem-aws:${awsZ}/${ax}/${ay}`,
      s3Host,
      'AWS Terrarium'
    );
    if (awsHit) {
      rawBuffer = awsHit.buf;
      source = awsHit.source;
      demZ = awsZ;
    } else if (z > 12) {
      const pShift = z - 12;
      const px = x >> pShift;
      const py = y >> pShift;
      const pUrl = maptTpl
        .replace('{z}', '12')
        .replace('{x}', String(px))
        .replace('{y}', String(py));
      const pHit = await fetchDemCandidate(
        pUrl,
        `dem:mapt:12/${px}/${py}`,
        maptHost,
        'Mapterhorn z12'
      );
      if (pHit) {
        rawBuffer = pHit.buf;
        source = pHit.source;
        demZ = 12;
      }
    }
  }

  const heights = new Float32Array(gridSize * gridSize);

  if (rawBuffer) {
    const decoded = await decodeImageBufferToRGBA(rawBuffer);
    if (decoded) {
      const { data: rgba, width, height } = decoded;
      const scaleShift = z - demZ;
      const dx = x >> scaleShift;
      const dy = y >> scaleShift;
      const div = 1 << scaleShift;
      const subU0 = (x - (dx << scaleShift)) / div;
      const subV0 = (y - (dy << scaleShift)) / div;
      const subSpan = 1 / div;

      const sampleDemPixel = (px: number, py: number): number => {
        const cx = Math.max(0, Math.min(width - 1, px));
        const cy = Math.max(0, Math.min(height - 1, py));
        const idx = (cy * width + cx) * 4;
        const h = decodeTerrariumHeight(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
        return Number.isFinite(h) ? h : 0;
      };

      for (let j = 0; j < gridSize; j++) {
        const v = subV0 + (j / (gridSize - 1)) * subSpan;
        const fyFull = Math.max(0, Math.min(height - 1.0001, v * (height - 1)));
        const py0 = Math.floor(fyFull);
        const py1 = Math.min(height - 1, py0 + 1);
        const ty = fyFull - py0;
        for (let i = 0; i < gridSize; i++) {
          const u = subU0 + (i / (gridSize - 1)) * subSpan;
          const fxFull = Math.max(0, Math.min(width - 1.0001, u * (width - 1)));
          const px0 = Math.floor(fxFull);
          const px1 = Math.min(width - 1, px0 + 1);
          const tx = fxFull - px0;

          const h00 = sampleDemPixel(px0, py0);
          const h10 = sampleDemPixel(px1, py0);
          const h01 = sampleDemPixel(px0, py1);
          const h11 = sampleDemPixel(px1, py1);
          heights[j * gridSize + i] =
            h00 * (1 - tx) * (1 - ty) +
            h10 * tx * (1 - ty) +
            h01 * (1 - tx) * ty +
            h11 * tx * ty;
        }
      }

      // Suppress isolated Terrarium contour-boundary ringing spikes
      for (let j = 1; j < gridSize - 1; j++) {
        for (let i = 1; i < gridSize - 1; i++) {
          const c = heights[j * gridSize + i];
          const avg =
            (heights[(j - 1) * gridSize + i] +
              heights[(j + 1) * gridSize + i] +
              heights[j * gridSize + (i - 1)] +
              heights[j * gridSize + (i + 1)]) *
            0.25;
          if (Math.abs(c - avg) > 95) {
            heights[j * gridSize + i] = avg;
          }
        }
      }

      // Flatten active runway footprints cleanly; keep real DEM accurate at z >= 13
      const coarsePadM = z <= 10 ? 600 : z === 11 ? 260 : z === 12 ? 120 : z === 13 ? 45 : 0;
      const hasAirport = Boolean(findNearestAirport(bounds.centerLat, bounds.centerLon, 14000));
      const dLat = bounds.northLat - bounds.southLat;
      const dLon = bounds.eastLon - bounds.westLon;
      for (let j = 0; j < gridSize; j++) {
        const lat = bounds.northLat - (j / (gridSize - 1)) * dLat;
        for (let i = 0; i < gridSize; i++) {
          const lon = bounds.westLon + (i / (gridSize - 1)) * dLon;
          const idx = j * gridSize + i;
          let h = heights[idx];
          if (hasAirport) {
            h = flattenAirportRunwayElevation(lat, lon, h, coarsePadM);
          }
          if (z <= 12) {
            const mask = hasAirport ? computeAirportReliefMask(lat, lon, coarsePadM) : 1.0;
            const hillWeight = Math.min(0.22, Math.max(0.0, (h - 140) / 1100));
            h = applyMicroTopographyDisplacement(lat, lon, h, mask, hillWeight);
          }
          heights[idx] = h;
        }
      }
      return { heights, source };
    }
  }

  // Deterministic planetary elevation fallback only when offline
  const coarsePadM = z <= 10 ? 650 : z === 11 ? 280 : z === 12 ? 130 : z === 13 ? 50 : 0;
  const dLat = bounds.northLat - bounds.southLat;
  const dLon = bounds.eastLon - bounds.westLon;
  for (let j = 0; j < gridSize; j++) {
    const v = j / (gridSize - 1);
    const lat = bounds.northLat - v * dLat;
    for (let i = 0; i < gridSize; i++) {
      const u = i / (gridSize - 1);
      const lon = bounds.westLon + u * dLon;
      const baseH = sampleProceduralElevation(lat, lon, coarsePadM);
      const mask = computeAirportReliefMask(lat, lon, coarsePadM);
      heights[j * gridSize + i] = applyMicroTopographyDisplacement(lat, lon, baseH, mask, 0.5);
    }
  }

  return { heights, source: 'procedural-wgs84' };
}

interface ImageryCandidate {
  host: string;
  provider: string;
  url: string;
  cacheKey: string;
  tileZ: number;
  shift: number;
}

async function fetchNetworkImagery(
  z: number,
  x: number,
  y: number
): Promise<{ bitmap: ImageBitmap; provider: string } | null> {
  const bounds = tileToBounds(z, x, y);
  const region = selectImageryRegion(bounds.centerLat, bounds.centerLon, z);

  const candidates: ImageryCandidate[] = [];

  if (region === 'ign_france' && z >= 13) {
    const ignZ = Math.min(z, 16);
    const ignShift = z - ignZ;
    const ix = x >> ignShift;
    const iy = y >> ignShift;
    candidates.push({
      host: 'data.geopf.fr',
      provider: 'IGN-20cm',
      url: `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX=${ignZ}&TILEROW=${iy}&TILECOL=${ix}`,
      cacheKey: `img:ign:${ignZ}/${ix}/${iy}`,
      tileZ: ignZ,
      shift: ignShift,
    });
  } else if (region === 'usgs_usa' && z >= 13) {
    const usgsZ = Math.min(z, 16);
    const usgsShift = z - usgsZ;
    const ux = x >> usgsShift;
    const uy = y >> usgsShift;
    candidates.push({
      host: 'basemap.nationalmap.gov',
      provider: 'USGS-NAIP',
      url: `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${usgsZ}/${uy}/${ux}`,
      cacheKey: `img:usgs:${usgsZ}/${ux}/${uy}`,
      tileZ: usgsZ,
      shift: usgsShift,
    });
  }

  const esriZ = Math.min(z, 16);
  const esriShift = z - esriZ;
  const ex = x >> esriShift;
  const ey = y >> esriShift;
  candidates.push({
    host: 'server.arcgisonline.com',
    provider: 'Esri World Imagery',
    url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${esriZ}/${ey}/${ex}`,
    cacheKey: `img:esri:${esriZ}/${ex}/${ey}`,
    tileZ: esriZ,
    shift: esriShift,
  });

  const s2Z = Math.min(z, 14);
  const s2Shift = z - s2Z;
  const sx = x >> s2Shift;
  const sy = y >> s2Shift;
  candidates.push({
    host: 'tiles.maps.eox.at',
    provider: 'Sentinel-2',
    url: `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/${s2Z}/${sy}/${sx}.jpg`,
    cacheKey: `img:s2:${s2Z}/${sx}/${sy}`,
    tileZ: s2Z,
    shift: s2Shift,
  });

  let buf: ArrayBuffer | null = null;
  let chosen: ImageryCandidate | null = null;

  for (const cand of candidates) {
    const cached = await tileCache.get(cand.cacheKey);
    if (cached && cached.byteLength > 256) {
      buf = cached;
      chosen = cand;
      break;
    }
  }

  if (!buf) {
    for (const cand of candidates) {
      if (!isHostAvailable(cand.host)) continue;
      try {
        const resp = await fetchWithTimeout(cand.url, 4500);
        if (resp.ok) {
          const arr = await resp.arrayBuffer();
          if (arr.byteLength > 256) {
            buf = arr;
            chosen = cand;
            markHostSuccess(cand.host);
            void tileCache.put(cand.cacheKey, arr);
            break;
          }
        }
        markHostFailure(cand.host);
      } catch {
        markHostFailure(cand.host);
      }
    }
  }

  if (buf && chosen && typeof createImageBitmap !== 'undefined') {
    try {
      const rawBitmap = await createImageBitmap(new Blob([buf]));
      const shift = chosen.shift;
      const scale = 1 << shift;
      const cropX = shift > 0 ? x - ((x >> shift) << shift) : 0;
      const cropY = shift > 0 ? y - ((y >> shift) << shift) : 0;
      const bitmap = await cropSatelliteSubtileIfNeeded(rawBitmap, cropX, cropY, scale);
      return { bitmap, provider: chosen.provider };
    } catch {
      // Fall through to procedural only if decode fails
    }
  }
  return null;
}

async function synthesizeImageryFallback(
  z: number,
  x: number,
  y: number,
  heights: Float32Array,
  gridSize: number
): Promise<{
  bitmap: ImageBitmap | null;
  pixels: Uint8ClampedArray | null;
  size: number;
  provider: string;
}> {
  const bounds = tileToBounds(z, x, y);
  const size = 256;
  const nearest = findNearestAirport(bounds.centerLat, bounds.centerLon, 50000);
  const biomeHint = nearest ? nearest.airport.biomeHint : 'mixed';
  const pixels = synthesizeTileOrthoRGBA(bounds, heights, gridSize, size, biomeHint);

  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
    try {
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.putImageData(new ImageData(pixels as ImageDataArray, size, size), 0, 0);
        const bmp = await createImageBitmap(canvas);
        return { bitmap: bmp, pixels: null, size, provider: 'Synthèse locale' };
      }
    } catch {
      // Return raw pixels
    }
  }

  return { bitmap: null, pixels, size, provider: 'Synthèse locale' };
}

const MAX_CONCURRENT_JOBS = 8;
let activeJobs = 0;
let latestEpoch = 0;
const jobQueue: TileRequest[] = [];

async function processTileJob(req: TileRequest): Promise<void> {
  const { id, epoch, z, x, y, gridSize } = req;
  if (epoch < latestEpoch) return;

  const [{ heights, source: elevationSource }, netImg] = await Promise.all([
    loadElevationTile(z, x, y, gridSize),
    fetchNetworkImagery(z, x, y),
  ]);
  if (epoch < latestEpoch) {
    if (netImg) netImg.bitmap.close();
    return;
  }

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  const meshHeights = new Float32Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (h < minHeight) minHeight = h;
    if (h > maxHeight) maxHeight = h;
    meshHeights[i] = smoothCoastalElevation(h);
  }

  const img = netImg
    ? { bitmap: netImg.bitmap, pixels: null, size: netImg.bitmap.width || 256, provider: netImg.provider }
    : await synthesizeImageryFallback(z, x, y, heights, gridSize);
  if (epoch < latestEpoch) {
    if (img.bitmap) img.bitmap.close();
    return;
  }

  const bounds = tileToBounds(z, x, y);
  const centerOrigin = { lat: bounds.centerLat, lon: bounds.centerLon, alt: 0 };
  const nw = geodeticToLocalScene({ lat: bounds.northLat, lon: bounds.westLon, alt: 0 }, centerOrigin);
  const se = geodeticToLocalScene({ lat: bounds.southLat, lon: bounds.eastLon, alt: 0 }, centerOrigin);
  const tileW = Math.max(10, se.x - nw.x);
  const tileH = Math.max(10, se.z - nw.z);

  const coarseMaskPadM = z <= 10 ? 600 : z === 11 ? 260 : z === 12 ? 120 : z === 13 ? 45 : 0;
  const hasAirport = Boolean(findNearestAirport(bounds.centerLat, bounds.centerLon, 12000));
  const reliefWeights = new Float32Array(heights.length);
  const dLatB = bounds.northLat - bounds.southLat;
  const dLonB = bounds.eastLon - bounds.westLon;
  for (let j = 0; j < gridSize; j++) {
    const lat = bounds.northLat - (j / (gridSize - 1)) * dLatB;
    for (let i = 0; i < gridSize; i++) {
      const idx = j * gridSize + i;
      const h = heights[idx];
      if (h <= 0.15) {
        reliefWeights[idx] = 0.0;
      } else {
        const coastFade = Math.min(1.0, (h - 0.15) / 3.5);
        let apMask = 1.0;
        if (hasAirport) {
          const lon = bounds.westLon + (i / (gridSize - 1)) * dLonB;
          apMask = computeAirportReliefMask(lat, lon, coarseMaskPadM);
        }
        reliefWeights[idx] = coastFade * apMask;
      }
    }
  }

  const [meshBufs, vec] = await Promise.all([
    Promise.resolve(
      buildSkirtedTerrainBuffers(
        tileW * 1.003,
        tileH * 1.003,
        gridSize,
        meshHeights,
        z >= 13 ? 160.0 : 320.0,
        reliefWeights
      )
    ),
    buildVectorTileAssets(z, x, y, bounds, heights, gridSize, tileW, tileH, {
      fetchVector: req.fetchVector,
      maxTrees: req.maxTrees ?? 240,
    }),
  ]);

  if (epoch < latestEpoch) {
    if (img.bitmap) img.bitmap.close();
    return;
  }

  const response: TileResponse = {
    id,
    epoch,
    z,
    x,
    y,
    gridSize,
    heights,
    tileW,
    tileH,
    positions: meshBufs.positions,
    normals: meshBufs.normals,
    uvs: meshBufs.uvs,
    reliefWeights: meshBufs.reliefWeights,
    indices: meshBufs.indices,
    minHeight,
    maxHeight,
    imageryBitmap: img.bitmap,
    imageryPixels: img.pixels,
    imagerySize: img.size,
    imageryProvider: img.provider,
    elevationSource,
    priority: req.priority,
    vectorMaskPixels: vec.vectorMaskPixels,
    bldgPositions: vec.bldgPositions,
    bldgNormals: vec.bldgNormals,
    bldgUvs: vec.bldgUvs,
    bldgColors: vec.bldgColors,
    bldgNightLit: vec.bldgNightLit,
    bldgIndices: vec.bldgIndices,
    bridgePositions: vec.bridgePositions,
    bridgeNormals: vec.bridgeNormals,
    bridgeColors: vec.bridgeColors,
    bridgeIndices: vec.bridgeIndices,
    streetlightPositions: vec.streetlightPositions,
    coniferMatrices: vec.coniferMatrices,
    coniferColors: vec.coniferColors,
    broadleafMatrices: vec.broadleafMatrices,
    broadleafColors: vec.broadleafColors,
  };

  const transferables: Transferable[] = [
    heights.buffer,
    meshBufs.positions.buffer,
    meshBufs.normals.buffer,
    meshBufs.uvs.buffer,
    meshBufs.reliefWeights.buffer,
    meshBufs.indices.buffer,
    vec.vectorMaskPixels.buffer,
    vec.bldgPositions.buffer,
    vec.bldgNormals.buffer,
    vec.bldgUvs.buffer,
    vec.bldgColors.buffer,
    vec.bldgNightLit.buffer,
    vec.bldgIndices.buffer,
    vec.bridgePositions.buffer,
    vec.bridgeNormals.buffer,
    vec.bridgeColors.buffer,
    vec.bridgeIndices.buffer,
    vec.streetlightPositions.buffer,
    vec.coniferMatrices.buffer,
    vec.coniferColors.buffer,
    vec.broadleafMatrices.buffer,
    vec.broadleafColors.buffer,
  ];
  if (img.bitmap) transferables.push(img.bitmap);
  if (img.pixels) transferables.push(img.pixels.buffer);

  (self as unknown as Worker).postMessage(response, transferables);
}

function drainQueue(): void {
  while (activeJobs < MAX_CONCURRENT_JOBS && jobQueue.length > 0) {
    const next = jobQueue.shift()!;
    if (next.epoch < latestEpoch) continue;
    activeJobs++;
    void processTileJob(next).finally(() => {
      activeJobs--;
      drainQueue();
    });
  }
}

self.onmessage = (event: MessageEvent<TileRequest | EbawMaskUpdateMsg>) => {
  const msg = event.data;
  if (msg && msg.type === 'ebawMasks') {
    setEbawExclusionPolygonsRaw(msg.polys);
    return;
  }
  const req = msg as TileRequest;
  if (req.epoch > latestEpoch) {
    latestEpoch = req.epoch;
    for (let i = jobQueue.length - 1; i >= 0; i--) {
      if (jobQueue[i].epoch < latestEpoch) jobQueue.splice(i, 1);
    }
  }
  if (!jobQueue.some((j) => j.id === req.id && j.epoch === req.epoch)) {
    jobQueue.push(req);
    jobQueue.sort((a, b) => (a.priority ?? a.z * 1000) - (b.priority ?? b.z * 1000));
  }
  drainQueue();
};
