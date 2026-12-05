import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialFlightState,
  stepFlightPhysics,
  computeLiftCoefficient,
  isaAirDensity,
  WeatherParams,
  ControlInputs,
} from './flightPhysics';

const CALM_WEATHER: WeatherParams = {
  utcHours: 13.5,
  cloudCoverage: 0.35,
  windSpeedKt: 0,
  windDirDeg: 270,
  turbulence: 0,
  rainIntensity: 0,
};

const NEUTRAL_INPUTS: ControlInputs = {
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttleDelta: 0,
  brakes: false,
  airbrake: false,
};

test('ISA air density decreases with altitude', () => {
  const seaLevel = isaAirDensity(0);
  const highAlt = isaAirDensity(10000);
  assert.ok(Math.abs(seaLevel - 1.225) < 0.01);
  assert.ok(highAlt < seaLevel * 0.4);
});

test('Lift coefficient increases with AoA and drops past stall angle', () => {
  const level = computeLiftCoefficient(2, 0, 16.5);
  const highAoa = computeLiftCoefficient(14, 0, 16.5);
  const stalled = computeLiftCoefficient(28, 0, 16.5);
  assert.equal(level.stalled, false);
  assert.ok(highAoa.cl > level.cl);
  assert.equal(stalled.stalled, true);
  assert.ok(stalled.cl < highAoa.cl);
});

test('Aircraft survives 5 seconds of trimmed flight without any user input', () => {
  let state = createInitialFlightState({ x: 0, y: 1200, z: 0 }, 90, 130, false);
  for (let i = 0; i < 300; i++) {
    state = stepFlightPhysics(state, NEUTRAL_INPUTS, CALM_WEATHER, 0, state.pos.y, 1 / 60);
  }
  assert.equal(state.crashed, false);
  assert.ok(state.iasKnots > 80);
  assert.ok(state.pos.x > 100); // Flying East (+X) at heading 90
  assert.ok(state.aglM > 500);
});

test('Rolling right changes heading clockwise over time', () => {
  let state = createInitialFlightState({ x: 0, y: 1500, z: 0 }, 0, 130, false);
  const rollRight: ControlInputs = { ...NEUTRAL_INPUTS, roll: 0.8 };
  for (let i = 0; i < 90; i++) {
    state = stepFlightPhysics(state, rollRight, CALM_WEATHER, 0, state.pos.y, 1 / 60);
  }
  assert.ok(state.rollDeg > 10);
  assert.ok(state.headingDeg > 2 && state.headingDeg < 180);
});

test('Braking on ground decelerates the aircraft smoothly', () => {
  let state = createInitialFlightState({ x: 0, y: 1.55, z: 0 }, 0, 45, true);
  const initialSpeed = state.iasKnots;
  const brakeInput: ControlInputs = { ...NEUTRAL_INPUTS, brakes: true };
  for (let i = 0; i < 120; i++) {
    state = stepFlightPhysics(state, brakeInput, CALM_WEATHER, 0, state.pos.y, 1 / 60);
  }
  assert.equal(state.crashed, false);
  assert.ok(state.iasKnots < initialSpeed - 15);
});

test('Aircraft touches down cleanly on runway without passing through or bouncing', () => {
  const runwayY = 2006.18;
  let state = createInitialFlightState({ x: 0, y: runwayY + 6.0, z: 0 }, 220, 72, false);
  state.gearDown = true;
  state.gearDeploy = 1;
  state.throttle = 0.05;
  state.vel.y = -2.8;

  for (let i = 0; i < 180; i++) {
    state = stepFlightPhysics(
      state,
      { ...NEUTRAL_INPUTS, brakes: i > 80 },
      CALM_WEATHER,
      runwayY,
      state.pos.y,
      1 / 60
    );
    assert.ok(state.pos.y >= runwayY + 1.54, `Aircraft sank below runway at step ${i}: ${state.pos.y}`);
  }
  assert.equal(state.crashed, false);
  assert.equal(state.onGround, true);
  assert.ok(Math.abs(state.pos.y - (runwayY + 1.55)) < 0.05);
});

test('Aircraft holds near-level flight at cruise speed without runaway self-climbing', () => {
  let state = createInitialFlightState({ x: 0, y: 1200, z: 0 }, 90, 135, false);
  for (let i = 0; i < 600; i++) {
    state = stepFlightPhysics(state, NEUTRAL_INPUTS, CALM_WEATHER, 0, state.pos.y, 1 / 60);
  }
  assert.equal(state.crashed, false);
  assert.ok(Math.abs(state.vsFpm) < 400, `Expected near-level VSI, got ${state.vsFpm} fpm`);
});

test('Stall triggers at low airspeed airborne and stays false in fast dive', () => {
  let slow = createInitialFlightState({ x: 0, y: 1500, z: 0 }, 0, 38, false);
  slow = stepFlightPhysics(slow, NEUTRAL_INPUTS, CALM_WEATHER, 0, slow.pos.y, 1 / 60);
  assert.equal(slow.stalled, true);

  let fast = createInitialFlightState({ x: 0, y: 1500, z: 0 }, 0, 145, false);
  fast = stepFlightPhysics(fast, NEUTRAL_INPUTS, CALM_WEATHER, 0, fast.pos.y, 1 / 60);
  assert.equal(fast.stalled, false);
});

