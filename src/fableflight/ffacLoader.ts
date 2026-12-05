/**
 * Pure Fableflight "FFAC" v1 & v2 Binary 3D Aircraft Mesh Decoder & Hinge Drive Evaluator.
 * Works identically in both browser (fetch + DecompressionStream) and Node.js unit tests (zlib).
 */

export interface FfacPieceData {
  name: string;
  pivot: [number, number, number];
  axis: [number, number, number];
  angle: number; // stow angle (rad) or slide travel (m)
  vertexCount: number;
  positions: Float32Array; // 3 * nv
  normals: Float32Array; // 3 * nv
  colors: Float32Array; // 3 * nv linear RGB
  mats: Float32Array; // 4 * nv [matId, patId, extra, wear]
  uvs: Float32Array | null; // 2 * nv when version === 2
  indices: Uint32Array;
}

export interface FfacModelData {
  version: number;
  pieces: FfacPieceData[];
}

export const FFAC_MAT = {
  PAINT: 0,
  LIVERY: 1,
  ALU: 2,
  STEEL: 3,
  RUBBER: 4,
  PLASTIC: 5,
  FABRIC: 6,
  GLASS: 7,
  LAMP: 8,
  GAUGE: 9,
  BLACK: 10,
  EXHAUST: 11,
  SCREW: 12,
  PROP: 13,
  DISPLAY: 14,
  SATIN: 15,
  PROPDISC: 16,
  PLUME: 17,
} as const;

export const FFAC_PAT_HORNET = 17;

/**
 * Browser/Universal gzip decompression helper.
 */
export async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  // Browsers auto-decompress `.gz` when the dev/prod server sets `Content-Encoding: gzip`
  if (compressed.byteLength < 2 || compressed[0] !== 0x1f || compressed[1] !== 0x8b) {
    return compressed;
  }
  if (typeof DecompressionStream !== 'undefined') {
    const ab = compressed.buffer.slice(
      compressed.byteOffset,
      compressed.byteOffset + compressed.byteLength
    ) as ArrayBuffer;
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([ab]).stream().pipeThrough(ds);
    const outBuf = await new Response(stream).arrayBuffer();
    return new Uint8Array(outBuf);
  }
  throw new Error('DecompressionStream unavailable');
}

export function parseFfacBuffer(raw: Uint8Array): FfacModelData {
  if (raw.byteLength < 12) {
    throw new Error('FFAC buffer too short');
  }
  const magic = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
  if (magic !== 'FFAC') {
    throw new Error(`Invalid FFAC magic: ${magic}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let at = 4;
  const version = view.getUint32(at, true);
  at += 4;
  if (version !== 1 && version !== 2) {
    throw new Error(`Unsupported FFAC version: ${version}`);
  }
  const nPieces = view.getUint32(at, true);
  at += 4;

  const decoder = new TextDecoder('utf-8');
  const vStride = version === 2 ? 60 : 52;
  const pieces: FfacPieceData[] = [];

  for (let p = 0; p < nPieces; p++) {
    const nameLen = view.getUint32(at, true);
    at += 4;
    const name = decoder.decode(raw.subarray(at, at + nameLen));
    at += nameLen;

    const pivot: [number, number, number] = [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
    ];
    at += 12;

    const axis: [number, number, number] = [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
    ];
    at += 12;

    const angle = view.getFloat32(at, true);
    at += 4;

    const nv = view.getUint32(at, true);
    at += 4;

    const positions = new Float32Array(nv * 3);
    const normals = new Float32Array(nv * 3);
    const colors = new Float32Array(nv * 3);
    const mats = new Float32Array(nv * 4);
    const uvs = version === 2 ? new Float32Array(nv * 2) : null;

    for (let i = 0; i < nv; i++) {
      const vo = at + i * vStride;
      positions[i * 3] = view.getFloat32(vo, true);
      positions[i * 3 + 1] = view.getFloat32(vo + 4, true);
      positions[i * 3 + 2] = view.getFloat32(vo + 8, true);

      normals[i * 3] = view.getFloat32(vo + 12, true);
      normals[i * 3 + 1] = view.getFloat32(vo + 16, true);
      normals[i * 3 + 2] = view.getFloat32(vo + 20, true);

      colors[i * 3] = view.getFloat32(vo + 24, true);
      colors[i * 3 + 1] = view.getFloat32(vo + 28, true);
      colors[i * 3 + 2] = view.getFloat32(vo + 32, true);

      mats[i * 4] = view.getFloat32(vo + 36, true);
      mats[i * 4 + 1] = view.getFloat32(vo + 40, true);
      mats[i * 4 + 2] = view.getFloat32(vo + 44, true);
      mats[i * 4 + 3] = view.getFloat32(vo + 48, true);

      if (uvs) {
        uvs[i * 2] = view.getFloat32(vo + 52, true);
        uvs[i * 2 + 1] = view.getFloat32(vo + 56, true);
      }
    }
    at += nv * vStride;

    const ni = view.getUint32(at, true);
    at += 4;
    const indices = new Uint32Array(ni);
    for (let i = 0; i < ni; i++) {
      indices[i] = view.getUint32(at + i * 4, true);
    }
    at += ni * 4;

    pieces.push({
      name,
      pivot,
      axis,
      angle,
      vertexCount: nv,
      positions,
      normals,
      colors,
      mats,
      uvs,
      indices,
    });
  }

  return { version, pieces };
}

export async function fetchFfacModel(url: string): Promise<FfacModelData> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: ${resp.status}`);
  }
  const gz = new Uint8Array(await resp.arrayBuffer());
  const raw = await gunzipBytes(gz);
  return parseFfacBuffer(raw);
}

/**
 * Fableflight Drive Curves (`smoothstep` and `pulse`) matching `src/airframe.rs`
 */
export function ffSmoothstep(a: number, b: number, x: number): number {
  if (b === a) return x >= a ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function ffPulse(a: number, b: number, c: number, d: number, x: number): number {
  return ffSmoothstep(a, b, x) * (1 - ffSmoothstep(c, d, x));
}
