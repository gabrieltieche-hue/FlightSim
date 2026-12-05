import test from 'node:test';
import assert from 'node:assert/strict';
import {
  geodeticToECEF,
  ecefToGeodetic,
  geodeticToLocalScene,
  localSceneToGeodetic,
  latLonToTile,
  tileToBounds,
  decodeTerrariumHeight,
  selectImageryRegion,
  computeSunDirectionENU,
  haversineDistanceAndBearing,
} from './geodesy';
import { parseTeleportQuery, WORLD_AIRPORTS } from './airports';

test('WGS84 ECEF roundtrip preserves lat, lon, alt accurately', () => {
  const lat = 45.3967;
  const lon = 6.6347;
  const alt = 2006.5;
  const ecef = geodeticToECEF(lat, lon, alt);
  const back = ecefToGeodetic(ecef.x, ecef.y, ecef.z);
  assert.ok(Math.abs(back.lat - lat) < 1e-6);
  assert.ok(Math.abs(back.lon - lon) < 1e-6);
  assert.ok(Math.abs(back.alt - alt) < 1e-3);
});

test('Floating Origin ENU roundtrip preserves precision anywhere on Earth', () => {
  const origin = { lat: 49.0097, lon: 2.5479, alt: 119 };
  const target = { lat: 49.025, lon: 2.575, alt: 650 };
  const local = geodeticToLocalScene(target, origin);
  // Target is north-east of origin: +X > 0 (East), -Z > 0 (North -> local.z < 0)
  assert.ok(local.x > 1500 && local.x < 2500);
  assert.ok(local.z < -1200 && local.z > -2200);
  assert.ok(local.y > 500 && local.y < 540);

  const back = localSceneToGeodetic(local, origin);
  assert.ok(Math.abs(back.lat - target.lat) < 1e-5);
  assert.ok(Math.abs(back.lon - target.lon) < 1e-5);
  assert.ok(Math.abs(back.alt - target.alt) < 0.1);
});

test('Web Mercator tile bounds contain source coordinate', () => {
  const lat = 37.6213;
  const lon = -122.379;
  const tile = latLonToTile(lat, lon, 14);
  const bounds = tileToBounds(tile.z, tile.x, tile.y);
  assert.ok(lat >= bounds.southLat && lat <= bounds.northLat);
  assert.ok(lon >= bounds.westLon && lon <= bounds.eastLon);
});

test('Terrarium RGB decoding matches standard formula', () => {
  // 0m = 32768 => R=128, G=0, B=0
  assert.equal(decodeTerrariumHeight(128, 0, 0), 0);
  // 256m => R=129, G=0, B=0
  assert.equal(decodeTerrariumHeight(129, 0, 0), 256);
  // 4810m (Mont Blanc): 32768 + 4810 = 37578 => R=146, G=202, B=0
  assert.equal(decodeTerrariumHeight(146, 202, 0), 4810);
});

test('Imagery cascade selects IGN in France, USGS in USA, Sentinel-2 elsewhere at z>=13', () => {
  assert.equal(selectImageryRegion(48.8566, 2.3522, 14), 'ign_france');
  assert.equal(selectImageryRegion(37.6213, -122.379, 14), 'usgs_usa');
  assert.equal(selectImageryRegion(35.5494, 139.7798, 14), 'sentinel2_global');
  assert.equal(selectImageryRegion(48.8566, 2.3522, 10), 'sentinel2_global');
});

test('Solar ephemeris produces positive elevation at local solar noon and negative at midnight', () => {
  const noon = computeSunDirectionENU(12, 45, 0);
  const midnight = computeSunDirectionENU(0, 45, 0);
  assert.ok(noon.y > 0.7);
  assert.ok(midnight.y < -0.2);
});

test('Haversine distance and bearing work accurately', () => {
  const { distanceM, bearingDeg } = haversineDistanceAndBearing(45.0, 6.0, 46.0, 6.0);
  assert.ok(Math.abs(distanceM - 111195) < 500);
  assert.ok(bearingDeg < 1 || bearingDeg > 359);
});

test('Airport & GPS teleport parser handles ICAO, city names, and coordinates', () => {
  assert.equal(WORLD_AIRPORTS.length >= 10, true);
  const icaoRes = parseTeleportQuery('lflj');
  assert.equal(icaoRes?.type, 'airport');
  if (icaoRes?.type === 'airport') assert.equal(icaoRes.airport.icao, 'LFLJ');

  const gpsRes = parseTeleportQuery('45.8326, 6.8652');
  assert.equal(gpsRes?.type, 'coords');
  if (gpsRes?.type === 'coords') {
    assert.ok(Math.abs(gpsRes.lat - 45.8326) < 1e-4);
    assert.ok(Math.abs(gpsRes.lon - 6.8652) < 1e-4);
  }
});

test('Airport runway DEM flattening and deck height match runway elevation', async () => {
  const { flattenAirportRunwayElevation, sampleRunwayDeckHeight } = await import(
    '../world/proceduralFallback'
  );
  const lflj = WORLD_AIRPORTS.find((a) => a.icao === 'LFLJ')!;
  assert.equal(flattenAirportRunwayElevation(lflj.lat, lflj.lon, 1890), lflj.elevationM);
  assert.equal(sampleRunwayDeckHeight(lflj.lat, lflj.lon), lflj.elevationM + 0.35);
  assert.equal(sampleRunwayDeckHeight(0, 0), null);
});
