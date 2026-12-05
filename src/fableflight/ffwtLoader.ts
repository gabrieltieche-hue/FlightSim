/**
 * Pure Fableflight "FFWT" v1 Global OSM Wind Turbine Database Decoder & Spatial Query.
 */

import { gunzipBytes } from './ffacLoader';

export interface WindTurbineSite {
  index: number;
  lat: number;
  lon: number;
  hubHeightM: number;
  rotorDiameterM: number;
}

export interface WindTurbineDb {
  cells: Map<string, { start: number; count: number; latCell: number; lonCell: number }>;
  rawRecs: Uint8Array;
  cellLat: Int16Array;
  cellLon: Int16Array;
  totalCount: number;
}

export function parseFfwtBuffer(raw: Uint8Array): WindTurbineDb {
  const magic = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
  if (magic !== 'FFWT') {
    throw new Error(`Invalid FFWT magic: ${magic}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = view.getUint32(4, true);
  if (version !== 1) {
    throw new Error(`Unsupported FFWT version: ${version}`);
  }
  const cellCount = view.getUint32(8, true);
  const bodyStart = 12 + cellCount * 8;
  const totalCount = Math.floor((raw.byteLength - bodyStart) / 6);

  const cells = new Map<string, { start: number; count: number; latCell: number; lonCell: number }>();
  const cellLat = new Int16Array(totalCount);
  const cellLon = new Int16Array(totalCount);

  let start = 0;
  for (let k = 0; k < cellCount; k++) {
    const p = 12 + k * 8;
    const la = view.getInt16(p, true);
    const lo = view.getInt16(p + 2, true);
    const c = view.getUint32(p + 4, true);
    cells.set(`${la},${lo}`, { start, count: c, latCell: la, lonCell: lo });
    for (let i = 0; i < c && start + i < totalCount; i++) {
      cellLat[start + i] = la;
      cellLon[start + i] = lo;
    }
    start += c;
  }

  return {
    cells,
    rawRecs: raw.subarray(bodyStart),
    cellLat,
    cellLon,
    totalCount,
  };
}

export function queryTurbinesNear(
  db: WindTurbineDb,
  lat: number,
  lon: number,
  radiusKm = 24,
  maxResults = 160
): WindTurbineSite[] {
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const dlat = radiusKm / 111.0;
  const dlon = radiusKm / (111.0 * cosLat);
  const minLa = Math.floor(lat - dlat);
  const maxLa = Math.floor(lat + dlat);
  const minLo = Math.floor(lon - dlon);
  const maxLo = Math.floor(lon + dlon);

  const view = new DataView(db.rawRecs.buffer, db.rawRecs.byteOffset, db.rawRecs.byteLength);
  const r2 = radiusKm * radiusKm;
  const out: Array<{ dist2: number; site: WindTurbineSite }> = [];

  for (let la = minLa; la <= maxLa; la++) {
    for (let lo = minLo; lo <= maxLo; lo++) {
      const cell = db.cells.get(`${la},${lo}`);
      if (!cell) continue;
      for (let i = 0; i < cell.count; i++) {
        const idx = cell.start + i;
        const off = idx * 6;
        const dLatFrac = view.getUint16(off, true) / 65536.0;
        const dLonFrac = view.getUint16(off + 2, true) / 65536.0;
        const tLat = la + dLatFrac;
        const tLon = lo + dLonFrac;
        const dyKm = (tLat - lat) * 111.0;
        const dxKm = (tLon - lon) * 111.0 * cosLat;
        const d2 = dxKm * dxKm + dyKm * dyKm;
        if (d2 <= r2) {
          out.push({
            dist2: d2,
            site: {
              index: idx,
              lat: tLat,
              lon: tLon,
              hubHeightM: db.rawRecs[off + 4] || 90,
              rotorDiameterM: db.rawRecs[off + 5] || 110,
            },
          });
        }
      }
    }
  }

  out.sort((a, b) => a.dist2 - b.dist2);
  return out.slice(0, maxResults).map((e) => e.site);
}

let cachedTurbineDbPromise: Promise<WindTurbineDb> | null = null;
export function loadWindTurbineDb(): Promise<WindTurbineDb> {
  if (!cachedTurbineDbPromise) {
    cachedTurbineDbPromise = (async () => {
      const resp = await fetch('/fableflight/wind_turbines.bin.gz');
      if (!resp.ok) throw new Error(`wind_turbines fetch failed: ${resp.status}`);
      const gz = new Uint8Array(await resp.arrayBuffer());
      const raw = await gunzipBytes(gz);
      return parseFfwtBuffer(raw);
    })();
  }
  return cachedTurbineDbPromise;
}
