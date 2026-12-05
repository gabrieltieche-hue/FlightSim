/**
 * Shared EBAW (Antwerp) Exclusion Mask Registry
 * Prevents generic OpenFreeMap OSM buildings and trees from overlapping
 * Fableflight's 3,954 handcrafted Blender airport instances (`pack.bin.gz`).
 */

import { DEG2RAD } from '../core/geodesy';

export interface LatLonPoly {
  pts: Array<[number, number]>; // [lat, lon]
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

// Conservative default EBAW perimeter active immediately before pack.bin.gz finishes loading
const DEFAULT_EBAW_POLY: LatLonPoly = {
  pts: [
    [51.1955, 4.4435],
    [51.1965, 4.4775],
    [51.1838, 4.4775],
    [51.1835, 4.4435],
  ],
  minLat: 51.1835,
  maxLat: 51.1965,
  minLon: 4.4435,
  maxLon: 4.4775,
};

let ebawPolygons: LatLonPoly[] = [DEFAULT_EBAW_POLY];
let ebawMasksVersion = 1;

export function setEbawExclusionPolygonsFromPack(
  baseLat: number,
  baseLon: number,
  masks: Array<Array<[number, number]>>
): void {
  const cosLat = Math.max(0.2, Math.cos(baseLat * DEG2RAD));
  const converted: LatLonPoly[] = [DEFAULT_EBAW_POLY];

  for (const poly of masks) {
    if (!poly || poly.length < 3) continue;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < poly.length; i++) {
      const eastM = poly[i][0];
      const northM = poly[i][1];
      const lat = baseLat + northM / 111132.0;
      const lon = baseLon + eastM / (111320.0 * cosLat);
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      pts.push([lat, lon]);
    }
    converted.push({ pts, minLat, maxLat, minLon, maxLon });
  }

  ebawPolygons = converted;
  ebawMasksVersion++;
}

export function setEbawExclusionPolygonsRaw(polys: LatLonPoly[]): void {
  ebawPolygons = polys.length > 0 ? polys : [DEFAULT_EBAW_POLY];
  ebawMasksVersion++;
}

export function getEbawExclusionPolygons(): LatLonPoly[] {
  return ebawPolygons;
}

export function getEbawMasksVersion(): number {
  return ebawMasksVersion;
}

function pointInRing(lat: number, lon: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0];
    const xi = ring[i][1];
    const yj = ring[j][0];
    const xj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInEbawExclusion(lat: number, lon: number): boolean {
  if (lat < 51.17 || lat > 51.21 || lon < 4.42 || lon > 4.50) {
    return false;
  }
  for (let p = 0; p < ebawPolygons.length; p++) {
    const poly = ebawPolygons[p];
    if (lat < poly.minLat || lat > poly.maxLat || lon < poly.minLon || lon > poly.maxLon) {
      continue;
    }
    if (pointInRing(lat, lon, poly.pts)) return true;
  }
  return false;
}
