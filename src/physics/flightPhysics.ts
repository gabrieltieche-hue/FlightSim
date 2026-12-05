/**
 * Pure 6-DoF Rigid-Body Aerodynamics Engine (Extended for Fableflight Fleet)
 * Supports Jets, Afterburners, Thrust Reversers, Turboprops, Piston Singles,
 * Fly-by-wire G limiters, Compressibility Wave Drag, and Starship Vertical Boost.
 */

import { DEG2RAD, RAD2DEG, Vec3Tuple } from '../core/geodesy';

export interface WeatherParams {
  utcHours: number; // [0..24)
  cloudCoverage: number; // [0..1]
  windSpeedKt: number; // [0..60]
  windDirDeg: number; // [0..360] (direction wind blows FROM)
  turbulence: number; // [0..1]
  rainIntensity: number; // [0..1]
}

export interface ControlInputs {
  pitch: number; // [-1..1] (+1 = pull nose up, -1 = push nose down)
  roll: number; // [-1..1] (+1 = bank right, -1 = bank left)
  yaw: number; // [-1..1] (+1 = yaw right, -1 = yaw left)
  throttleDelta: number; // [-1..1]
  throttleDirect?: number; // optional direct [0..1]
  flapsNotchDelta?: number; // -1, 0, +1
  toggleGear?: boolean;
  brakes: boolean;
  airbrake: boolean;
  afterburner?: boolean;
  reverser?: boolean;
  canopyOpen?: boolean;
  parkingBrake?: boolean;
}

export interface AircraftSpecs {
  massKg: number;
  fuelKg?: number;
  wingAreaM2: number;
  wingspanM: number;
  aspectRatio: number;
  oswaldEff: number;
  cd0: number;
  maxThrustN: number;
  afterburnerBoost?: number;
  reverseFactor?: number;
  gearHeightM: number;
  stallAoaDeg: number;
  gLimit?: number;
  fbwG?: number;
  mcrit?: number;
  isJet?: boolean;
}

export const DEFAULT_AIRCRAFT_SPECS: AircraftSpecs = {
  massKg: 3200,
  wingAreaM2: 18.5,
  wingspanM: 12.8,
  aspectRatio: 8.85,
  oswaldEff: 0.82,
  cd0: 0.031,
  maxThrustN: 13400,
  gearHeightM: 1.55,
  stallAoaDeg: 15.8,
};

export interface QuatTuple {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface FlightState {
  pos: Vec3Tuple;
  vel: Vec3Tuple;
  quat: QuatTuple;
  angVel: Vec3Tuple;
  throttle: number;
  flapsIndex: number;
  flapsDeploy: number;
  slatsDeploy: number;
  gearDown: boolean;
  gearDeploy: number;
  brakes: number;
  parkingBrake: boolean;
  airbrake: number;
  afterburner: number;
  reverser: number;
  canopy: number;
  rpm: number;
  propAngle: number;
  wheelAngle: number;
  steerRad: number;
  fuelRemainingKg: number;
  // Telemetry derived
  iasKnots: number;
  tasKnots: number;
  mach: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  vsFpm: number;
  aoaDeg: number;
  sideslipDeg: number;
  gForce: number;
  aglM: number;
  onGround: boolean;
  stalled: boolean;
  crashed: boolean;
  gearCompressNose: number;
  gearCompressL: number;
  gearCompressR: number;
  distanceFlownM: number;
  maxAltM: number;
  flightTimeSec: number;
}

export interface GroundContactSample {
  centerY: number;
  noseY: number;
  leftY: number;
  rightY: number;
  wheelbaseM: number;
  trackM: number;
  ridgeLiftMs?: number;
  terrainTurbulence?: number;
}

export const FLAPS_ANGLES_DEG = [0, 10, 25, 40];

export function quatFromHeadingPitchRoll(
  headingDeg: number,
  pitchDeg: number,
  rollDeg: number
): QuatTuple {
  const yaw = -headingDeg * DEG2RAD;
  const pitch = pitchDeg * DEG2RAD;
  const roll = -rollDeg * DEG2RAD;

  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);

  return {
    x: cy * sp * cr + sy * cp * sr,
    y: sy * cp * cr - cy * sp * sr,
    z: cy * cp * sr - sy * sp * cr,
    w: cy * cp * cr + sy * sp * sr,
  };
}

export function rotateVecByQuat(v: Vec3Tuple, q: QuatTuple): Vec3Tuple {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

export function rotateVecByInvQuat(v: Vec3Tuple, q: QuatTuple): Vec3Tuple {
  return rotateVecByQuat(v, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
}

export function normalizeQuat(q: QuatTuple): QuatTuple {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export function createInitialFlightState(
  pos: Vec3Tuple,
  headingDeg: number,
  speedKnots: number,
  onGround = false,
  specs: AircraftSpecs = DEFAULT_AIRCRAFT_SPECS
): FlightState {
  const speedMs = speedKnots * 0.514444;
  const pitchDeg = onGround ? 0.0 : 2.2;
  const quat = quatFromHeadingPitchRoll(headingDeg, pitchDeg, 0);
  const forward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, quat);

  return {
    pos: { ...pos },
    vel: {
      x: forward.x * speedMs,
      y: onGround ? 0 : forward.y * speedMs,
      z: forward.z * speedMs,
    },
    quat,
    angVel: { x: 0, y: 0, z: 0 },
    throttle: onGround ? 0.0 : 0.68,
    flapsIndex: onGround ? 1 : 0,
    flapsDeploy: onGround ? 1 / 3 : 0,
    slatsDeploy: onGround ? 1 / 3 : 0,
    gearDown: onGround,
    gearDeploy: onGround ? 1 : 0,
    brakes: 0,
    parkingBrake: onGround,
    airbrake: 0,
    afterburner: 0,
    reverser: 0,
    canopy: 0,
    rpm: onGround ? 0.25 : 0.78,
    propAngle: 0,
    wheelAngle: 0,
    steerRad: 0,
    fuelRemainingKg: specs.fuelKg ?? specs.massKg * 0.3,
    iasKnots: speedKnots,
    tasKnots: speedKnots,
    mach: speedMs / 340.29,
    headingDeg,
    pitchDeg,
    rollDeg: 0,
    vsFpm: 0,
    aoaDeg: pitchDeg,
    sideslipDeg: 0,
    gForce: 1.0,
    aglM: onGround ? specs.gearHeightM : pos.y,
    onGround,
    stalled: false,
    crashed: false,
    gearCompressNose: onGround ? 0.35 : 0,
    gearCompressL: onGround ? 0.35 : 0,
    gearCompressR: onGround ? 0.35 : 0,
    distanceFlownM: 0,
    maxAltM: pos.y,
    flightTimeSec: 0,
  };
}

export function isaAirDensity(altM: number): number {
  const h = Math.max(-500, Math.min(45000, altM));
  if (h <= 11000) {
    return 1.225 * Math.pow(Math.max(0.05, 1.0 - 2.25577e-5 * h), 4.25588);
  }
  const rho11 = 0.363918;
  return rho11 * Math.exp(-(h - 11000) / 6341.62);
}

export function isaSpeedOfSound(altM: number): number {
  const h = Math.max(0, Math.min(20000, altM));
  const tempK = h < 11000 ? 288.15 - 0.0065 * h : 216.65;
  return 20.0468 * Math.sqrt(tempK);
}

export function computeLiftCoefficient(
  aoaDeg: number,
  flapsDeploy: number,
  stallAoaDeg = 16.5
): { cl: number; stalled: boolean } {
  const cl0 = 0.28 + flapsDeploy * 0.62;
  const clSlope = 0.095;
  const effectiveStall = stallAoaDeg - flapsDeploy * 1.5;

  if (Math.abs(aoaDeg) <= effectiveStall) {
    return { cl: cl0 + clSlope * aoaDeg, stalled: false };
  }

  const sign = aoaDeg >= 0 ? 1 : -1;
  const excess = Math.abs(aoaDeg) - effectiveStall;
  const peakCl = cl0 + clSlope * effectiveStall * sign;
  const stallDecay = Math.exp(-excess * 0.11);
  const flatPlateCl = 1.15 * Math.sin(2.0 * aoaDeg * DEG2RAD);
  const cl = peakCl * stallDecay + flatPlateCl * (1.0 - stallDecay);
  return { cl, stalled: Math.abs(aoaDeg) > effectiveStall + 1.0 };
}

export function stepFlightPhysics(
  state: FlightState,
  inputs: ControlInputs,
  weather: WeatherParams,
  groundElevationM: number,
  absoluteAltitudeM: number,
  rawDt: number,
  specs: AircraftSpecs = DEFAULT_AIRCRAFT_SPECS,
  groundSample?: GroundContactSample
): FlightState {
  if (state.crashed) return state;

  const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

  const next: FlightState = {
    ...state,
    pos: { ...state.pos },
    vel: { ...state.vel },
    quat: { ...state.quat },
    angVel: { ...state.angVel },
  };

  if (inputs.throttleDirect !== undefined) {
    next.throttle = Math.max(0, Math.min(1, inputs.throttleDirect));
  } else if (inputs.throttleDelta !== 0) {
    next.throttle = Math.max(0, Math.min(1, next.throttle + inputs.throttleDelta * 0.6 * dt));
  }
  if (inputs.parkingBrake !== undefined) {
    next.parkingBrake = inputs.parkingBrake;
  } else if (next.onGround && next.throttle > 0.22 && next.parkingBrake) {
    next.parkingBrake = false;
  }

  if (inputs.flapsNotchDelta) {
    next.flapsIndex = Math.max(0, Math.min(3, next.flapsIndex + inputs.flapsNotchDelta));
  }
  const targetFlaps = next.flapsIndex / 3.0;
  next.flapsDeploy += (targetFlaps - next.flapsDeploy) * Math.min(1, 3.5 * dt);
  next.slatsDeploy += ((next.flapsIndex > 0 ? Math.min(1, targetFlaps * 1.4) : 0) - next.slatsDeploy) * Math.min(1, 4.0 * dt);

  if (inputs.toggleGear) {
    next.gearDown = !next.gearDown;
  }
  const targetGear = next.gearDown ? 1.0 : 0.0;
  next.gearDeploy += (targetGear - next.gearDeploy) * Math.min(1, 2.2 * dt);

  next.brakes = inputs.brakes || (next.onGround && next.parkingBrake) ? 1.0 : 0.0;
  next.airbrake += ((inputs.airbrake ? 1.0 : 0.0) - next.airbrake) * Math.min(1, 5.0 * dt);

  const abWanted = inputs.afterburner && (specs.afterburnerBoost ?? 1) > 1.02 && next.throttle > 0.72;
  next.afterburner += ((abWanted ? 1.0 : 0.0) - next.afterburner) * Math.min(1, 3.8 * dt);

  const revWanted = Boolean(inputs.reverser) && (specs.reverseFactor ?? 0) > 0.05 && next.onGround;
  next.reverser += ((revWanted ? 1.0 : 0.0) - next.reverser) * Math.min(1, 2.5 * dt);

  if (inputs.canopyOpen !== undefined) {
    next.canopy += ((inputs.canopyOpen ? 1.0 : 0.0) - next.canopy) * Math.min(1, 1.5 * dt);
  }

  // RPM & spin
  const targetRpm = 0.22 + next.throttle * 0.78;
  next.rpm += (targetRpm - next.rpm) * Math.min(1, 2.8 * dt);
  next.propAngle = (next.propAngle + (18.0 + next.rpm * 95.0) * dt) % (Math.PI * 200);
  next.steerRad += ((-inputs.yaw * 0.75) - next.steerRad) * Math.min(1, 7.0 * dt);

  // Atmosphere & Wind
  const rho = isaAirDensity(absoluteAltitudeM);
  const sos = isaSpeedOfSound(absoluteAltitudeM);
  const windMs = weather.windSpeedKt * 0.514444;
  const windToRad = (weather.windDirDeg + 180.0) * DEG2RAD;
  const windX = Math.sin(windToRad) * windMs;
  const windZ = -Math.cos(windToRad) * windMs;

  const t = state.flightTimeSec;
  const ridgeLiftMs = state.onGround ? 0 : (groundSample?.ridgeLiftMs ?? 0);
  const terrainTurb = state.onGround ? 0 : (groundSample?.terrainTurbulence ?? 0);
  const turbScale = state.onGround
    ? 0
    : (weather.turbulence * (0.35 + 0.025 * weather.windSpeedKt)) + terrainTurb;
  const gustX = turbScale * 1.6 * (Math.sin(t * 0.65) + 0.4 * Math.cos(t * 1.25));
  const gustY = turbScale * 1.2 * (Math.sin(t * 0.8 + 1.1) + 0.35 * Math.sin(t * 1.45));
  const gustZ = turbScale * 1.6 * (Math.cos(t * 0.72 + 2.4) + 0.4 * Math.sin(t * 1.15));

  const airVelENU: Vec3Tuple = {
    x: next.vel.x - (windX + gustX),
    y: next.vel.y - (gustY + ridgeLiftMs),
    z: next.vel.z - (windZ + gustZ),
  };

  const vBody = rotateVecByInvQuat(airVelENU, next.quat);
  const forwardSpeed = -vBody.z;
  const tas = Math.hypot(vBody.x, vBody.y, vBody.z);
  const mach = tas / sos;
  const dynPressure = 0.5 * rho * tas * tas;

  const aoaRad = tas > 3.0 ? Math.atan2(-vBody.y, Math.max(2.5, Math.abs(forwardSpeed))) : 0;
  const aoaDeg = aoaRad * RAD2DEG;
  const sideslipRad = tas > 3.0 ? Math.asin(Math.max(-1, Math.min(1, vBody.x / tas))) : 0;
  const sideslipDeg = sideslipRad * RAD2DEG;

  const aglM = next.pos.y - groundElevationM;
  const hOverB = Math.max(0.05, aglM / specs.wingspanM);
  const groundEffect = hOverB < 1.0 ? 1.0 + 0.24 * (1.0 - hOverB) : 1.0;

  const { cl: rawCl, stalled: aoaStalled } = computeLiftCoefficient(
    aoaDeg,
    next.flapsDeploy,
    specs.stallAoaDeg
  );
  const cl = rawCl * groundEffect;
  const inducedFactor = 1.0 / (Math.PI * specs.aspectRatio * specs.oswaldEff);
  const cdGear = next.gearDeploy * 0.022;
  const cdFlaps = next.flapsDeploy * 0.045;
  const cdAirbrake = next.airbrake * 0.068;
  const mcrit = specs.mcrit ?? 0.85;
  const cdWave = mach > mcrit ? 0.045 * Math.pow(mach - mcrit, 2) : 0;
  const cd = specs.cd0 + cdGear + cdFlaps + cdAirbrake + cdWave + cl * cl * inducedFactor;

  const liftMag = dynPressure * specs.wingAreaM2 * cl;
  const dragMag = dynPressure * specs.wingAreaM2 * cd;
  const sideForceMag = -dynPressure * specs.wingAreaM2 * 0.55 * sideslipRad;

  const thrustFactor = Math.pow(Math.max(0, (next.rpm - 0.16) / 0.84), 1.35);
  const abScale = 1.0 + next.afterburner * ((specs.afterburnerBoost ?? 1.0) - 1.0);
  const revScale = 1.0 - next.reverser * (1.0 + (specs.reverseFactor ?? 0.3));
  const speedLapse = specs.isJet
    ? Math.max(0.58, 1.04 - tas * 0.00045)
    : Math.min(1.18, 48.0 / Math.max(40.0, tas));

  const thrustN =
    specs.maxThrustN * thrustFactor * abScale * revScale * speedLapse * Math.pow(rho / 1.225, 0.55);

  let forceBodyX = sideForceMag;
  let forceBodyY = liftMag;
  let forceBodyZ = -thrustN;

  if (tas > 0.5) {
    forceBodyX -= dragMag * (vBody.x / tas);
    forceBodyY -= dragMag * (vBody.y / tas);
    forceBodyZ -= dragMag * (vBody.z / tas);
  }

  const aeroForceENU = rotateVecByQuat(
    { x: forceBodyX, y: forceBodyY, z: forceBodyZ },
    next.quat
  );

  const gravityForceY = -specs.massKg * 9.80665;
  let totalForceX = aeroForceENU.x;
  let totalForceY = aeroForceENU.y + gravityForceY;
  let totalForceZ = aeroForceENU.z;

  const bodyUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, next.quat);
  const bodyRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, next.quat);
  const bodyForward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, next.quat);

  const pitchRad = Math.asin(Math.max(-1, Math.min(1, bodyForward.y)));
  const pitchDeg = pitchRad * RAD2DEG;
  const rollRad = Math.atan2(-bodyRight.y, bodyUp.y);
  const rollDeg = rollRad * RAD2DEG;
  const headingDeg = ((Math.atan2(bodyForward.x, -bodyForward.z) * RAD2DEG) + 360.0) % 360.0;

  const wheelHeight = next.gearDown ? specs.gearHeightM : 0.72;
  let effectiveGroundY = groundElevationM;
  let targetGroundPitchRad = 0;
  let targetGroundRollRad = 0;
  if (groundSample) {
    const mainMidY = 0.5 * (groundSample.leftY + groundSample.rightY);
    const wheelbase = Math.max(2.0, groundSample.wheelbaseM);
    const track = Math.max(1.5, groundSample.trackM);
    const triCenterY = groundSample.noseY * 0.4 + mainMidY * 0.6;
    effectiveGroundY = Math.max(groundSample.centerY, triCenterY);
    targetGroundPitchRad = Math.max(
      -0.38,
      Math.min(0.38, Math.atan2(groundSample.noseY - mainMidY, wheelbase))
    );
    targetGroundRollRad = Math.max(
      -0.35,
      Math.min(0.35, Math.atan2(groundSample.leftY - groundSample.rightY, track))
    );
  }

  let onGround = false;
  let impactCompression = 0;
  if (next.pos.y - effectiveGroundY <= wheelHeight + 0.08 && next.vel.y <= 1.5) {
    const impactSink = -next.vel.y;
    if (
      (next.gearDown && impactSink > 18.5) ||
      (!next.gearDown && impactSink > 13.5) ||
      Math.abs(rollDeg) > 68.0 ||
      pitchDeg < -38.0
    ) {
      next.crashed = true;
      next.vel = { x: 0, y: 0, z: 0 };
      next.angVel = { x: 0, y: 0, z: 0 };
      next.pos.y = effectiveGroundY + 0.72;
      return next;
    }

    onGround = true;
    impactCompression = Math.min(0.65, Math.max(0, impactSink * 0.08));
    next.pos.y = effectiveGroundY + wheelHeight;
    if (next.vel.y < 0) next.vel.y = 0;

    const weightOnWheels = Math.max(0, -totalForceY);
    if (totalForceY < 0) totalForceY = 0;

    // Slope gravity along runway grade
    if (groundSample && Math.abs(targetGroundPitchRad) > 0.005) {
      const slopeAccel = -9.80665 * Math.sin(targetGroundPitchRad);
      totalForceX += bodyForward.x * specs.massKg * slopeAccel * 0.35;
      totalForceZ += bodyForward.z * specs.massKg * slopeAccel * 0.35;
    }

    const groundSpeed = Math.hypot(next.vel.x, next.vel.z);
    if (groundSpeed > 0.05) {
      next.wheelAngle = (next.wheelAngle + groundSpeed * dt * 2.1) % (Math.PI * 200);
      const baseRolling = next.gearDown ? 0.02 : 0.14;
      const frictionCoeff = baseRolling + next.brakes * 0.52;
      const frictionForce = Math.min(
        (groundSpeed * specs.massKg) / dt,
        weightOnWheels * frictionCoeff
      );
      totalForceX -= (next.vel.x / groundSpeed) * frictionForce;
      totalForceZ -= (next.vel.z / groundSpeed) * frictionForce;
    } else if (next.throttle < 0.15 && Math.abs(targetGroundPitchRad) < 0.03) {
      next.vel.x = 0;
      next.vel.z = 0;
    }
  }

  const accX = totalForceX / specs.massKg;
  const accY = totalForceY / specs.massKg;
  const accZ = totalForceZ / specs.massKg;

  next.vel.x += accX * dt;
  next.vel.y += accY * dt;
  next.vel.z += accZ * dt;

  const prevX = next.pos.x;
  const prevZ = next.pos.z;
  next.pos.x += next.vel.x * dt;
  next.pos.y += next.vel.y * dt;
  next.pos.z += next.vel.z * dt;

  if (next.pos.y < effectiveGroundY + wheelHeight && !next.crashed) {
    next.pos.y = effectiveGroundY + wheelHeight;
    if (next.vel.y < 0) next.vel.y = 0;
    onGround = true;
  }

  const controlAuthority = Math.min(1.0, Math.max(0.18, dynPressure / 2200.0));
  const fbwLimitScale = specs.fbwG && Math.abs(liftMag / (specs.massKg * 9.80665)) > specs.fbwG ? 0.25 : 1.0;
  const targetPitchRate = inputs.pitch * 1.15 * controlAuthority * fbwLimitScale;
  const targetRollRate = -inputs.roll * 1.95 * controlAuthority;
  const targetYawRate = -inputs.yaw * 0.75 * controlAuthority;

  const cl0 = 0.28 + next.flapsDeploy * 0.62;
  const clNeeded1G = (specs.massKg * 9.80665) / Math.max(120, dynPressure * specs.wingAreaM2 * groundEffect);
  const trimAoaDeg = Math.max(-2.5, Math.min(9.5, (clNeeded1G - cl0) / 0.095));
  const fpPitchAssist =
    inputs.pitch === 0 && !onGround && !aoaStalled && Math.abs(rollDeg) < 35
      ? -(next.vel.y / Math.max(28, tas)) * 0.16 * controlAuthority
      : 0;
  const pitchStab = -(aoaDeg - trimAoaDeg) * 0.032 * controlAuthority + fpPitchAssist;
  const yawWeathervane = -sideslipRad * 1.4 * controlAuthority;
  const bankTurnCoupling = -Math.sin(rollRad) * 0.22 * controlAuthority;
  const gentleRollAssist = inputs.roll === 0 && !onGround ? rollRad * 0.16 : 0;

  const turbTorque = turbScale * 0.025;
  const turbP = turbTorque * Math.sin(t * 0.9);
  const turbR = turbTorque * Math.cos(t * 0.75);

  const desiredP = targetPitchRate + pitchStab + turbP;
  const desiredQ = targetYawRate + yawWeathervane + bankTurnCoupling;
  const desiredR = targetRollRate + gentleRollAssist + turbR;

  const dampRate = 5.5;
  next.angVel.x += (desiredP - next.angVel.x) * Math.min(1, dampRate * dt);
  next.angVel.y += (desiredQ - next.angVel.y) * Math.min(1, dampRate * dt);
  next.angVel.z += (desiredR - next.angVel.z) * Math.min(1, 6.5 * dt);

  if (onGround) {
    const groundSpd = Math.hypot(next.vel.x, next.vel.z);
    const steerAuthority = Math.min(1.0, groundSpd / 12.0);
    next.angVel.y = (-inputs.yaw * 0.65 - inputs.roll * 0.35) * steerAuthority;
    next.angVel.z += (rollRad - targetGroundRollRad) * 6.0 * dt;
    if (inputs.pitch === 0) {
      next.angVel.x +=
        ((targetGroundPitchRad - pitchRad) * 2.8 - next.angVel.x * 0.5) * Math.min(1, 5.5 * dt);
    }
    const relPitchDeg = (pitchRad - targetGroundPitchRad) * RAD2DEG;
    if (relPitchDeg < -1.5 && next.angVel.x < 0) next.angVel.x = 0;
    if (relPitchDeg > 13.5 && next.angVel.x > 0) next.angVel.x = 0;
  }

  const wx = next.angVel.x;
  const wy = next.angVel.y;
  const wz = next.angVel.z;
  const q = next.quat;
  const dq = {
    x: 0.5 * (q.w * wx + q.y * wz - q.z * wy),
    y: 0.5 * (q.w * wy - q.x * wz + q.z * wx),
    z: 0.5 * (q.w * wz + q.x * wy - q.y * wx),
    w: 0.5 * (-q.x * wx - q.y * wy - q.z * wz),
  };
  next.quat = normalizeQuat({
    x: q.x + dq.x * dt,
    y: q.y + dq.y * dt,
    z: q.z + dq.z * dt,
    w: q.w + dq.w * dt,
  });

  const tasKnots = tas * 1.94384;
  const iasKnots = tasKnots * Math.sqrt(rho / 1.225);
  const gForce = (liftMag / (specs.massKg * 9.80665)) * (onGround ? 0 : 1) + (onGround ? 1 : 0);

  const stallSpeedKt = 52 - next.flapsDeploy * 10;
  const highAoaStall = aoaStalled && aoaDeg > 0 && tas > 12.0;
  const negAoaStall = aoaDeg < -17.5 && tas > 16.0;
  const lowSpeedStall = iasKnots < stallSpeedKt && !(pitchDeg < -25 && next.vel.y < -15);
  const takingOff = aglM < 6.0 && next.throttle > 0.45;
  const isStalled = !onGround && !takingOff && (highAoaStall || negAoaStall || lowSpeedStall);

  next.tasKnots = tasKnots;
  next.iasKnots = iasKnots;
  next.mach = mach;
  next.headingDeg = headingDeg;
  next.pitchDeg = pitchDeg;
  next.rollDeg = rollDeg;
  next.vsFpm = next.vel.y * 196.85;
  next.aoaDeg = aoaDeg;
  next.sideslipDeg = sideslipDeg;
  next.gForce = Math.max(-3.0, Math.min(10.0, gForce));
  next.aglM = Math.max(0, next.pos.y - effectiveGroundY);
  next.onGround = onGround;
  next.stalled = isStalled;

  // Per-strut oleo-pneumatic shock compression [0..1]
  let targetCompNose = 0;
  let targetCompL = 0;
  let targetCompR = 0;
  if (onGround && next.gearDown) {
    const relPitch = pitchRad - targetGroundPitchRad;
    const relRoll = rollRad - targetGroundRollRad;
    const baseLoad = Math.max(0.12, Math.min(0.85, 0.36 * (1 - liftMag / Math.max(1, specs.massKg * 9.80665)) + impactCompression));
    targetCompNose = Math.max(0, Math.min(1, baseLoad - relPitch * 2.2 + next.brakes * 0.22));
    targetCompL = Math.max(0, Math.min(1, baseLoad + relPitch * 1.4 - relRoll * 2.6));
    targetCompR = Math.max(0, Math.min(1, baseLoad + relPitch * 1.4 + relRoll * 2.6));
  }
  const oleoRate = Math.min(1, dt * 14);
  next.gearCompressNose += (targetCompNose - next.gearCompressNose) * oleoRate;
  next.gearCompressL += (targetCompL - next.gearCompressL) * oleoRate;
  next.gearCompressR += (targetCompR - next.gearCompressR) * oleoRate;

  next.distanceFlownM += Math.hypot(next.pos.x - prevX, next.pos.z - prevZ);
  next.maxAltM = Math.max(next.maxAltM, absoluteAltitudeM);
  next.flightTimeSec += dt;

  // Approximate fuel burn
  next.fuelRemainingKg = Math.max(
    0,
    next.fuelRemainingKg - (0.15 + next.rpm * 0.9 + next.afterburner * 1.6) * dt
  );

  return next;
}
