/**
 * Fableflight Global OurAirports, Navaids (VOR/NDB/ILS) & ATC Frequencies Database.
 * Parses gzipped TSV databases lazily in browser or natively in Node tests.
 */

import { AirportDef } from '../core/airports';
import { gunzipBytes } from './ffacLoader';

const FT_TO_M = 0.3048;

export interface GlobalRunway {
  lengthM: number;
  widthM: number;
  paved: boolean;
  concrete: boolean;
  lighted: boolean;
  ident: [string, string];
  pos: [ [number, number] | null, [number, number] | null ];
  headingDeg: number;
}

export interface GlobalAirport {
  ident: string;
  iata: string;
  kind: 0 | 1 | 2; // 0 small, 1 medium, 2 large
  lat: number;
  lon: number;
  elevM: number;
  name: string;
  city: string;
  country: string;
  sched: boolean;
  rwys: GlobalRunway[];
}

export interface NavaidStation {
  kind: 'VOR' | 'NDB' | 'ILS';
  ident: string;
  name: string;
  freqKhz: number; // e.g. 114600 = 114.60 MHz for VOR; 377 for NDB; 0 for synthesized ILS
  lat: number;
  lon: number;
  elevM: number;
  dme: boolean;
  courseDeg?: number;
  thr?: [number, number];
}

export type AtcFreqKind =
  | 'ATIS'
  | 'AFIS'
  | 'DEL'
  | 'GND'
  | 'TWR'
  | 'CTAF'
  | 'UNIC'
  | 'APP'
  | 'DEP'
  | 'CTR';

export interface AtcFreqEntry {
  ident: string;
  kind: AtcFreqKind;
  mhz: number;
  description: string;
}

export interface GlobalWorldDb {
  airports: GlobalAirport[];
  byIdent: Map<string, GlobalAirport>;
  grid: Map<string, GlobalAirport[]>;
  navaids: NavaidStation[];
  frequenciesByIdent: Map<string, AtcFreqEntry[]>;
}

function classifySurface(s: string, kind: number, lenM: number, lighted: boolean): [boolean, boolean] {
  const u = s.toUpperCase();
  if (/^(CON|PEM|PCC)/.test(u)) return [true, true];
  if (/^(ASP|BIT|TAR|PAV|MAC|ASF|SEAL|HARD|COM|COP|B)/.test(u) || u === 'C' || u === 'A') {
    return [true, false];
  }
  if (/^(TURF|GR|GVL|EARTH|DIRT|SAND|SOIL|CLAY|SNOW|ICE|WATER|CORAL|LAT|G|S|D|T)/.test(u)) {
    return [false, false];
  }
  return [kind >= 1 || lighted || lenM > 1100, false];
}

export function runwayHeadingFromIdent(ident: string, fallback = 90): number {
  const m = ident.match(/^(\d{1,2})/);
  if (!m) return fallback;
  const n = parseInt(m[1], 10);
  if (n >= 1 && n <= 36) return (n * 10) % 360 || 360;
  return fallback;
}

export function parseAirportsTsv(text: string): {
  airports: GlobalAirport[];
  byIdent: Map<string, GlobalAirport>;
  grid: Map<string, GlobalAirport[]>;
} {
  const airports: GlobalAirport[] = [];
  const byIdent = new Map<string, GlobalAirport>();
  const grid = new Map<string, GlobalAirport[]>();

  const lines = text.split('\n');
  let cur: GlobalAirport | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const f = line.split('\t');
    if (f[0] === 'A' && f.length >= 11) {
      const lat = parseFloat(f[4]);
      const lon = parseFloat(f[5]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const elevFt = parseFloat(f[6]);
      const kind: 0 | 1 | 2 = f[3] === 'L' ? 2 : f[3] === 'M' ? 1 : 0;
      const apt: GlobalAirport = {
        ident: f[1].toUpperCase(),
        iata: f[2].toUpperCase(),
        kind,
        lat,
        lon,
        elevM: Number.isFinite(elevFt) ? elevFt * FT_TO_M : 0,
        name: f[7],
        city: f[8],
        country: f[9],
        sched: f[10] === '1',
        rwys: [],
      };
      airports.push(apt);
      cur = apt;
      byIdent.set(apt.ident, apt);
      if (apt.iata && !byIdent.has(apt.iata)) {
        byIdent.set(apt.iata, apt);
      }
      const key = `${Math.floor(lat)},${Math.floor(lon)}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(apt);
    } else if (f[0] === 'R' && f.length >= 13 && cur) {
      const lenFt = parseFloat(f[1]);
      const wFt = parseFloat(f[2]);
      const lighted = f[4] === '1';
      let lengthM = Number.isFinite(lenFt) ? lenFt * FT_TO_M : 900;
      const lat1 = parseFloat(f[6]);
      const lon1 = parseFloat(f[7]);
      const lat2 = parseFloat(f[10]);
      const lon2 = parseFloat(f[11]);
      const p1: [number, number] | null =
        Number.isFinite(lat1) && Number.isFinite(lon1) ? [lat1, lon1] : null;
      const p2: [number, number] | null =
        Number.isFinite(lat2) && Number.isFinite(lon2) ? [lat2, lon2] : null;

      let headingDeg = runwayHeadingFromIdent(f[5], 90);
      if (p1 && p2) {
        const dLatM = (p2[0] - p1[0]) * 111132;
        const dLonM = (p2[1] - p1[1]) * 111320 * Math.cos(((p1[0] + p2[0]) * 0.5 * Math.PI) / 180);
        const distM = Math.hypot(dLatM, dLonM);
        if (distM > 150) {
          headingDeg = ((Math.atan2(dLonM, dLatM) * 180) / Math.PI + 360) % 360;
          if (lengthM < 100 || Math.abs(distM - lengthM) > 0.3 * lengthM) {
            lengthM = distM;
          }
        }
      }

      const [paved, concrete] = classifySurface(f[3] || '', cur.kind, lengthM, lighted);
      const wM = Number.isFinite(wFt) ? wFt * FT_TO_M : 0;
      const widthM =
        wM >= 6 && wM <= 100
          ? wM
          : !paved
            ? 25
            : lengthM >= 2400
              ? 45
              : lengthM >= 1500
                ? 30
                : lengthM >= 900
                  ? 23
                  : 18;

      cur.rwys.push({
        lengthM: Math.max(250, lengthM),
        widthM,
        paved,
        concrete,
        lighted,
        ident: [(f[5] || '09').toUpperCase(), (f[9] || '27').toUpperCase()],
        pos: [p1, p2],
        headingDeg,
      });
    }
  }

  return { airports, byIdent, grid };
}

export function parseNavaidsTsv(text: string): NavaidStation[] {
  const out: NavaidStation[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    const f = l.split('\t');
    if (f.length < 9) continue;
    const freqKhz = parseInt(f[2], 10);
    const lat = parseFloat(f[3]);
    const lon = parseFloat(f[4]);
    const elevFt = parseFloat(f[5]);
    if (!Number.isFinite(freqKhz) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({
      kind: f[0] === 'V' ? 'VOR' : 'NDB',
      ident: f[1],
      name: f[7],
      freqKhz,
      lat,
      lon,
      elevM: Number.isFinite(elevFt) ? elevFt * FT_TO_M : 0,
      dme: f[6] === '1',
    });
  }
  return out;
}

export function parseFrequenciesTsv(text: string): Map<string, AtcFreqEntry[]> {
  const map = new Map<string, AtcFreqEntry[]>();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    const f = l.split('\t');
    if (f.length < 4) continue;
    const ident = f[0].toUpperCase();
    const kind = f[1].toUpperCase() as AtcFreqKind;
    const mhz = parseFloat(f[2]);
    if (!Number.isFinite(mhz)) continue;
    let list = map.get(ident);
    if (!list) {
      list = [];
      map.set(ident, list);
    }
    list.push({ ident, kind, mhz, description: f[3] || kind });
  }
  return map;
}

export function globalAirportToAirportDef(
  apt: GlobalAirport,
  runwayIdent?: string
): AirportDef {
  let rwy = apt.rwys[0];
  let headingDeg = rwy?.headingDeg ?? 90;

  if (runwayIdent && apt.rwys.length > 0) {
    const norm = runwayIdent.replace(/^0+/, '').toUpperCase();
    for (const r of apt.rwys) {
      if (r.ident[0].replace(/^0+/, '') === norm) {
        rwy = r;
        headingDeg = r.headingDeg;
        break;
      }
      if (r.ident[1].replace(/^0+/, '') === norm) {
        rwy = r;
        headingDeg = (r.headingDeg + 180) % 360;
        break;
      }
    }
  }

  let lat = apt.lat;
  let lon = apt.lon;
  if (rwy?.pos[0] && rwy?.pos[1]) {
    lat = (rwy.pos[0][0] + rwy.pos[1][0]) * 0.5;
    lon = (rwy.pos[0][1] + rwy.pos[1][1]) * 0.5;
  }

  const absLat = Math.abs(apt.lat);
  const biomeHint: AirportDef['biomeHint'] =
    apt.elevM > 900
      ? 'alpine'
      : apt.kind === 2
        ? 'urban'
        : absLat < 24
          ? 'tropical'
          : absLat < 35 && apt.lon > -10 && apt.lon < 65
            ? 'desert'
            : 'coastal';

  return {
    icao: apt.ident,
    name: apt.name,
    city: apt.city || apt.country,
    country: apt.country,
    lat,
    lon,
    elevationM: Math.max(1, Math.round(apt.elevM)),
    runwayHeadingDeg: Math.round(headingDeg),
    runwayLengthM: Math.round(rwy?.lengthM ?? 1400),
    runwayWidthM: Math.round(rwy?.widthM ?? 30),
    spawnAltAglM: 380,
    spawnSpeedKt: 132,
    biomeHint,
    regionTag: `OurAirports · ${apt.country || 'Global'}`,
  };
}

export function searchGlobalAirports(
  db: GlobalWorldDb,
  query: string,
  limit = 24
): GlobalAirport[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return db.airports.filter((a) => a.kind === 2 && a.sched).slice(0, limit);
  }
  const upper = q.toUpperCase();
  const exact = db.byIdent.get(upper);
  const res: GlobalAirport[] = [];
  if (exact) res.push(exact);

  for (let i = 0; i < db.airports.length && res.length < limit; i++) {
    const a = db.airports[i];
    if (a === exact) continue;
    if (
      a.ident.toLowerCase().includes(q) ||
      a.iata.toLowerCase().includes(q) ||
      a.city.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q)
    ) {
      res.push(a);
    }
  }
  res.sort((a, b) => {
    const aExact = a.ident === upper || a.iata === upper ? 2 : a.ident.startsWith(upper) ? 1 : 0;
    const bExact = b.ident === upper || b.iata === upper ? 2 : b.ident.startsWith(upper) ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return b.kind - a.kind;
  });
  return res.slice(0, limit);
}

export function findNearestGlobalAirports(
  db: GlobalWorldDb,
  lat: number,
  lon: number,
  radiusKm = 90,
  limit = 10
): Array<{ airport: GlobalAirport; distKm: number; bearingDeg: number }> {
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const dCellLat = Math.ceil(radiusKm / 111) + 1;
  const dCellLon = Math.min(180, Math.ceil(radiusKm / (111 * cosLat)) + 1);
  const cLat = Math.floor(lat);
  const cLon = Math.floor(lon);

  const hits: Array<{ airport: GlobalAirport; distKm: number; bearingDeg: number }> = [];
  for (let la = cLat - dCellLat; la <= cLat + dCellLat; la++) {
    for (let lo = cLon - dCellLon; lo <= cLon + dCellLon; lo++) {
      const bucket = db.grid.get(`${la},${lo}`);
      if (!bucket) continue;
      for (const a of bucket) {
        const dyKm = (a.lat - lat) * 111.132;
        const dxKm = (a.lon - lon) * 111.32 * cosLat;
        const distKm = Math.hypot(dxKm, dyKm);
        if (distKm <= radiusKm) {
          const bearingDeg = ((Math.atan2(dxKm, dyKm) * 180) / Math.PI + 360) % 360;
          hits.push({ airport: a, distKm, bearingDeg });
        }
      }
    }
  }
  hits.sort((a, b) => a.distKm - b.distKm);
  return hits.slice(0, limit);
}

export function findNearestNavaids(
  db: GlobalWorldDb,
  lat: number,
  lon: number,
  maxDistKm = 250,
  limit = 16
): Array<{ station: NavaidStation; distKm: number; bearingDeg: number }> {
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const out: Array<{ station: NavaidStation; distKm: number; bearingDeg: number }> = [];

  for (let i = 0; i < db.navaids.length; i++) {
    const s = db.navaids[i];
    if (Math.abs(s.lat - lat) > 3.2 || Math.abs(s.lon - lon) > 4.5) continue;
    const dyKm = (s.lat - lat) * 111.132;
    const dxKm = (s.lon - lon) * 111.32 * cosLat;
    const distKm = Math.hypot(dxKm, dyKm);
    if (distKm <= maxDistKm) {
      const bearingDeg = ((Math.atan2(dxKm, dyKm) * 180) / Math.PI + 360) % 360;
      out.push({ station: s, distKm, bearingDeg });
    }
  }

  // Synthesize ILS stations for nearby paved runways >= 1400m
  const nearbyApts = findNearestGlobalAirports(db, lat, lon, Math.min(120, maxDistKm), 10);
  for (const { airport } of nearbyApts) {
    if (airport.kind === 0) continue;
    for (const r of airport.rwys) {
      if (!r.paved || r.lengthM < 1300) continue;
      for (const endIdx of [0, 1] as const) {
        const courseDeg = endIdx === 0 ? r.headingDeg : (r.headingDeg + 180) % 360;
        const pos = r.pos[endIdx] ?? [airport.lat, airport.lon];
        const dyKm = (pos[0] - lat) * 111.132;
        const dxKm = (pos[1] - lon) * 111.32 * cosLat;
        const distKm = Math.hypot(dxKm, dyKm);
        const bearingDeg = ((Math.atan2(dxKm, dyKm) * 180) / Math.PI + 360) % 360;
        out.push({
          station: {
            kind: 'ILS',
            ident: r.ident[endIdx],
            name: airport.ident,
            freqKhz: 0,
            lat: pos[0],
            lon: pos[1],
            elevM: airport.elevM,
            dme: true,
            courseDeg,
            thr: pos,
          },
          distKm,
          bearingDeg,
        });
      }
    }
  }

  out.sort((a, b) => a.distKm - b.distKm);
  return out.slice(0, limit);
}

let cachedWorldDbPromise: Promise<GlobalWorldDb> | null = null;
export function loadGlobalWorldDb(): Promise<GlobalWorldDb> {
  if (!cachedWorldDbPromise) {
    cachedWorldDbPromise = (async () => {
      const [apGz, navGz, freqGz] = await Promise.all([
        fetch('/fableflight/airports.tsv.gz').then((r) => r.arrayBuffer()),
        fetch('/fableflight/navaids.tsv.gz').then((r) => r.arrayBuffer()),
        fetch('/fableflight/frequencies.tsv.gz').then((r) => r.arrayBuffer()),
      ]);
      const dec = new TextDecoder('utf-8');
      const [apRaw, navRaw, freqRaw] = await Promise.all([
        gunzipBytes(new Uint8Array(apGz)),
        gunzipBytes(new Uint8Array(navGz)),
        gunzipBytes(new Uint8Array(freqGz)),
      ]);
      const { airports, byIdent, grid } = parseAirportsTsv(dec.decode(apRaw));
      const navaids = parseNavaidsTsv(dec.decode(navRaw));
      const frequenciesByIdent = parseFrequenciesTsv(dec.decode(freqRaw));
      return { airports, byIdent, grid, navaids, frequenciesByIdent };
    })();
  }
  return cachedWorldDbPromise;
}
