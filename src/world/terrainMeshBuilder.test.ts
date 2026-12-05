import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSkirtedTerrainBuffers, writeMatrix4TRS_Y } from './terrainMeshBuilder';
import {
  computeAirportReliefMask,
  flattenAirportRunwayElevation,
  smoothCoastalElevation,
} from './proceduralFallback';
import { localSceneToGeodetic } from '../core/geodesy';
import { getAirportByIcao } from '../core/airports';

test('buildSkirtedTerrainBuffers produces valid watertight buffers and unit normals', () => {
  const gridSize = 17;
  const tileW = 1000;
  const tileH = 1000;
  const heights = new Float32Array(gridSize * gridSize);

  for (let j = 0; j < gridSize; j++) {
    for (let i = 0; i < gridSize; i++) {
      heights[j * gridSize + i] = Math.sin(i * 0.4) * 45 + Math.cos(j * 0.35) * 35;
    }
  }

  const skirtDepth = 65.0;
  const bufs = buildSkirtedTerrainBuffers(tileW, tileH, gridSize, heights, skirtDepth);

  const expectedVerts = gridSize * gridSize + gridSize * 4;
  const expectedIndices = (gridSize - 1) * (gridSize - 1) * 6 + (gridSize - 1) * 6 * 4;

  assert.equal(bufs.positions.length, expectedVerts * 3);
  assert.equal(bufs.normals.length, expectedVerts * 3);
  assert.equal(bufs.uvs.length, expectedVerts * 2);
  assert.equal(bufs.indices.length, expectedIndices);

  for (let v = 0; v < expectedVerts; v++) {
    const nx = bufs.normals[v * 3];
    const ny = bufs.normals[v * 3 + 1];
    const nz = bufs.normals[v * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    assert.ok(Number.isFinite(len) && Math.abs(len - 1.0) < 1e-4, `Normal ${v} not unit: ${len}`);
    assert.ok(ny > 0, `Terrain normal ${v} must point upward (+Y)`);
  }

  // Verify north skirt vertex drops exactly skirtDepth below top north edge vertex
  const topNorthY = bufs.positions[0 * 3 + 1];
  const skirtNorthY = bufs.positions[gridSize * gridSize * 3 + 1];
  assert.ok(Math.abs(topNorthY - skirtNorthY - skirtDepth) < 1e-4);

  // Verify all indices are in bounds
  for (let k = 0; k < bufs.indices.length; k++) {
    assert.ok(bufs.indices[k] < expectedVerts);
  }
});

test('writeMatrix4TRS_Y packs valid column-major Y-rotation + scale + translation', () => {
  const arr = new Float32Array(32);
  writeMatrix4TRS_Y(arr, 1, 120, 45, -80, Math.PI * 0.5, 2, 3, 4);

  const o = 16;
  // Translation column (indices 12, 13, 14, 15)
  assert.equal(arr[o + 12], 120);
  assert.equal(arr[o + 13], 45);
  assert.equal(arr[o + 14], -80);
  assert.equal(arr[o + 15], 1);

  // Y scale stays pure
  assert.equal(arr[o + 5], 3);
  // cos(90) ~ 0, sin(90) ~ 1
  assert.ok(Math.abs(arr[o + 0]) < 1e-5);
  assert.ok(Math.abs(arr[o + 2] + 2) < 1e-5);
  assert.ok(Math.abs(arr[o + 8] - 4) < 1e-5);
});

test('LFLJ flattening keeps runway, apron, hangar, and 500m bootstrap corner flat', () => {
  const lflj = getAirportByIcao('LFLJ');
  assert.equal(flattenAirportRunwayElevation(lflj.lat, lflj.lon, 2350), lflj.elevationM);
  assert.equal(computeAirportReliefMask(lflj.lat, lflj.lon), 0);

  // Apron edge (~190m perpendicular to runway axis) stays completely flat
  const hdgRad = (lflj.runwayHeadingDeg * Math.PI) / 180;
  const apronGeo = localSceneToGeodetic(
    { x: Math.cos(hdgRad) * 190, y: 0, z: Math.sin(hdgRad) * 190 },
    { lat: lflj.lat, lon: lflj.lon, alt: 0 }
  );
  assert.equal(flattenAirportRunwayElevation(apronGeo.lat, apronGeo.lon, 2350), lflj.elevationM);
  assert.equal(computeAirportReliefMask(apronGeo.lat, apronGeo.lon), 0);

  // 500m grid corner (500, -500) diagonal from runway remains strictly flat when padPadM=900
  const coarseCornerGeo = localSceneToGeodetic(
    { x: 500, y: 0, z: -500 },
    { lat: lflj.lat, lon: lflj.lon, alt: 0 }
  );
  assert.equal(
    flattenAirportRunwayElevation(coarseCornerGeo.lat, coarseCornerGeo.lon, 2400, 900),
    lflj.elevationM
  );
  assert.equal(computeAirportReliefMask(coarseCornerGeo.lat, coarseCornerGeo.lon, 900), 0);
});

test('smoothCoastalElevation smoothly submerges sea level below -1.9m ocean without cliff jumps', () => {
  assert.ok(smoothCoastalElevation(0.0) < -1.95);
  assert.equal(smoothCoastalElevation(1.0), 1.0);
  // Check continuity around 0.08m (previously had a jagged -2.8m step jump)
  const diff = Math.abs(smoothCoastalElevation(0.09) - smoothCoastalElevation(0.07));
  assert.ok(diff < 0.15, `Coastal curve must be smooth near 0.08m, got step ${diff}`);
});
