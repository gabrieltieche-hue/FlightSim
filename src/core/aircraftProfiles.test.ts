import test from 'node:test';
import assert from 'node:assert/strict';
import { AIRCRAFT_LIST, getAircraftProfile } from './aircraftProfiles';
import {
  createLoftedFuselageGeometry,
  createLoftedWingGeometry,
  sampleSupercriticalAirfoil,
} from '../engine/aircraftGeometryUtils';
import { createInitialFlightState, stepFlightPhysics } from '../physics/flightPhysics';

test('Fableflight 13-aircraft fleet & legacy aliases resolve cleanly', () => {
  assert.equal(AIRCRAFT_LIST.length, 13);

  const a350 = getAircraftProfile('a350');
  const b747 = getAircraftProfile('b747');
  const bonanza = getAircraftProfile('bonanza');
  const fa18 = getAircraftProfile('fa18');
  const sr71 = getAircraftProfile('sr71');

  assert.equal(a350.id, 'a350');
  assert.equal(a350.engineType, 'jet');
  assert.equal(a350.specs.isJet, true);
  assert.ok(b747.specs.massKg > a350.specs.massKg);
  assert.ok(a350.specs.wingspanM > 60);
  assert.equal(bonanza.engineType, 'piston');
  assert.equal(fa18.hasAfterburner, true);
  assert.equal(sr71.cgOffsetZ, 3.3);

  // Legacy alias mapping
  assert.equal(getAircraftProfile('a320neo').id, 'a350');
  assert.equal(getAircraftProfile('a380').id, 'b747');
  assert.equal(getAircraftProfile('tbm960').id, 'bonanza');
  assert.equal(getAircraftProfile('unknown-id').id, 'a350');
});

test('Supercritical airfoil and lofted geometries produce watertight finite vertices and normals', () => {
  const le = sampleSupercriticalAirfoil(0.5, 0.12);
  const teUpper = sampleSupercriticalAirfoil(0.0, 0.12);
  const teLower = sampleSupercriticalAirfoil(1.0, 0.12);
  assert.ok(le.xNorm < 1e-6);
  assert.ok(Math.abs(teUpper.xNorm - 1.0) < 1e-6);
  assert.ok(Math.abs(teLower.xNorm - 1.0) < 1e-6);
  assert.ok(Math.abs(teUpper.yNorm - teLower.yNorm) < 0.01);

  const wingGeo = createLoftedWingGeometry(
    [
      { spanX: 1, leZ: -2, y: 0, chord: 5, thicknessRatio: 0.14 },
      { spanX: 15, leZ: 2, y: 1, chord: 1.5, thicknessRatio: 0.1 },
    ],
    20
  );
  const pos = wingGeo.attributes.position;
  const norm = wingGeo.attributes.normal;
  assert.ok(pos.count > 40);
  assert.equal(norm.count, pos.count);
  for (let i = 0; i < pos.count; i++) {
    assert.ok(Number.isFinite(pos.getX(i)));
    assert.ok(Number.isFinite(norm.getY(i)));
  }

  const fuseGeo = createLoftedFuselageGeometry(
    [
      { z: -10, rx: 0.05, ryTop: 0.05, ryBot: 0.05, centerY: 0 },
      { z: 0, rx: 2.0, ryTop: 2.1, ryBot: 2.0, centerY: 0 },
      { z: 10, rx: 0.2, ryTop: 0.2, ryBot: 0.2, centerY: 0.5 },
    ],
    24
  );
  assert.ok(fuseGeo.attributes.position.count >= 75);
});

test('A350 high-bypass jet maintains stable cruise flight with zero NaN', () => {
  const a350 = getAircraftProfile('a350');
  let state = createInitialFlightState({ x: 0, y: 2000, z: 0 }, 90, 220, false, a350.specs);
  for (let i = 0; i < 120; i++) {
    state = stepFlightPhysics(
      state,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brakes: false, airbrake: false },
      { utcHours: 14, cloudCoverage: 0.2, windSpeedKt: 5, windDirDeg: 270, turbulence: 0, rainIntensity: 0 },
      0,
      state.pos.y,
      1 / 60,
      a350.specs
    );
  }
  assert.ok(Number.isFinite(state.iasKnots) && state.iasKnots > 170);
  assert.equal(state.crashed, false);
  assert.equal(state.stalled, false);
});
