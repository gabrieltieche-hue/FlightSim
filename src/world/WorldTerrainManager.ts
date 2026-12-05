/**
 * Concentric Multi-LOD Terrain & Real-World Satellite Streaming Manager
 * Uses Floating Origin ENU coordinates so vertex positions remain small (zero float32 jitter).
 * Features split/merge hysteresis + LRU tile caching for zero load/unload popping or flickering.
 */

import * as THREE from 'three/webgpu';
import {
  GeoCoord,
  TileBounds,
  geodeticToLocalScene,
  latLonToTile,
  localSceneToGeodetic,
  tileToBounds,
} from '../core/geodesy';
import {
  findNearestAirport,
  computeAirportReliefMask,
  applyMicroTopographyDisplacement,
  sampleProceduralElevation,
  sampleRunwayDeckHeight,
  smoothCoastalElevation,
  synthesizeTileOrthoRGBA,
} from './proceduralFallback';
import { buildSkirtedTerrainBuffers } from './terrainMeshBuilder';
import {
  getEbawExclusionPolygons,
  getEbawMasksVersion,
} from './ebawMasks';
import {
  AtmosphereUniforms,
  createBridgeMaterial,
  createFoliageMaterial,
  createStreetlightMaterial,
  createTerrainNodeMaterial,
  createVectorBuildingMaterial,
} from '../engine/shaders/tslMaterials';
import type { EbawMaskUpdateMsg, TileRequest, TileResponse } from '../workers/terrainWorker';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

interface LoadedTile {
  id: string;
  z: number;
  x: number;
  y: number;
  gridSize: number;
  heights: Float32Array;
  bounds: ReturnType<typeof tileToBounds>;
  mesh: THREE.Mesh;
  texture: THREE.Texture;
  vectorMaskTex: THREE.Texture | null;
  material: THREE.Material;
  childGeometries: THREE.BufferGeometry[];
  imageryProvider: string;
  elevationSource: string;
  lastUsedMs: number;
}

const MAX_CACHED_TILES = 96;

function buildConiferGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.34, 3.2, 6);
  trunk.translate(0, 1.6, 0);
  const tCol = new Float32Array(trunk.attributes.position.count * 3);
  for (let i = 0; i < trunk.attributes.position.count; i++) {
    tCol[i * 3] = 0.28;
    tCol[i * 3 + 1] = 0.19;
    tCol[i * 3 + 2] = 0.12;
  }
  trunk.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
  parts.push(trunk.toNonIndexed());
  trunk.dispose();

  const tiers = [
    { r: 2.3, h: 4.8, y: 4.2, shade: 0.85 },
    { r: 1.75, h: 4.2, y: 6.6, shade: 0.96 },
    { r: 1.15, h: 3.4, y: 8.8, shade: 1.08 },
  ];
  for (const t of tiers) {
    const cone = new THREE.ConeGeometry(t.r, t.h, 7);
    cone.translate(0, t.y, 0);
    const cols = new Float32Array(cone.attributes.position.count * 3);
    for (let i = 0; i < cone.attributes.position.count; i++) {
      cols[i * 3] = t.shade;
      cols[i * 3 + 1] = t.shade * 1.04;
      cols[i * 3 + 2] = t.shade * 0.95;
    }
    cone.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(cone.toNonIndexed());
    cone.dispose();
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

function buildBroadleafGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.24, 0.38, 3.4, 6);
  trunk.translate(0, 1.7, 0);
  const tCol = new Float32Array(trunk.attributes.position.count * 3);
  for (let i = 0; i < trunk.attributes.position.count; i++) {
    tCol[i * 3] = 0.32;
    tCol[i * 3 + 1] = 0.22;
    tCol[i * 3 + 2] = 0.14;
  }
  trunk.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
  parts.push(trunk.toNonIndexed());
  trunk.dispose();

  const lobes: Array<[number, number, number, number, number]> = [
    [0, 5.4, 0, 2.5, 1.02],
    [-1.1, 4.8, 0.6, 1.85, 0.92],
    [1.1, 4.9, -0.5, 1.8, 0.96],
  ];
  for (const [lx, ly, lz, rad, shade] of lobes) {
    const crown = new THREE.IcosahedronGeometry(rad, 1);
    crown.scale(1.05, 0.88, 1.05);
    crown.translate(lx, ly, lz);
    const cols = new Float32Array(crown.attributes.position.count * 3);
    for (let i = 0; i < crown.attributes.position.count; i++) {
      cols[i * 3] = shade;
      cols[i * 3 + 1] = shade * 1.05;
      cols[i * 3 + 2] = shade * 0.92;
    }
    crown.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(crown.toNonIndexed());
    crown.dispose();
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

export class WorldTerrainManager {
  public readonly group = new THREE.Group();
  private tiles = new Map<string, LoadedTile>();
  private pending = new Set<string>();
  private readyQueue: TileResponse[] = [];
  private workers: Worker[] = [];
  private workerCursor = 0;
  private initialSwapWaiters: Array<() => void> = [];
  private origin: GeoCoord;
  private atmo: AtmosphereUniforms;
  private isSoftwareGl: boolean;

  private maxBuildingDistM = 4500;
  private maxTreeInstances = 4000;
  private syncedMaskVersion = 0;

  private sharedBldgMat: THREE.MeshStandardNodeMaterial;
  private sharedBridgeMat: THREE.MeshStandardNodeMaterial;
  private sharedFoliageMat: THREE.MeshStandardNodeMaterial;
  private sharedLightMat: THREE.MeshStandardNodeMaterial;
  private sharedConiferGeo: THREE.BufferGeometry;
  private sharedBroadleafGeo: THREE.BufferGeometry;
  private sharedLightGeo: THREE.BufferGeometry;

  private bootstrapMesh: THREE.Mesh | null = null;
  private bootstrapTex: THREE.Texture | null = null;
  private lastSampledTile: LoadedTile | null = null;
  private teleportEpoch = 0;
  private lastLat = 0;
  private lastLon = 0;

  public activeProviderLabel = 'Esri World Imagery · Mapterhorn DEM';
  public loadedTileCount = 0;

  constructor(
    initialOrigin: GeoCoord,
    atmo: AtmosphereUniforms,
    isSoftwareGl: boolean
  ) {
    this.origin = { ...initialOrigin };
    this.atmo = atmo;
    this.isSoftwareGl = isSoftwareGl;
    this.lastLat = initialOrigin.lat;
    this.lastLon = initialOrigin.lon;

    this.sharedBldgMat = createVectorBuildingMaterial(atmo);
    this.sharedBridgeMat = createBridgeMaterial(atmo);
    this.sharedFoliageMat = createFoliageMaterial(atmo);
    this.sharedLightMat = createStreetlightMaterial(atmo);
    this.sharedConiferGeo = buildConiferGeometry();
    this.sharedBroadleafGeo = buildBroadleafGeometry();
    this.sharedLightGeo = new THREE.SphereGeometry(0.55, 6, 6);

    const handleWorkerMessage = (e: MessageEvent<TileResponse>) => {
      const res = e.data;
      if (res.epoch !== this.teleportEpoch || this.tiles.has(res.id)) {
        if (res.imageryBitmap) res.imageryBitmap.close();
        return;
      }
      this.pending.delete(res.id);
      this.readyQueue.push(res);
      this.readyQueue.sort(
        (a, b) => (a.priority ?? a.z * 500) - (b.priority ?? b.z * 500)
      );
    };

    const workerCount = 2;
    for (let i = 0; i < workerCount; i++) {
      const w = new Worker(new URL('../workers/terrainWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = handleWorkerMessage;
      this.workers.push(w);
    }
    this.syncEbawMasksToWorkers();
  }

  public setQualityLimits(maxBuildingDistM: number, maxTreeInstances: number): void {
    this.maxBuildingDistM = maxBuildingDistM;
    this.maxTreeInstances = maxTreeInstances;
  }

  private syncEbawMasksToWorkers(): void {
    const ver = getEbawMasksVersion();
    if (ver === this.syncedMaskVersion) return;
    this.syncedMaskVersion = ver;
    const msg: EbawMaskUpdateMsg = {
      type: 'ebawMasks',
      polys: getEbawExclusionPolygons(),
    };
    for (const w of this.workers) {
      w.postMessage(msg);
    }
  }

  public getOrigin(): GeoCoord {
    return this.origin;
  }

  public waitForInitialTiles(maxWaitMs = 2400): Promise<void> {
    if (!this.bootstrapMesh) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.flushReadyTiles(48);
        done();
      }, maxWaitMs);
      this.initialSwapWaiters.push(done);
    });
  }

  private createTileMaterial(
    tex: THREE.Texture,
    vectorMaskTex?: THREE.Texture
  ): THREE.MeshStandardNodeMaterial {
    return createTerrainNodeMaterial(tex, this.atmo, this.isSoftwareGl, vectorMaskTex);
  }

  public hasBootstrap(): boolean {
    return this.bootstrapMesh !== null;
  }

  public flushReadyTiles(maxPerFrame = 48): void {
    const startMs = performance.now();
    const limit = this.bootstrapMesh ? Math.max(maxPerFrame, 48) : maxPerFrame;
    let built = 0;
    while (built < limit && this.readyQueue.length > 0) {
      if (!this.bootstrapMesh && built >= 18 && performance.now() - startMs > 28) break;
      const res = this.readyQueue.shift()!;
      if (res.epoch !== this.teleportEpoch || this.tiles.has(res.id)) {
        if (res.imageryBitmap) res.imageryBitmap.close();
        continue;
      }
      this.mountTileResponse(res);
      built++;
    }
    if (built > 0) {
      this.refreshQuadtreeVisibility();
    }
  }

  public recenterOrigin(newOrigin: GeoCoord): void {
    this.origin = { ...newOrigin };
    this.atmo.uGroundOriginAlt.value = newOrigin.alt;
    for (const tile of this.tiles.values()) {
      this.positionTileMesh(tile);
    }
  }

  public resetForTeleport(newOrigin: GeoCoord): void {
    this.teleportEpoch++;
    this.origin = { ...newOrigin };
    this.atmo.uGroundOriginAlt.value = newOrigin.alt;
    this.lastSampledTile = null;

    for (const q of this.readyQueue) {
      if (q.imageryBitmap) q.imageryBitmap.close();
    }
    this.readyQueue = [];

    for (const tile of this.tiles.values()) {
      this.disposeTile(tile);
    }
    this.tiles.clear();
    this.pending.clear();
    this.loadedTileCount = 0;
    this.activeProviderLabel = 'Esri World Imagery · AWS Terrarium';
    this.buildBootstrapTerrain(newOrigin);
  }

  private disposeBootstrap(): void {
    if (this.bootstrapMesh) {
      this.group.remove(this.bootstrapMesh);
      this.bootstrapMesh.geometry.dispose();
      (this.bootstrapMesh.material as THREE.Material).dispose();
      this.bootstrapMesh = null;
    }
    if (this.bootstrapTex) {
      this.bootstrapTex.dispose();
      this.bootstrapTex = null;
    }
    if (this.initialSwapWaiters.length > 0) {
      const waiters = this.initialSwapWaiters.splice(0, this.initialSwapWaiters.length);
      for (const fn of waiters) fn();
    }
  }

  private buildBootstrapTerrain(origin: GeoCoord): void {
    this.disposeBootstrap();

    const spanM = 56000;
    const gridSize = 97;
    const heights = new Float32Array(gridSize * gridSize);
    const meshHeights = new Float32Array(gridSize * gridSize);
    const reliefWeights = new Float32Array(gridSize * gridSize);

    const nearest = findNearestAirport(origin.lat, origin.lon, 65000);
    const biomeHint = nearest ? nearest.airport.biomeHint : 'mixed';
    const halfSpan = spanM * 0.5;

    const nwGeo = localSceneToGeodetic({ x: -halfSpan, y: 0, z: -halfSpan }, origin);
    const seGeo = localSceneToGeodetic({ x: halfSpan, y: 0, z: halfSpan }, origin);
    const bootstrapBounds: TileBounds = {
      westLon: nwGeo.lon,
      eastLon: seGeo.lon,
      northLat: nwGeo.lat,
      southLat: seGeo.lat,
      centerLat: origin.lat,
      centerLon: origin.lon,
    };

    for (let j = 0; j < gridSize; j++) {
      const v = j / (gridSize - 1);
      const lz = (v - 0.5) * spanM;
      for (let i = 0; i < gridSize; i++) {
        const u = i / (gridSize - 1);
        const lx = (u - 0.5) * spanM;
        const g = localSceneToGeodetic({ x: lx, y: 0, z: lz }, origin);
        const baseH = sampleProceduralElevation(g.lat, g.lon, 700);
        const apMask = computeAirportReliefMask(g.lat, g.lon, 700);
        const hMSL = applyMicroTopographyDisplacement(g.lat, g.lon, baseH, apMask, 0.45);
        const h = hMSL - origin.alt;
        const idx = j * gridSize + i;
        heights[idx] = h;
        meshHeights[idx] = smoothCoastalElevation(hMSL) - origin.alt;
        reliefWeights[idx] =
          hMSL <= 0.15 ? 0 : Math.min(1, (hMSL - 0.15) / 3.5) * apMask;
      }
    }

    const meshBufs = buildSkirtedTerrainBuffers(
      spanM,
      spanM,
      gridSize,
      meshHeights,
      90.0,
      reliefWeights
    );
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(meshBufs.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(meshBufs.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(meshBufs.uvs, 2));
    geo.setAttribute('aRelief', new THREE.BufferAttribute(meshBufs.reliefWeights, 1));
    geo.setIndex(new THREE.BufferAttribute(meshBufs.indices, 1));

    const texSize = 256;
    const pixels = synthesizeTileOrthoRGBA(bootstrapBounds, heights, gridSize, texSize, biomeHint);
    const tex = new THREE.DataTexture(pixels, texSize, texSize, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.isSoftwareGl ? 1 : 8;
    tex.needsUpdate = true;
    this.bootstrapTex = tex;

    const mat = this.createTileMaterial(tex);
    this.bootstrapMesh = new THREE.Mesh(geo, mat);
    this.bootstrapMesh.receiveShadow = !this.isSoftwareGl;
    this.group.add(this.bootstrapMesh);
  }

  private distanceToTileM(lat: number, lon: number, z: number, x: number, y: number): number {
    const b = tileToBounds(z, x, y);
    const clat = Math.max(b.southLat, Math.min(b.northLat, lat));
    const clon = Math.max(b.westLon, Math.min(b.eastLon, lon));
    const dLatM = (lat - clat) * 111132;
    const dLonM = (lon - clon) * 111320 * Math.cos(lat * 0.0174533);
    return Math.hypot(dLatM, dLonM);
  }

  private splitDistanceM(z: number): number {
    if (this.isSoftwareGl && z >= 14) return -1;
    if (z === 10) return 12000;
    if (z === 11) return 6800;
    if (z === 12) return 3800;
    if (z === 13) return this.isSoftwareGl ? 1150 : 2200;
    if (z === 14) return 1050;
    if (z === 15) return this.isSoftwareGl ? -1 : 650;
    return -1;
  }

  private shouldSplitTile(z: number, distM: number): boolean {
    const limit = this.splitDistanceM(z);
    return limit > 0 && distM < limit;
  }

  private shouldKeepChildrenSplit(z: number, distM: number): boolean {
    const limit = this.splitDistanceM(z);
    return limit > 0 && distM < limit * 1.42;
  }

  private collectRequestsForQuad(
    z: number,
    x: number,
    y: number,
    desiredIds: Set<string>,
    toEnqueue: TileRequest[]
  ): void {
    const id = `${z}/${x}/${y}`;
    desiredIds.add(id);

    const existing = this.tiles.get(id);
    if (existing) {
      existing.lastUsedMs = performance.now();
    }

    const distM = this.distanceToTileM(this.lastLat, this.lastLon, z, x, y);
    if (!existing && !this.pending.has(id)) {
      this.pending.add(id);
      const gridSize =
        z >= 14 ? 97 : z === 13 ? 81 : z === 12 ? 73 : z === 11 ? 57 : 49;
      const priority = z * 1000 + Math.round(distM * 0.05);
      const wantVector =
        !this.isSoftwareGl &&
        z >= 13 &&
        this.maxBuildingDistM > 0 &&
        distM <= this.maxBuildingDistM;
      const maxTreesPerTile =
        this.maxTreeInstances <= 0
          ? 0
          : Math.max(40, Math.min(720, Math.round(this.maxTreeInstances / 14)));
      toEnqueue.push({
        type: 'tile',
        id,
        epoch: this.teleportEpoch,
        z,
        x,
        y,
        gridSize,
        fetchVector: wantVector,
        maxTrees: maxTreesPerTile,
        priority,
      });
    }

    if (this.shouldSplitTile(z, distM)) {
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          this.collectRequestsForQuad(z + 1, x * 2 + dx, y * 2 + dy, desiredIds, toEnqueue);
        }
      }
    }
  }

  private showQuadNode(z: number, x: number, y: number): void {
    const id = `${z}/${x}/${y}`;
    const distM = this.distanceToTileM(this.lastLat, this.lastLon, z, x, y);
    if (this.shouldKeepChildrenSplit(z, distM)) {
      const c00 = `${z + 1}/${x * 2}/${y * 2}`;
      const c10 = `${z + 1}/${x * 2 + 1}/${y * 2}`;
      const c01 = `${z + 1}/${x * 2}/${y * 2 + 1}`;
      const c11 = `${z + 1}/${x * 2 + 1}/${y * 2 + 1}`;
      const t00 = this.tiles.get(c00);
      const t10 = this.tiles.get(c10);
      const t01 = this.tiles.get(c01);
      const t11 = this.tiles.get(c11);
      if (t00 && t10 && t01 && t11) {
        const now = performance.now();
        t00.lastUsedMs = now;
        t10.lastUsedMs = now;
        t01.lastUsedMs = now;
        t11.lastUsedMs = now;
        this.showQuadNode(z + 1, x * 2, y * 2);
        this.showQuadNode(z + 1, x * 2 + 1, y * 2);
        this.showQuadNode(z + 1, x * 2, y * 2 + 1);
        this.showQuadNode(z + 1, x * 2 + 1, y * 2 + 1);
        return;
      }
    }
    const tile = this.tiles.get(id);
    if (tile) {
      tile.mesh.visible = true;
      tile.lastUsedMs = performance.now();
    }
  }

  private getVisibleZoomAt(lat: number, lon: number): number {
    let z = 10;
    const root = latLonToTile(lat, lon, z);
    let x = root.x;
    let y = root.y;
    let visibleZ = this.tiles.has(`${z}/${x}/${y}`) ? z : -1;

    while (z < 16) {
      const distM = this.distanceToTileM(this.lastLat, this.lastLon, z, x, y);
      if (!this.shouldKeepChildrenSplit(z, distM)) break;
      const c00 = this.tiles.has(`${z + 1}/${x * 2}/${y * 2}`);
      const c10 = this.tiles.has(`${z + 1}/${x * 2 + 1}/${y * 2}`);
      const c01 = this.tiles.has(`${z + 1}/${x * 2}/${y * 2 + 1}`);
      const c11 = this.tiles.has(`${z + 1}/${x * 2 + 1}/${y * 2 + 1}`);
      if (!(c00 && c10 && c01 && c11)) break;

      const child = latLonToTile(lat, lon, z + 1);
      z++;
      x = child.x;
      y = child.y;
      if (this.tiles.has(`${z}/${x}/${y}`)) {
        visibleZ = z;
      }
    }
    return visibleZ;
  }

  private refreshQuadtreeVisibility(): void {
    for (const tile of this.tiles.values()) {
      tile.mesh.visible = false;
    }
    if (this.bootstrapMesh) {
      return;
    }
    const rootZ = 10;
    const center = latLonToTile(this.lastLat, this.lastLon, rootZ);
    const maxTile = (1 << rootZ) - 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = ((center.x + dx) % (maxTile + 1) + (maxTile + 1)) % (maxTile + 1);
        const ty = Math.max(0, Math.min(maxTile, center.y + dy));
        this.showQuadNode(rootZ, tx, ty);
      }
    }
  }

  public updateAroundPosition(aircraftLat: number, aircraftLon: number): void {
    this.syncEbawMasksToWorkers();
    this.lastLat = aircraftLat;
    this.lastLon = aircraftLon;
    const desiredIds = new Set<string>();
    const toEnqueue: TileRequest[] = [];

    const rootZ = 10;
    const center = latLonToTile(aircraftLat, aircraftLon, rootZ);
    const maxTile = (1 << rootZ) - 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = ((center.x + dx) % (maxTile + 1) + (maxTile + 1)) % (maxTile + 1);
        const ty = Math.max(0, Math.min(maxTile, center.y + dy));
        this.collectRequestsForQuad(rootZ, tx, ty, desiredIds, toEnqueue);
      }
    }

    // Dispatch closest high-value tiles first so center airfield & horizon never lag behind edges
    toEnqueue.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    for (const req of toEnqueue) {
      const w = this.workers[this.workerCursor % this.workers.length];
      this.workerCursor++;
      w.postMessage(req);
    }

    // LRU hysteresis eviction: only evict surplus non-desired tiles once cache exceeds MAX_CACHED_TILES
    if (this.tiles.size > MAX_CACHED_TILES) {
      const candidates: LoadedTile[] = [];
      for (const [id, tile] of this.tiles.entries()) {
        if (!desiredIds.has(id) && !tile.mesh.visible) {
          candidates.push(tile);
        }
      }
      candidates.sort((a, b) => a.lastUsedMs - b.lastUsedMs);
      let excess = this.tiles.size - MAX_CACHED_TILES;
      for (const tile of candidates) {
        if (excess <= 0) break;
        if (this.lastSampledTile === tile) this.lastSampledTile = null;
        this.disposeTile(tile);
        this.tiles.delete(tile.id);
        excess--;
      }
    }

    this.loadedTileCount = this.tiles.size;
    this.refreshQuadtreeVisibility();
  }

  private mountTileResponse(res: TileResponse): void {
    const bounds = tileToBounds(res.z, res.x, res.y);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(res.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(res.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(res.uvs, 2));
    geo.setAttribute('aRelief', new THREE.BufferAttribute(res.reliefWeights, 1));
    geo.setIndex(new THREE.BufferAttribute(res.indices, 1));

    let tex: THREE.Texture;
    if (res.imageryBitmap) {
      tex = new THREE.Texture(res.imageryBitmap);
      tex.needsUpdate = true;
    } else if (res.imageryPixels) {
      tex = new THREE.DataTexture(
        res.imageryPixels,
        res.imagerySize,
        res.imagerySize,
        THREE.RGBAFormat
      );
      tex.needsUpdate = true;
    } else {
      const fallbackData = new Uint8Array([90, 110, 80, 255]);
      tex = new THREE.DataTexture(fallbackData, 1, 1, THREE.RGBAFormat);
      tex.needsUpdate = true;
    }
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.isSoftwareGl ? 1 : 8;

    let vectorMaskTex: THREE.Texture | null = null;
    if (res.vectorMaskPixels && res.vectorMaskPixels.length === 256 * 256 * 4) {
      vectorMaskTex = new THREE.DataTexture(res.vectorMaskPixels, 256, 256, THREE.RGBAFormat);
      vectorMaskTex.wrapS = THREE.ClampToEdgeWrapping;
      vectorMaskTex.wrapT = THREE.ClampToEdgeWrapping;
      vectorMaskTex.magFilter = THREE.LinearFilter;
      vectorMaskTex.minFilter = THREE.LinearFilter;
      vectorMaskTex.flipY = false;
      vectorMaskTex.needsUpdate = true;
    }

    const mat = this.createTileMaterial(tex, vectorMaskTex ?? undefined);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = !this.isSoftwareGl;
    mesh.visible = false;
    mesh.userData.bounds = bounds;

    const childGeometries: THREE.BufferGeometry[] = [];

    // Attach OpenFreeMap 3D buildings, bridges, streetlights & biome trees directly as children of tile.mesh
    // so Floating-Origin recentering shifts every object automatically with zero buffer rebuilds.
    if (res.bldgPositions.length > 0 && res.bldgIndices.length > 0) {
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.BufferAttribute(res.bldgPositions, 3));
      bGeo.setAttribute('normal', new THREE.BufferAttribute(res.bldgNormals, 3));
      bGeo.setAttribute('uv', new THREE.BufferAttribute(res.bldgUvs, 2));
      bGeo.setAttribute('color', new THREE.BufferAttribute(res.bldgColors, 3));
      bGeo.setAttribute('aNightLit', new THREE.BufferAttribute(res.bldgNightLit, 1));
      bGeo.setIndex(new THREE.BufferAttribute(res.bldgIndices, 1));
      bGeo.computeBoundingSphere();
      const bMesh = new THREE.Mesh(bGeo, this.sharedBldgMat);
      bMesh.castShadow = !this.isSoftwareGl && res.z >= 13;
      bMesh.receiveShadow = !this.isSoftwareGl;
      mesh.add(bMesh);
      childGeometries.push(bGeo);
    }

    if (res.bridgePositions.length > 0 && res.bridgeIndices.length > 0) {
      const brGeo = new THREE.BufferGeometry();
      brGeo.setAttribute('position', new THREE.BufferAttribute(res.bridgePositions, 3));
      brGeo.setAttribute('normal', new THREE.BufferAttribute(res.bridgeNormals, 3));
      brGeo.setAttribute('color', new THREE.BufferAttribute(res.bridgeColors, 3));
      brGeo.setIndex(new THREE.BufferAttribute(res.bridgeIndices, 1));
      brGeo.computeBoundingSphere();
      const brMesh = new THREE.Mesh(brGeo, this.sharedBridgeMat);
      brMesh.receiveShadow = !this.isSoftwareGl;
      mesh.add(brMesh);
      childGeometries.push(brGeo);
    }

    const mountTreeInstanced = (
      treeGeo: THREE.BufferGeometry,
      mats: Float32Array,
      cols: Float32Array
    ) => {
      const count = Math.floor(mats.length / 16);
      if (count <= 0) return;
      const inst = new THREE.InstancedMesh(treeGeo, this.sharedFoliageMat, count);
      inst.instanceMatrix.array.set(mats);
      inst.instanceMatrix.needsUpdate = true;
      const c = new THREE.Color();
      for (let i = 0; i < count; i++) {
        c.setRGB(cols[i * 3], cols[i * 3 + 1], cols[i * 3 + 2]);
        inst.setColorAt(i, c);
      }
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = false;
      inst.receiveShadow = !this.isSoftwareGl;
      inst.frustumCulled = true;
      mesh.add(inst);
    };

    mountTreeInstanced(this.sharedConiferGeo, res.coniferMatrices, res.coniferColors);
    mountTreeInstanced(this.sharedBroadleafGeo, res.broadleafMatrices, res.broadleafColors);

    const lightCount = Math.floor(res.streetlightPositions.length / 3);
    if (lightCount > 0) {
      const lInst = new THREE.InstancedMesh(this.sharedLightGeo, this.sharedLightMat, lightCount);
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < lightCount; i++) {
        m4.makeTranslation(
          res.streetlightPositions[i * 3],
          res.streetlightPositions[i * 3 + 1],
          res.streetlightPositions[i * 3 + 2]
        );
        lInst.setMatrixAt(i, m4);
      }
      lInst.instanceMatrix.needsUpdate = true;
      lInst.frustumCulled = true;
      mesh.add(lInst);
    }

    const tile: LoadedTile = {
      id: res.id,
      z: res.z,
      x: res.x,
      y: res.y,
      gridSize: res.gridSize,
      heights: res.heights,
      bounds,
      mesh,
      texture: tex,
      vectorMaskTex,
      material: mat,
      childGeometries,
      imageryProvider: res.imageryProvider,
      elevationSource: res.elevationSource,
      lastUsedMs: performance.now(),
    };

    this.positionTileMesh(tile);
    this.group.add(mesh);
    this.tiles.set(res.id, tile);
    this.loadedTileCount = this.tiles.size;

    // Atomic horizon swap: reveal real satellite tiles once all 9 z10 horizon tiles + center z12 quad are displayable
    let z10Count = 0;
    for (const t of this.tiles.values()) {
      if (t.z === 10) z10Count++;
    }
    if (this.bootstrapMesh && z10Count >= 9) {
      const visibleZ = this.getVisibleZoomAt(this.lastLat, this.lastLon);
      if (
        visibleZ >= 12 ||
        (visibleZ >= 11 && this.pending.size === 0) ||
        (this.pending.size === 0 && this.readyQueue.length === 0)
      ) {
        this.disposeBootstrap();
        let highest: LoadedTile | null = null;
        for (const t of this.tiles.values()) {
          if (!highest || t.z > highest.z) highest = t;
        }
        if (highest) {
          this.activeProviderLabel = `${highest.imageryProvider} · ${highest.elevationSource}`;
        }
      }
    }

    if (!this.bootstrapMesh && res.z >= 12) {
      this.activeProviderLabel = `${res.imageryProvider} · ${res.elevationSource}`;
    }
  }

  private positionTileMesh(tile: LoadedTile): void {
    const center = geodeticToLocalScene(
      { lat: tile.bounds.centerLat, lon: tile.bounds.centerLon, alt: 0 },
      this.origin
    );
    tile.mesh.position.set(center.x, center.y, center.z);
  }

  private sampleTileGridHeight(
    heights: Float32Array,
    gridSize: number,
    rx: number,
    rz: number
  ): number {
    const gx = Math.max(0, Math.min(gridSize - 1.001, rx * (gridSize - 1)));
    const gz = Math.max(0, Math.min(gridSize - 1.001, rz * (gridSize - 1)));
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

  public sampleLocalGroundY(localX: number, localZ: number): number {
    const geo = localSceneToGeodetic({ x: localX, y: 0, z: localZ }, this.origin);

    const runwayElevM = sampleRunwayDeckHeight(geo.lat, geo.lon);
    if (runwayElevM !== null) {
      return runwayElevM - this.origin.alt;
    }

    const cached = this.lastSampledTile;
    if (cached && cached.z >= 13) {
      const b = cached.bounds;
      if (
        geo.lat >= b.southLat &&
        geo.lat <= b.northLat &&
        geo.lon >= b.westLon &&
        geo.lon <= b.eastLon
      ) {
        const rx = (geo.lon - b.westLon) / (b.eastLon - b.westLon);
        const rz = (b.northLat - geo.lat) / (b.northLat - b.southLat);
        return this.sampleTileGridHeight(cached.heights, cached.gridSize, rx, rz) - this.origin.alt;
      }
    }

    let bestTile: LoadedTile | null = null;
    for (const tile of this.tiles.values()) {
      const b = tile.bounds;
      if (
        geo.lat >= b.southLat &&
        geo.lat <= b.northLat &&
        geo.lon >= b.westLon &&
        geo.lon <= b.eastLon
      ) {
        if (!bestTile || tile.z > bestTile.z) {
          bestTile = tile;
        }
      }
    }

    if (bestTile) {
      this.lastSampledTile = bestTile;
      const b = bestTile.bounds;
      const rx = (geo.lon - b.westLon) / (b.eastLon - b.westLon);
      const rz = (b.northLat - geo.lat) / (b.northLat - b.southLat);
      const elevMSL = this.sampleTileGridHeight(bestTile.heights, bestTile.gridSize, rx, rz);
      return elevMSL - this.origin.alt;
    }

    return sampleProceduralElevation(geo.lat, geo.lon) - this.origin.alt;
  }

  public sampleSurfaceInfo(localX: number, localZ: number): {
    y: number;
    elevMSL: number;
    slope: number;
    dhdx: number;
    dhdz: number;
    valleyCurvature: number;
    nearRunway: boolean;
  } {
    const geo = localSceneToGeodetic({ x: localX, y: 0, z: localZ }, this.origin);
    const runwayElevM = sampleRunwayDeckHeight(geo.lat, geo.lon);
    if (runwayElevM !== null) {
      return {
        y: runwayElevM - this.origin.alt,
        elevMSL: runwayElevM,
        slope: 0,
        dhdx: 0,
        dhdz: 0,
        valleyCurvature: 0,
        nearRunway: true,
      };
    }

    const mask = computeAirportReliefMask(geo.lat, geo.lon);
    const step = 12.0;
    const yC = this.sampleBaseHeightMSL(geo.lat, geo.lon);
    const dLatStep = step / 111132;
    const dLonStep = step / (111320 * Math.max(0.2, Math.cos(geo.lat * 0.0174533)));
    const yE = this.sampleBaseHeightMSL(geo.lat, geo.lon + dLonStep);
    const yW = this.sampleBaseHeightMSL(geo.lat, geo.lon - dLonStep);
    const yN = this.sampleBaseHeightMSL(geo.lat + dLatStep, geo.lon);
    const yS = this.sampleBaseHeightMSL(geo.lat - dLatStep, geo.lon);

    const dhdx = (yE - yW) / (2 * step);
    const dhdz = (yS - yN) / (2 * step);
    const slope = Math.hypot(dhdx, dhdz);
    const valleyCurvature = ((yE + yW + yN + yS) * 0.25 - yC) / step;

    return {
      y: yC - this.origin.alt,
      elevMSL: yC,
      slope,
      dhdx,
      dhdz,
      valleyCurvature,
      nearRunway: mask < 0.35,
    };
  }

  private sampleBaseHeightMSL(lat: number, lon: number): number {
    const cached = this.lastSampledTile;
    if (cached && cached.z >= 13) {
      const b = cached.bounds;
      if (lat >= b.southLat && lat <= b.northLat && lon >= b.westLon && lon <= b.eastLon) {
        const rx = (lon - b.westLon) / (b.eastLon - b.westLon);
        const rz = (b.northLat - lat) / (b.northLat - b.southLat);
        return this.sampleTileGridHeight(cached.heights, cached.gridSize, rx, rz);
      }
    }
    let bestTile: LoadedTile | null = null;
    for (const tile of this.tiles.values()) {
      const b = tile.bounds;
      if (lat >= b.southLat && lat <= b.northLat && lon >= b.westLon && lon <= b.eastLon) {
        if (!bestTile || tile.z > bestTile.z) bestTile = tile;
      }
    }
    if (bestTile) {
      this.lastSampledTile = bestTile;
      const b = bestTile.bounds;
      const rx = (lon - b.westLon) / (b.eastLon - b.westLon);
      const rz = (b.northLat - lat) / (b.northLat - b.southLat);
      return this.sampleTileGridHeight(bestTile.heights, bestTile.gridSize, rx, rz);
    }
    return sampleProceduralElevation(lat, lon);
  }

  private disposeTile(tile: LoadedTile): void {
    this.group.remove(tile.mesh);
    tile.mesh.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      }
    });
    for (const cg of tile.childGeometries) {
      cg.dispose();
    }
    tile.mesh.geometry.dispose();
    tile.material.dispose();
    tile.texture.dispose();
    tile.vectorMaskTex?.dispose();
  }

  public dispose(): void {
    for (const q of this.readyQueue) {
      if (q.imageryBitmap) q.imageryBitmap.close();
    }
    this.readyQueue = [];
    this.disposeBootstrap();
    for (const tile of this.tiles.values()) {
      this.disposeTile(tile);
    }
    this.tiles.clear();
    this.sharedBldgMat.dispose();
    this.sharedBridgeMat.dispose();
    this.sharedFoliageMat.dispose();
    this.sharedLightMat.dispose();
    this.sharedConiferGeo.dispose();
    this.sharedBroadleafGeo.dispose();
    this.sharedLightGeo.dispose();
    for (const w of this.workers) {
      w.terminate();
    }
    this.workers = [];
  }
}
