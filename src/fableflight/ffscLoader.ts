/**
 * Pure Fableflight "FFSC" v3 Handcrafted Airport Scenery Pack Decoder (EBAW Antwerp, etc.)
 * Pack coordinates are (x: east, y: north, z: up) which map cleanly to Three.js ENU (+X east, +Y up, -Z north).
 */

import { gunzipBytes } from './ffacLoader';

export interface SceneryMatData {
  base: [number, number, number, number];
  roughness: number;
  metalness: number;
  tileMeters: number;
  layer: number; // -1 if untextured
  emit: [number, number, number, number]; // rgb + strength
  transmission: number;
  flags: number; // 1=glass, 2=cutout, 4=lit_night, 8=instance_tint
}

export interface SceneryMeshData {
  name: string;
  radius: number;
  positions: Float32Array; // 3 * nv (pack space)
  normals: Float32Array; // 3 * nv
  ao: Float32Array; // 1 * nv
  uvs: Float32Array; // 2 * nv
  matIds: Uint32Array; // 1 * nv
  indices: Uint32Array;
}

export interface SceneryInstData {
  mesh: number;
  instClass: number;
  anchor: [number, number]; // pack east, north
  matrix3x4: Float32Array; // 12 floats (3 rows of 4)
  tint: [number, number, number];
}

export interface SceneryFloodlight {
  pos: [number, number, number];
  dir: [number, number, number];
}

export interface SceneryLayerData {
  baseBytes: Uint8Array;
  nrmBytes: Uint8Array;
}

export interface FfscPackData {
  icao: string;
  lat: number;
  lon: number;
  elev: number;
  flags: number;
  texSize: number;
  layers: SceneryLayerData[];
  mats: SceneryMatData[];
  meshes: SceneryMeshData[];
  insts: SceneryInstData[];
  floods: SceneryFloodlight[];
  masks: Array<Array<[number, number]>>;
}

export function parseFfscBuffer(icao: string, raw: Uint8Array): FfscPackData {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
  if (magic !== 'FFSC') {
    throw new Error(`Invalid FFSC magic for ${icao}: ${magic}`);
  }
  let at = 4;
  const version = view.getUint32(at, true);
  at += 4;
  if (version !== 3) {
    throw new Error(`Unsupported FFSC version ${version} for ${icao}`);
  }

  const lat = view.getFloat64(at, true);
  at += 8;
  const lon = view.getFloat64(at, true);
  at += 8;
  const elev = view.getFloat32(at, true);
  at += 4;
  const flags = view.getUint32(at, true);
  at += 4;
  const texSize = view.getUint32(at, true);
  at += 4;
  const nl = view.getUint32(at, true);
  at += 4;

  const layers: SceneryLayerData[] = [];
  for (let i = 0; i < nl; i++) {
    const nBase = view.getUint32(at, true);
    at += 4;
    const baseBytes = raw.slice(at, at + nBase);
    at += nBase;
    const nNrm = view.getUint32(at, true);
    at += 4;
    const nrmBytes = raw.slice(at, at + nNrm);
    at += nNrm;
    layers.push({ baseBytes, nrmBytes });
  }

  const nm = view.getUint32(at, true);
  at += 4;
  const mats: SceneryMatData[] = [];
  for (let i = 0; i < nm; i++) {
    const base: [number, number, number, number] = [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
      view.getFloat32(at + 12, true),
    ];
    at += 16;
    const roughness = view.getFloat32(at, true);
    at += 4;
    const metalness = view.getFloat32(at, true);
    at += 4;
    const emit: [number, number, number, number] = [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
      view.getFloat32(at + 12, true),
    ];
    at += 16;
    const transmission = view.getFloat32(at, true);
    at += 4;
    const tile = view.getFloat32(at, true);
    at += 4;
    const layer = view.getInt32(at, true);
    at += 4;
    const fl = view.getUint32(at, true);
    at += 4;
    at += 4; // pad f32
    mats.push({
      base,
      roughness,
      metalness,
      tileMeters: Math.max(0.01, tile),
      layer,
      emit,
      transmission,
      flags: fl,
    });
  }

  const decoder = new TextDecoder('utf-8');
  const nmesh = view.getUint32(at, true);
  at += 4;
  const meshes: SceneryMeshData[] = [];
  // SceneryVertex = pos[3]*4 + nrm[4]*1 + tan[4]*1 + uv[2]*4 + mat[1]*4 = 32 bytes
  const vStride = 32;
  for (let m = 0; m < nmesh; m++) {
    const nameLen = view.getUint32(at, true);
    at += 4;
    const name = decoder.decode(raw.subarray(at, at + nameLen));
    at += nameLen;
    const radius = view.getFloat32(at, true);
    at += 4;
    const nv = view.getUint32(at, true);
    at += 4;

    const positions = new Float32Array(nv * 3);
    const normals = new Float32Array(nv * 3);
    const ao = new Float32Array(nv);
    const uvs = new Float32Array(nv * 2);
    const matIds = new Uint32Array(nv);

    for (let i = 0; i < nv; i++) {
      const vo = at + i * vStride;
      positions[i * 3] = view.getFloat32(vo, true);
      positions[i * 3 + 1] = view.getFloat32(vo + 4, true);
      positions[i * 3 + 2] = view.getFloat32(vo + 8, true);

      const nx = view.getInt8(vo + 12) / 127;
      const ny = view.getInt8(vo + 13) / 127;
      const nz = view.getInt8(vo + 14) / 127;
      const nw = Math.max(0, view.getInt8(vo + 15) / 127);
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
      ao[i] = nw;

      uvs[i * 2] = view.getFloat32(vo + 20, true);
      uvs[i * 2 + 1] = view.getFloat32(vo + 24, true);
      matIds[i] = view.getUint32(vo + 28, true);
    }
    at += nv * vStride;

    const ni = view.getUint32(at, true);
    at += 4;
    const indices = new Uint32Array(ni);
    for (let i = 0; i < ni; i++) {
      indices[i] = view.getUint32(at + i * 4, true);
    }
    at += ni * 4;

    meshes.push({ name, radius, positions, normals, ao, uvs, matIds, indices });
  }

  const ni = view.getUint32(at, true);
  at += 4;
  const insts: SceneryInstData[] = [];
  for (let i = 0; i < ni; i++) {
    const mesh = view.getUint32(at, true);
    const instClass = view.getUint32(at + 4, true);
    at += 8;
    const anchor: [number, number] = [view.getFloat32(at, true), view.getFloat32(at + 4, true)];
    at += 8;
    const matrix3x4 = new Float32Array(12);
    for (let k = 0; k < 12; k++) {
      matrix3x4[k] = view.getFloat32(at + k * 4, true);
    }
    at += 48;
    const tint: [number, number, number] = [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
    ];
    at += 12;
    insts.push({ mesh, instClass, anchor, matrix3x4, tint });
  }

  const nf = view.getUint32(at, true);
  at += 4;
  const floods: SceneryFloodlight[] = [];
  for (let i = 0; i < nf; i++) {
    const pos: [number, number, number] = [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
    ];
    const dir: [number, number, number] = [
      view.getFloat32(at + 12, true),
      view.getFloat32(at + 16, true),
      view.getFloat32(at + 20, true),
    ];
    at += 24;
    floods.push({ pos, dir });
  }

  const nk = view.getUint32(at, true);
  at += 4;
  const masks: Array<Array<[number, number]>> = [];
  for (let i = 0; i < nk; i++) {
    const ptsN = view.getUint32(at, true);
    at += 4;
    const poly: Array<[number, number]> = [];
    for (let j = 0; j < ptsN; j++) {
      poly.push([view.getFloat32(at, true), view.getFloat32(at + 4, true)]);
      at += 8;
    }
    masks.push(poly);
  }

  return { icao, lat, lon, elev, flags, texSize, layers, mats, meshes, insts, floods, masks };
}

export async function fetchFfscPack(icao: string, url: string): Promise<FfscPackData> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to fetch scenery pack ${icao}: ${resp.status}`);
  const gz = new Uint8Array(await resp.arrayBuffer());
  const raw = await gunzipBytes(gz);
  return parseFfscBuffer(icao, raw);
}
