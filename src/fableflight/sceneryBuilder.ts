/**
 * Fableflight Scenery Builders:
 * 1. EbawSceneryManager — Handcrafted EBAW Antwerp Airport "FFSC" v3 pack (320 meshes, 3954 instances, 53 PBR layers).
 * 2. WindTurbineManager — Global OSM Wind Turbine Field "FFWT" + Blender `wind_turbine.bin.gz` InstancedMesh Renderer.
 */

import * as THREE from 'three/webgpu';
import {
  DEG2RAD,
  GeoCoord,
  geodeticToLocalScene,
} from '../core/geodesy';
import {
  FfacModelData,
  fetchFfacModel,
} from './ffacLoader';
import {
  FfscPackData,
  SceneryMatData,
  SceneryMeshData,
  fetchFfscPack,
} from './ffscLoader';
import { setEbawExclusionPolygonsFromPack } from '../world/ebawMasks';
import {
  WindTurbineDb,
  WindTurbineSite,
  loadWindTurbineDb,
  queryTurbinesNear,
} from './ffwtLoader';

let cachedEbawPackPromise: Promise<FfscPackData> | null = null;
function loadEbawPackCached(): Promise<FfscPackData> {
  if (!cachedEbawPackPromise) {
    cachedEbawPackPromise = fetchFfscPack('EBAW', '/fableflight/scenery/ebaw/pack.bin.gz');
  }
  return cachedEbawPackPromise;
}

let cachedTurbineModelPromise: Promise<FfacModelData> | null = null;
function loadWindTurbineModelCached(): Promise<FfacModelData> {
  if (!cachedTurbineModelPromise) {
    cachedTurbineModelPromise = fetchFfacModel('/fableflight/wind_turbine.bin.gz');
  }
  return cachedTurbineModelPromise;
}

async function decodeImageTexture(
  bytes: Uint8Array,
  srgb: boolean,
  isSoftwareGl: boolean,
  maxAnisotropy: number
): Promise<THREE.Texture | null> {
  if (!bytes || bytes.byteLength < 16) return null;
  try {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blob = new Blob([ab]);
    const bmp = isSoftwareGl
      ? await createImageBitmap(blob, { resizeWidth: 256, resizeHeight: 256, resizeQuality: 'medium' })
      : await createImageBitmap(blob);
    const tex = new THREE.Texture(bmp);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.flipY = false;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = isSoftwareGl ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = !isSoftwareGl;
    tex.anisotropy = isSoftwareGl ? 1 : maxAnisotropy;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

function buildSceneryGeometry(
  m: SceneryMeshData,
  mats: SceneryMatData[]
): { geometry: THREE.BufferGeometry; usedMatIds: number[] } {
  const nv = m.positions.length / 3;
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const uvs = new Float32Array(nv * 2);
  const colors = new Float32Array(nv * 3);

  for (let i = 0; i < nv; i++) {
    // Convert pack (east, north, up) -> Three.js (east, up, -north) (det = +1)
    pos[i * 3] = m.positions[i * 3];
    pos[i * 3 + 1] = m.positions[i * 3 + 2];
    pos[i * 3 + 2] = -m.positions[i * 3 + 1];

    nrm[i * 3] = m.normals[i * 3];
    nrm[i * 3 + 1] = m.normals[i * 3 + 2];
    nrm[i * 3 + 2] = -m.normals[i * 3 + 1];

    const matId = m.matIds[i] < mats.length ? m.matIds[i] : 0;
    const tile = mats[matId]?.tileMeters ?? 2.0;
    uvs[i * 2] = m.uvs[i * 2] / tile;
    uvs[i * 2 + 1] = m.uvs[i * 2 + 1] / tile;

    // Subtle ambient occlusion baked smoothly into vertex color
    const ao = 0.58 + 0.42 * (m.ao[i] ?? 1);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }

  // Group triangles by material ID cleanly for multi-material BufferGeometry groups
  const buckets = new Map<number, number[]>();
  const ni = m.indices.length;
  for (let i = 0; i + 2 < ni; i += 3) {
    const a = m.indices[i];
    const b = m.indices[i + 1];
    const c = m.indices[i + 2];
    const rawId = m.matIds[a] ?? 0;
    const matId = rawId < mats.length ? rawId : 0;
    let list = buckets.get(matId);
    if (!list) {
      list = [];
      buckets.set(matId, list);
    }
    list.push(a, b, c);
  }

  const sortedIds = Array.from(buckets.keys()).sort((x, y) => x - y);
  const packedIndices = new Uint32Array(ni);
  const geo = new THREE.BufferGeometry();

  let offset = 0;
  for (let gIdx = 0; gIdx < sortedIds.length; gIdx++) {
    const matId = sortedIds[gIdx];
    const tris = buckets.get(matId)!;
    for (let k = 0; k < tris.length; k++) {
      packedIndices[offset + k] = tris[k];
    }
    geo.addGroup(offset, tris.length, gIdx);
    offset += tris.length;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(packedIndices, 1));
  geo.computeBoundingSphere();

  return { geometry: geo, usedMatIds: sortedIds };
}

export class EbawSceneryManager {
  public readonly group = new THREE.Group();
  private origin: GeoCoord;
  private isSoftwareGl: boolean;
  private maxAnisotropy: number;

  private pack: FfscPackData | null = null;
  private loading = false;
  private mounted = false;
  private disposed = false;
  private readyWaiters: Array<() => void> = [];

  private materials: THREE.MeshStandardMaterial[] = [];
  private nightLitMaterials: Array<{ mat: THREE.MeshStandardMaterial; emit: [number, number, number, number] }> = [];
  private geometries: THREE.BufferGeometry[] = [];
  private textures: THREE.Texture[] = [];
  private floodSprites: THREE.Mesh[] = [];
  private floodMat: THREE.MeshBasicMaterial | null = null;
  private instRecords: Array<{
    obj: THREE.Object3D;
    isInstanced: boolean;
    items: Array<{
      anchor: [number, number];
      matrix3x4: Float32Array;
    }>;
  }> = [];
  private sampleGroundY: (localX: number, localZ: number) => number;
  private lastGroundOriginKey = '';

  constructor(
    initialOrigin: GeoCoord,
    isSoftwareGl: boolean,
    maxAnisotropy: number,
    sampleGroundY: (localX: number, localZ: number) => number
  ) {
    this.origin = { ...initialOrigin };
    this.isSoftwareGl = isSoftwareGl;
    this.maxAnisotropy = maxAnisotropy;
    this.sampleGroundY = sampleGroundY;
    this.group.name = 'EbawHandcraftedScenery';
    this.group.visible = false;
  }

  public waitForInitialLoad(maxWaitMs = 1500): Promise<void> {
    if (this.mounted) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, maxWaitMs);
      this.readyWaiters.push(done);
    });
  }

  public update(
    aircraftLat: number,
    aircraftLon: number,
    currentOrigin: GeoCoord,
    nightFactor: number
  ): void {
    if (this.disposed) return;

    const dLatKm = Math.abs(aircraftLat - 51.19) * 111.0;
    const dLonKm = Math.abs(aircraftLon - 4.4631) * 70.0;
    const distKm = Math.hypot(dLatKm, dLonKm);
    const inRange = distKm <= 38;

    if (inRange && !this.pack && !this.loading) {
      this.loading = true;
      void loadEbawPackCached()
        .then((pack) => {
          if (this.disposed) return;
          this.pack = pack;
          return this.mountPack(pack);
        })
        .catch(() => {
          this.loading = false;
          for (const fn of this.readyWaiters.splice(0)) fn();
        });
    }

    if (!this.mounted || !this.pack) return;
    this.group.visible = inRange;
    if (!inRange) return;

    const originChanged =
      Math.abs(currentOrigin.lat - this.origin.lat) > 1e-6 ||
      Math.abs(currentOrigin.lon - this.origin.lon) > 1e-6 ||
      Math.abs(currentOrigin.alt - this.origin.alt) > 0.05;

    if (originChanged) {
      this.origin = { ...currentOrigin };
      this.recomputeInstanceMatrices();
    } else {
      const groundKey = `${currentOrigin.lat.toFixed(4)}:${currentOrigin.lon.toFixed(4)}`;
      if (groundKey !== this.lastGroundOriginKey) {
        this.lastGroundOriginKey = groundKey;
        this.recomputeInstanceMatrices();
      }
    }

    const emitScale = Math.max(0.08, nightFactor * 1.45);
    for (let i = 0; i < this.nightLitMaterials.length; i++) {
      const entry = this.nightLitMaterials[i];
      entry.mat.emissiveIntensity = entry.emit[3] * emitScale;
    }
    if (this.floodMat) {
      this.floodMat.opacity = Math.max(0, (nightFactor - 0.12) * 0.85);
    }
    for (let i = 0; i < this.floodSprites.length; i++) {
      this.floodSprites[i].visible = nightFactor > 0.15;
    }
  }

  private async mountPack(pack: FfscPackData): Promise<void> {
    if (this.disposed) return;
    if (pack.masks && pack.masks.length > 0) {
      setEbawExclusionPolygonsFromPack(pack.lat, pack.lon, pack.masks);
    }

    // 1. Decode all texture layers cleanly (cap normal map work on software GL)
    const baseTextures: Array<THREE.Texture | null> = await Promise.all(
      pack.layers.map((layer) =>
        decodeImageTexture(layer.baseBytes, true, this.isSoftwareGl, this.maxAnisotropy)
      )
    );
    const nrmTextures: Array<THREE.Texture | null> = this.isSoftwareGl
      ? pack.layers.map(() => null)
      : await Promise.all(
          pack.layers.map((layer) =>
            decodeImageTexture(layer.nrmBytes, false, this.isSoftwareGl, this.maxAnisotropy)
          )
        );

    if (this.disposed) {
      for (const t of baseTextures) t?.dispose();
      for (const t of nrmTextures) t?.dispose();
      return;
    }

    for (const t of baseTextures) if (t) this.textures.push(t);
    for (const t of nrmTextures) if (t) this.textures.push(t);

    // 2. Build shared PBR materials
    this.materials = pack.mats.map((m) => {
      const isGlass = (m.flags & 1) !== 0 || m.transmission > 0.05;
      const isCutout = (m.flags & 2) !== 0;
      const isLitNight = (m.flags & 4) !== 0 || m.emit[3] > 0.01;
      const baseTex = m.layer >= 0 && m.layer < baseTextures.length ? baseTextures[m.layer] : null;
      const nrmTex = m.layer >= 0 && m.layer < nrmTextures.length ? nrmTextures[m.layer] : null;

      const mat = new THREE.MeshStandardMaterial({
        color: isCutout
          ? new THREE.Color(Math.max(0.56, m.base[0]), Math.max(0.58, m.base[1]), Math.max(0.56, m.base[2]))
          : new THREE.Color(m.base[0], m.base[1], m.base[2]),
        map: baseTex,
        ...(nrmTex ? { normalMap: nrmTex, normalScale: new THREE.Vector2(0.65, 0.65) } : {}),
        roughness: Math.max(0.08, Math.min(0.98, m.roughness)),
        metalness: isCutout ? 0.1 : Math.max(0, Math.min(0.95, m.metalness)),
        vertexColors: !isGlass,
        transparent: isGlass || isCutout,
        opacity: isGlass ? Math.max(0.28, 1 - m.transmission * 0.68) : isCutout ? 0.72 : 1,
        alphaTest: isCutout ? 0.05 : 0,
        side: isCutout ? THREE.DoubleSide : THREE.FrontSide,
        depthWrite: !(isGlass || isCutout),
        envMapIntensity: isGlass ? 0.9 : 0.25,
      });

      if (isLitNight) {
        mat.emissive.setRGB(
          m.emit[0] > 0.01 ? m.emit[0] : m.base[0],
          m.emit[1] > 0.01 ? m.emit[1] : m.base[1],
          m.emit[2] > 0.01 ? m.emit[2] : m.base[2]
        );
        mat.emissiveIntensity = Math.max(0.15, m.emit[3]);
        this.nightLitMaterials.push({ mat, emit: m.emit });
      }
      return mat;
    });

    // 3. Group pack instances by mesh index cleanly
    const byMesh = new Map<number, typeof pack.insts>();
    for (let i = 0; i < pack.insts.length; i++) {
      const inst = pack.insts[i];
      if (inst.mesh >= pack.meshes.length) continue;
      let arr = byMesh.get(inst.mesh);
      if (!arr) {
        arr = [];
        byMesh.set(inst.mesh, arr);
      }
      arr.push(inst);
    }

    for (const [meshIdx, items] of byMesh.entries()) {
      const rawMesh = pack.meshes[meshIdx];
      if (!rawMesh || rawMesh.indices.length === 0) continue;
      const { geometry, usedMatIds } = buildSceneryGeometry(rawMesh, pack.mats);
      this.geometries.push(geometry);
      const groupMats = usedMatIds.map((id) => this.materials[id] ?? this.materials[0]);
      const matArg = groupMats.length === 1 ? groupMats[0] : groupMats;

      if (items.length === 1) {
        const mesh = new THREE.Mesh(geometry, matArg);
        mesh.castShadow = !this.isSoftwareGl;
        mesh.receiveShadow = !this.isSoftwareGl;
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
        this.instRecords.push({
          obj: mesh,
          isInstanced: false,
          items: items.map((it) => ({ anchor: it.anchor, matrix3x4: it.matrix3x4 })),
        });
      } else {
        const imesh = new THREE.InstancedMesh(geometry, matArg, items.length);
        imesh.castShadow = !this.isSoftwareGl;
        imesh.receiveShadow = !this.isSoftwareGl;
        imesh.frustumCulled = true;
        this.group.add(imesh);
        this.instRecords.push({
          obj: imesh,
          isInstanced: true,
          items: items.map((it) => ({ anchor: it.anchor, matrix3x4: it.matrix3x4 })),
        });
      }
    }

    // 4. Apron floodlight cones/glows
    if (pack.floods.length > 0) {
      const orbGeo = new THREE.SphereGeometry(0.55, 8, 8);
      this.geometries.push(orbGeo);
      this.floodMat = new THREE.MeshBasicMaterial({
        color: 0xffefc2,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      });
      for (let i = 0; i < pack.floods.length; i++) {
        const s = new THREE.Mesh(orbGeo, this.floodMat);
        s.visible = false;
        this.group.add(s);
        this.floodSprites.push(s);
      }
    }

    this.mounted = true;
    const dLatKm = Math.abs(this.origin.lat - 51.19) * 111.0;
    const dLonKm = Math.abs(this.origin.lon - 4.4631) * 70.0;
    this.group.visible = Math.hypot(dLatKm, dLonKm) <= 38;
    this.recomputeInstanceMatrices();
    for (const fn of this.readyWaiters.splice(0)) {
      fn();
    }
  }

  private recomputeInstanceMatrices(): void {
    if (!this.pack) return;
    const basePos = geodeticToLocalScene(
      { lat: this.pack.lat, lon: this.pack.lon, alt: this.pack.elev },
      this.origin
    );
    const mat4 = new THREE.Matrix4();

    for (let r = 0; r < this.instRecords.length; r++) {
      const rec = this.instRecords[r];
      for (let i = 0; i < rec.items.length; i++) {
        const item = rec.items[i];
        const ax = basePos.x + item.anchor[0];
        const az = basePos.z - item.anchor[1];
        const sampledY = this.sampleGroundY(ax, az);
        const groundY = Math.max(basePos.y - 1.5, sampledY);

        const m = item.matrix3x4;
        // Convert pack M_3x4 (East, North, Up) -> Three.js (East, Up, -North) via Rx(-90) * M * Rx(+90)
        mat4.set(
          m[0], m[2], -m[1], basePos.x + m[3],
          m[8], m[10], -m[9], groundY + m[11],
          -m[4], -m[6], m[5], basePos.z - m[7],
          0, 0, 0, 1
        );

        if (rec.isInstanced) {
          (rec.obj as THREE.InstancedMesh).setMatrixAt(i, mat4);
        } else {
          rec.obj.matrix.copy(mat4);
          rec.obj.matrixWorldNeedsUpdate = true;
        }
      }
      if (rec.isInstanced) {
        (rec.obj as THREE.InstancedMesh).instanceMatrix.needsUpdate = true;
      }
    }

    for (let i = 0; i < this.floodSprites.length && i < this.pack.floods.length; i++) {
      const f = this.pack.floods[i];
      const fx = basePos.x + f.pos[0];
      const fz = basePos.z - f.pos[1];
      const fy = this.sampleGroundY(fx, fz) + f.pos[2];
      this.floodSprites[i].position.set(fx, fy, fz);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.floodMat?.dispose();
    this.geometries = [];
    this.materials = [];
    this.textures = [];
    this.instRecords = [];
    this.group.clear();
  }
}

function buildFfacPieceGeometry(pieces: FfacModelData['pieces']): THREE.BufferGeometry {
  let totalV = 0;
  let totalI = 0;
  for (const p of pieces) {
    totalV += p.vertexCount;
    totalI += p.indices.length;
  }
  const pos = new Float32Array(totalV * 3);
  const nrm = new Float32Array(totalV * 3);
  const col = new Float32Array(totalV * 3);
  const idx = new Uint32Array(totalI);

  let vOff = 0;
  let iOff = 0;
  for (const p of pieces) {
    pos.set(p.positions, vOff * 3);
    nrm.set(p.normals, vOff * 3);
    col.set(p.colors, vOff * 3);
    for (let k = 0; k < p.indices.length; k++) {
      idx[iOff + k] = p.indices[k] + vOff;
    }
    vOff += p.vertexCount;
    iOff += p.indices.length;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  return geo;
}

const WT_REF_D = 120.0;
const WT_TOWER_TOP = 97.6;
const WT_ROTOR_AT: [number, number, number] = [0, 2.4, -5.2];
const WT_TILT_RAD = 5.0 * DEG2RAD;
const WT_SEA_DECK = 17.0;

interface ActiveTurbine {
  site: WindTurbineSite;
  x: number;
  y: number;
  z: number;
  sr: number;
  sv: number;
  sx: number;
  phase: number;
  isOffshore: boolean;
}

export class WindTurbineManager {
  public readonly group = new THREE.Group();
  private isSoftwareGl: boolean;
  private maxInstances: number;
  private radiusKm: number;

  private db: WindTurbineDb | null = null;
  private model: FfacModelData | null = null;
  private loadingStarted = false;
  private disposed = false;

  private towerGeo: THREE.BufferGeometry | null = null;
  private nacelleGeo: THREE.BufferGeometry | null = null;
  private rotorGeo: THREE.BufferGeometry | null = null;
  private beaconGeo: THREE.BufferGeometry | null = null;

  private bodyMat: THREE.MeshStandardMaterial | null = null;
  private beaconMat: THREE.MeshBasicMaterial | null = null;

  private towerInst: THREE.InstancedMesh | null = null;
  private nacelleInst: THREE.InstancedMesh | null = null;
  private rotorInst: THREE.InstancedMesh | null = null;
  private beaconInst: THREE.InstancedMesh | null = null;

  private active: ActiveTurbine[] = [];
  private lastQueryLat = 999;
  private lastQueryLon = 999;
  private rotorAngle = 0;

  // Scratch transform objects (zero GC)
  private dummyObj = new THREE.Object3D();
  private qWind = new THREE.Quaternion();
  private qTilt = new THREE.Quaternion();
  private qSpin = new THREE.Quaternion();
  private qComb = new THREE.Quaternion();
  private vLocal = new THREE.Vector3();
  private m4 = new THREE.Matrix4();
  private sVec = new THREE.Vector3();
  private pVec = new THREE.Vector3();

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    this.maxInstances = isSoftwareGl ? 42 : 128;
    this.radiusKm = isSoftwareGl ? 10 : 22;
    this.group.name = 'GlobalWindTurbines';
    this.qTilt.setFromAxisAngle(new THREE.Vector3(1, 0, 0), WT_TILT_RAD);
  }

  public update(
    aircraftLat: number,
    aircraftLon: number,
    origin: GeoCoord,
    windDirDeg: number,
    windSpeedKt: number,
    nightFactor: number,
    timeSec: number,
    dt: number,
    sampleGroundY: (lx: number, lz: number) => number
  ): void {
    if (this.disposed) return;

    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void Promise.all([loadWindTurbineDb(), loadWindTurbineModelCached()])
        .then(([db, model]) => {
          if (this.disposed) return;
          this.db = db;
          this.model = model;
          this.initMeshes(model);
          this.lastQueryLat = 999; // trigger immediate query
        })
        .catch(() => {
          // Non-fatal if turbine DB unavailable
        });
    }

    if (!this.db || !this.towerInst || !this.nacelleInst || !this.rotorInst || !this.beaconInst) {
      return;
    }

    const dLatM = Math.abs(aircraftLat - this.lastQueryLat) * 111132;
    const dLonM = Math.abs(aircraftLon - this.lastQueryLon) * 75000;
    if (Math.hypot(dLatM, dLonM) > 450) {
      this.lastQueryLat = aircraftLat;
      this.lastQueryLon = aircraftLon;
      const sites = queryTurbinesNear(
        this.db,
        aircraftLat,
        aircraftLon,
        this.radiusKm,
        this.maxInstances
      );
      this.active = sites.map((site) => {
        const local = geodeticToLocalScene({ lat: site.lat, lon: site.lon, alt: 0 }, origin);
        const groundY = sampleGroundY(local.x, local.z);
        const isOffshore = groundY + origin.alt <= 0.8;
        const sr = Math.max(0.35, site.rotorDiameterM / WT_REF_D);
        const deck = isOffshore ? WT_SEA_DECK : 0;
        const sv = Math.max(
          0.1,
          (site.hubHeightM - deck - WT_ROTOR_AT[1] * sr) / WT_TOWER_TOP
        );
        const sx = Math.max(0.5, sr);
        return {
          site,
          x: local.x,
          y: isOffshore ? -origin.alt : groundY,
          z: local.z,
          sr,
          sv,
          sx,
          phase: ((site.index * 2654435761) >>> 0) / 4294967295 * Math.PI * 2,
          isOffshore,
        };
      });
    } else {
      // Refresh local XZ/Y against current origin (fast even after origin recenter)
      for (let i = 0; i < this.active.length; i++) {
        const t = this.active[i];
        const local = geodeticToLocalScene({ lat: t.site.lat, lon: t.site.lon, alt: 0 }, origin);
        t.x = local.x;
        t.z = local.z;
        if (t.isOffshore) {
          t.y = -origin.alt;
        } else {
          t.y = sampleGroundY(t.x, t.z);
        }
      }
    }

    const count = Math.min(this.active.length, this.maxInstances);
    this.towerInst.count = count;
    this.nacelleInst.count = count;
    this.rotorInst.count = count;

    // Spin speed proportional to wind
    const omega = Math.max(0.28, Math.min(1.65, 0.25 + windSpeedKt * 0.042));
    this.rotorAngle = (this.rotorAngle + omega * dt) % (Math.PI * 2);

    // Nacelle faces into wind (`windDirDeg`: direction wind blows FROM; nacelle nose is -Z)
    const yawRad = (-windDirDeg) * DEG2RAD;
    this.qWind.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);

    const flashOn = nightFactor > 0.2 && (Math.floor(timeSec) % 2 === 0);
    this.beaconInst.visible = flashOn;
    this.beaconInst.count = flashOn ? count : 0;

    for (let i = 0; i < count; i++) {
      const t = this.active[i];
      const topY = t.y + (t.isOffshore ? WT_SEA_DECK : 0) + WT_TOWER_TOP * t.sv;

      // 1. Tower
      this.dummyObj.position.set(t.x, t.y + (t.isOffshore ? WT_SEA_DECK : 0), t.z);
      this.dummyObj.quaternion.identity();
      this.dummyObj.scale.set(t.sx, t.sv, t.sx);
      this.dummyObj.updateMatrix();
      this.towerInst.setMatrixAt(i, this.dummyObj.matrix);

      // 2. Nacelle
      this.pVec.set(t.x, topY, t.z);
      this.sVec.set(t.sr, t.sr, t.sr);
      this.m4.compose(this.pVec, this.qWind, this.sVec);
      this.nacelleInst.setMatrixAt(i, this.m4);

      // 3. Rotor (offset WT_ROTOR_AT rotated by qWind, then tilted & spun)
      this.vLocal
        .set(WT_ROTOR_AT[0] * t.sr, WT_ROTOR_AT[1] * t.sr, WT_ROTOR_AT[2] * t.sr)
        .applyQuaternion(this.qWind);
      this.pVec.set(t.x + this.vLocal.x, topY + this.vLocal.y, t.z + this.vLocal.z);
      this.qSpin.setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.rotorAngle + t.phase);
      this.qComb.copy(this.qWind).multiply(this.qTilt).multiply(this.qSpin);
      this.m4.compose(this.pVec, this.qComb, this.sVec);
      this.rotorInst.setMatrixAt(i, this.m4);

      // 4. Night red obstruction beacon above nacelle tail
      if (flashOn) {
        this.vLocal.set(0, 7.6 * t.sr, 3.2 * t.sr).applyQuaternion(this.qWind);
        this.pVec.set(t.x + this.vLocal.x, topY + this.vLocal.y, t.z + this.vLocal.z);
        this.sVec.set(1, 1, 1);
        this.m4.compose(this.pVec, this.qWind, this.sVec);
        this.beaconInst.setMatrixAt(i, this.m4);
      }
    }

    this.towerInst.instanceMatrix.needsUpdate = true;
    this.nacelleInst.instanceMatrix.needsUpdate = true;
    this.rotorInst.instanceMatrix.needsUpdate = true;
    if (flashOn) {
      this.beaconInst.instanceMatrix.needsUpdate = true;
    }
  }

  private initMeshes(model: FfacModelData): void {
    const findPiece = (n: string) => model.pieces.filter((p) => p.name === n);
    const towerPieces = [...findPiece('tower'), ...findPiece('transition')];
    const nacellePieces = findPiece('nacelle');
    const rotorPieces = [...findPiece('rotor'), ...findPiece('rotor bands')];

    this.towerGeo = buildFfacPieceGeometry(towerPieces);
    this.nacelleGeo = buildFfacPieceGeometry(nacellePieces);
    this.rotorGeo = buildFfacPieceGeometry(rotorPieces);
    this.beaconGeo = new THREE.SphereGeometry(0.95, 6, 6);

    this.bodyMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.14,
      envMapIntensity: 0.28,
    });
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });

    this.towerInst = new THREE.InstancedMesh(this.towerGeo, this.bodyMat, this.maxInstances);
    this.nacelleInst = new THREE.InstancedMesh(this.nacelleGeo, this.bodyMat, this.maxInstances);
    this.rotorInst = new THREE.InstancedMesh(this.rotorGeo, this.bodyMat, this.maxInstances);
    this.beaconInst = new THREE.InstancedMesh(this.beaconGeo, this.beaconMat, this.maxInstances);

    this.towerInst.count = 0;
    this.nacelleInst.count = 0;
    this.rotorInst.count = 0;
    this.beaconInst.count = 0;

    this.towerInst.frustumCulled = false;
    this.nacelleInst.frustumCulled = false;
    this.rotorInst.frustumCulled = false;
    this.beaconInst.frustumCulled = false;

    this.group.add(this.towerInst, this.nacelleInst, this.rotorInst, this.beaconInst);
  }

  public dispose(): void {
    this.disposed = true;
    this.towerGeo?.dispose();
    this.nacelleGeo?.dispose();
    this.rotorGeo?.dispose();
    this.beaconGeo?.dispose();
    this.bodyMat?.dispose();
    this.beaconMat?.dispose();
    this.group.clear();
  }
}
