/**
 * WGS84 Planetary Geodesy, Floating Origin ENU Frame, Web Mercator Tile Math,
 * Terrarium Elevation Decoding, and Solar Ephemeris.
 * Pure deterministic math — zero DOM/Three.js runtime dependencies.
 */

export const WGS84_A = 6378137.0; // Semi-major axis (m)
export const WGS84_F = 1.0 / 298.257223563; // Flattening
export const WGS84_E2 = WGS84_F * (2.0 - WGS84_F); // Eccentricity squared
export const EARTH_CIRCUMFERENCE = 2.0 * Math.PI * WGS84_A;

export const DEG2RAD = Math.PI / 180.0;
export const RAD2DEG = 180.0 / Math.PI;

export interface GeoCoord {
  lat: number; // degrees [-85.0511, 85.0511]
  lon: number; // degrees [-180, 180]
  alt: number; // meters above WGS84 ellipsoid / MSL
}

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface TileBounds {
  westLon: number;
  eastLon: number;
  southLat: number;
  northLat: number;
  centerLat: number;
  centerLon: number;
}

/**
 * Convert geodetic coordinates (deg, deg, m) to Earth-Centered Earth-Fixed (ECEF, meters).
 */
export function geodeticToECEF(latDeg: number, lonDeg: number, altM: number): Vec3Tuple {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  const N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
  return {
    x: (N + altM) * cosLat * cosLon,
    y: (N + altM) * cosLat * sinLon,
    z: (N * (1.0 - WGS84_E2) + altM) * sinLat,
  };
}

/**
 * Convert ECEF (meters) back to Geodetic (deg, deg, m) via Bowring's iterative method.
 */
export function ecefToGeodetic(x: number, y: number, z: number): GeoCoord {
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  let lat = Math.atan2(z, p * (1.0 - WGS84_E2));

  for (let i = 0; i < 4; i++) {
    const sinLat = Math.sin(lat);
    const N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
    lat = Math.atan2(z + WGS84_E2 * N * sinLat, p);
  }

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
  const alt = Math.abs(cosLat) > 1e-8 ? p / cosLat - N : Math.abs(z) - N * (1.0 - WGS84_E2);

  return {
    lat: lat * RAD2DEG,
    lon: wrapLon(lon * RAD2DEG),
    alt,
  };
}

export function wrapLon(lonDeg: number): number {
  let lon = ((lonDeg + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
  if (lon === -180.0 && lonDeg > 0) lon = 180.0;
  return lon;
}

export function clampLat(latDeg: number): number {
  return Math.max(-85.05112878, Math.min(85.05112878, latDeg));
}

/**
 * Convert Geodetic (lat, lon, alt) to local Three.js Floating-Origin ENU coordinates:
 * +X = East, +Y = Up, +Z = South (-North).
 * Includes Earth curvature drop-off (-d^2 / 2R) for realistic horizon curvature!
 */
export function geodeticToLocalScene(
  target: GeoCoord,
  origin: GeoCoord
): Vec3Tuple {
  const oEcef = geodeticToECEF(origin.lat, origin.lon, 0);
  const tEcef = geodeticToECEF(target.lat, target.lon, target.alt);

  const dx = tEcef.x - oEcef.x;
  const dy = tEcef.y - oEcef.y;
  const dz = tEcef.z - oEcef.z;

  const lat0 = origin.lat * DEG2RAD;
  const lon0 = origin.lon * DEG2RAD;
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);

  // Standard ENU projection
  const east = -sinLon * dx + cosLon * dy;
  const north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
  const up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz - origin.alt;

  // Three.js scene convention: +X = East, +Y = Up, +Z = South (-North)
  return { x: east, y: up, z: -north };
}

/**
 * Convert local Three.js scene coordinates (+X=East, +Y=Up, +Z=South) back to WGS84 Geodetic.
 */
export function localSceneToGeodetic(
  pos: Vec3Tuple,
  origin: GeoCoord
): GeoCoord {
  const east = pos.x;
  const up = pos.y + origin.alt;
  const north = -pos.z;

  const oEcef = geodeticToECEF(origin.lat, origin.lon, 0);
  const lat0 = origin.lat * DEG2RAD;
  const lon0 = origin.lon * DEG2RAD;
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);

  const dx = -sinLon * east - sinLat * cosLon * north + cosLat * cosLon * up;
  const dy = cosLon * east - sinLat * sinLon * north + cosLat * sinLon * up;
  const dz = cosLat * north + sinLat * up;

  return ecefToGeodetic(oEcef.x + dx, oEcef.y + dy, oEcef.z + dz);
}

/**
 * Web Mercator tile indices for a given (lat, lon, z).
 */
export function latLonToTile(latDeg: number, lonDeg: number, z: number): TileCoord {
  const n = Math.pow(2, z);
  const latClamped = clampLat(latDeg);
  const x = Math.floor(((wrapLon(lonDeg) + 180.0) / 360.0) * n);
  const latRad = latClamped * DEG2RAD;
  const y = Math.floor(
    ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n
  );
  return {
    z,
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

/**
 * Exact geographic bounds (WGS84 degrees) of a Web Mercator tile (z, x, y).
 */
export function tileToBounds(z: number, x: number, y: number): TileBounds {
  const n = Math.pow(2, z);
  const westLon = (x / n) * 360.0 - 180.0;
  const eastLon = ((x + 1) / n) * 360.0 - 180.0;

  const northRad = Math.atan(Math.sinh(Math.PI * (1.0 - (2.0 * y) / n)));
  const southRad = Math.atan(Math.sinh(Math.PI * (1.0 - (2.0 * (y + 1)) / n)));
  const northLat = northRad * RAD2DEG;
  const southLat = southRad * RAD2DEG;

  return {
    westLon,
    eastLon,
    southLat,
    northLat,
    centerLat: (northLat + southLat) * 0.5,
    centerLon: (westLon + eastLon) * 0.5,
  };
}

/**
 * Approximate ground width in meters of a Web Mercator tile at latitude `latDeg`.
 */
export function tileGroundSizeMeters(z: number, latDeg: number): number {
  const n = Math.pow(2, z);
  return (EARTH_CIRCUMFERENCE * Math.cos(clampLat(latDeg) * DEG2RAD)) / n;
}

/**
 * Decode Mapzen/Mapbox Terrarium RGB pixel into elevation in meters.
 * Formula: (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumHeight(r: number, g: number, b: number): number {
  return r * 256.0 + g + b / 256.0 - 32768.0;
}

/**
 * Determine imagery provider cascade for a given geographic tile center.
 */
export type ImageryRegion = 'ign_france' | 'usgs_usa' | 'sentinel2_global';

export function selectImageryRegion(latDeg: number, lonDeg: number, z: number): ImageryRegion {
  if (z >= 13) {
    // Metropolitan France + Corsica (excluding Belgium/Luxembourg north-east border)
    const inBelgiumCorner = latDeg > 49.45 && lonDeg > 2.55 && lonDeg < 6.45;
    if (
      !inBelgiumCorner &&
      latDeg >= 41.2 &&
      latDeg <= 51.09 &&
      lonDeg >= -5.2 &&
      lonDeg <= 9.6
    ) {
      return 'ign_france';
    }
    // Contiguous USA
    if (latDeg >= 24.5 && latDeg <= 49.5 && lonDeg >= -125.0 && lonDeg <= -66.5) {
      return 'usgs_usa';
    }
  }
  return 'sentinel2_global';
}

/**
 * Compute sun direction vector in local scene ENU (+X=East, +Y=Up, +Z=South)
 * for a given UTC hour [0..24) and observer (lat, lon) on a representative day of year.
 */
export function computeSunDirectionENU(
  utcHours: number,
  latDeg: number,
  lonDeg: number,
  dayOfYear = 172 // Summer solstice default for crisp shadows & long daylight
): Vec3Tuple {
  const decl = 23.44 * DEG2RAD * Math.sin(((2.0 * Math.PI) / 365.0) * (dayOfYear - 81));
  const solarTimeHours = (((utcHours + lonDeg / 15.0) % 24.0) + 24.0) % 24.0;
  const hourAngle = (solarTimeHours - 12.0) * 15.0 * DEG2RAD;
  const lat = latDeg * DEG2RAD;

  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));

  const cosAlt = Math.cos(alt);
  let east = 0;
  let north = 0;
  if (Math.abs(cosAlt) > 1e-5) {
    east = -Math.cos(decl) * Math.sin(hourAngle);
    north = Math.cos(lat) * Math.sin(decl) - Math.sin(lat) * Math.cos(decl) * Math.cos(hourAngle);
    const lenHoriz = Math.hypot(east, north) || 1;
    east = (east / lenHoriz) * cosAlt;
    north = (north / lenHoriz) * cosAlt;
  }

  return {
    x: east,
    y: sinAlt,
    z: -north, // +Z = South
  };
}

/**
 * Great-circle Haversine distance in meters & initial true bearing in degrees [0, 360).
 */
export function haversineDistanceAndBearing(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number
): { distanceM: number; bearingDeg: number } {
  const lat1 = lat1Deg * DEG2RAD;
  const lat2 = lat2Deg * DEG2RAD;
  const dLat = (lat2Deg - lat1Deg) * DEG2RAD;
  const dLon = (lon2Deg - lon1Deg) * DEG2RAD;

  const a =
    Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon * 0.5) * Math.sin(dLon * 0.5);
  const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
  const distanceM = WGS84_A * c;

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const bearingDeg = ((Math.atan2(y, x) * RAD2DEG) + 360.0) % 360.0;

  return { distanceM, bearingDeg };
}
