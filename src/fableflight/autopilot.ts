/**
 * Fableflight Autopilot Controller & Radio Navigation (VOR / ILS / GPS)
 * Faithful port of `autopilot.rs`: Roll/Heading/NAV/APR/GPS lateral modes,
 * Pitch/ALT/VS/GS vertical modes, Autothrottle, Flight Director bars, and pilot override disconnect.
 */

import { DEG2RAD, haversineDistanceAndBearing } from '../core/geodesy';
import { FlightState } from '../physics/flightPhysics';
import { NavaidStation } from './worldDb';

export type ApLatMode = 'roll' | 'hdg' | 'nav' | 'apr' | 'gps';
export type ApVertMode = 'pitch' | 'alt' | 'vs' | 'gs';

export interface AutopilotState {
  on: boolean;
  lat: ApLatMode;
  vert: ApVertMode;
  hdgBugDeg: number;
  altTargetFt: number;
  vsTargetFpm: number;
  at: boolean;
  spdTargetKt: number;
  obsDeg: number;
  gpsTargetIcao: string | null;
  gpsTrackDeg: number;
  navCap: boolean;
  gsCap: boolean;
  altCap: boolean;
  fdPitchDeg: number;
  fdRollDeg: number;
  disconnectReason: string | null;
}

export interface NavRadioReading {
  station: NavaidStation | null;
  distNm: number;
  bearingDeg: number;
  radialDeg: number;
  cdiDots: number; // -2.5 .. +2.5 (positive = needle right = steer right)
  gsDots: number; // -2.5 .. +2.5 (positive = glideslope above = fly up)
  toFlag: 'TO' | 'FROM' | 'OFF';
  isIls: boolean;
}

export interface AutopilotOutput {
  pitchCmd: number | null;
  rollCmd: number | null;
  throttleCmd: number | null;
  engaged: boolean;
  disconnectReason: string | null;
}

export function wrapAngle180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

export function createAutopilotState(
  initialHdgDeg = 270,
  initialAltFt = 3000,
  initialSpdKt = 160
): AutopilotState {
  return {
    on: false,
    lat: 'hdg',
    vert: 'alt',
    hdgBugDeg: ((Math.round(initialHdgDeg) % 360) + 360) % 360,
    altTargetFt: Math.round(initialAltFt / 100) * 100,
    vsTargetFpm: 0,
    at: false,
    spdTargetKt: Math.round(initialSpdKt),
    obsDeg: ((Math.round(initialHdgDeg) % 360) + 360) % 360,
    gpsTargetIcao: null,
    gpsTrackDeg: initialHdgDeg,
    navCap: false,
    gsCap: false,
    altCap: false,
    fdPitchDeg: 0,
    fdRollDeg: 0,
    disconnectReason: null,
  };
}

export function computeNavReading(
  lat: number,
  lon: number,
  altFt: number,
  obsDeg: number,
  station: NavaidStation | null
): NavRadioReading {
  if (!station) {
    return {
      station: null,
      distNm: 0,
      bearingDeg: 0,
      radialDeg: 0,
      cdiDots: 0,
      gsDots: 0,
      toFlag: 'OFF',
      isIls: false,
    };
  }

  const { distanceM, bearingDeg } = haversineDistanceAndBearing(lat, lon, station.lat, station.lon);
  const distNm = distanceM / 1852.0;
  const radialDeg = (bearingDeg + 180) % 360;
  const isIls = station.kind === 'ILS';
  const refCourse = isIls && station.courseDeg !== undefined ? station.courseDeg : obsDeg;

  const errDeg = wrapAngle180(bearingDeg - refCourse);
  const fullScaleDeg = isIls ? 2.5 : 10.0;
  const cdiDots = Math.max(-2.5, Math.min(2.5, (errDeg / fullScaleDeg) * 2.5));

  let gsDots = 0;
  if (isIls && distanceM > 80) {
    const thrElevFt = station.elevM * 3.28084 + 50;
    const altAboveThrM = (altFt - thrElevFt) * 0.3048;
    const gsAngleDeg = (Math.atan2(altAboveThrM, distanceM) * 180) / Math.PI;
    // 3.0° glideslope; full scale = ±0.7° -> 2.5 dots
    const gsErr = 3.0 - gsAngleDeg;
    gsDots = Math.max(-2.5, Math.min(2.5, (gsErr / 0.7) * 2.5));
  }

  const toFromAngle = Math.abs(wrapAngle180(bearingDeg - refCourse));
  const toFlag: 'TO' | 'FROM' | 'OFF' =
    distNm > 160 ? 'OFF' : toFromAngle <= 90 ? 'TO' : 'FROM';

  return {
    station,
    distNm,
    bearingDeg,
    radialDeg,
    cdiDots,
    gsDots,
    toFlag,
    isIls,
  };
}

export function stepAutopilot(
  ap: AutopilotState,
  state: FlightState,
  altFt: number,
  nav: NavRadioReading,
  dt: number,
  pilotStickPitch: number,
  pilotStickRoll: number,
  approachSpeedKt = 140
): AutopilotOutput {
  if (!ap.on) {
    return {
      pitchCmd: null,
      rollCmd: null,
      throttleCmd: null,
      engaged: false,
      disconnectReason: ap.disconnectReason,
    };
  }

  // Safety disconnect checks
  if (state.onGround) {
    ap.on = false;
    ap.disconnectReason = 'AU SOL';
    return { pitchCmd: null, rollCmd: null, throttleCmd: null, engaged: false, disconnectReason: 'AU SOL' };
  }
  if (state.stalled) {
    ap.on = false;
    ap.disconnectReason = 'DÉCROCHAGE';
    return { pitchCmd: null, rollCmd: null, throttleCmd: null, engaged: false, disconnectReason: 'DÉCROCHAGE' };
  }
  if (Math.abs(state.rollDeg) > 62 || Math.abs(state.pitchDeg) > 38) {
    ap.on = false;
    ap.disconnectReason = 'ASSIETTE INHABITUELLE';
    return {
      pitchCmd: null,
      rollCmd: null,
      throttleCmd: null,
      engaged: false,
      disconnectReason: 'ASSIETTE INHABITUELLE',
    };
  }
  if (Math.abs(pilotStickPitch) > 0.42 || Math.abs(pilotStickRoll) > 0.42) {
    ap.on = false;
    ap.disconnectReason = 'REPRISE MANUELLE';
    return {
      pitchCmd: null,
      rollCmd: null,
      throttleCmd: null,
      engaged: false,
      disconnectReason: 'REPRISE MANUELLE',
    };
  }

  // 1. Lateral Guidance -> Target Bank Angle (max 25 deg)
  let desiredHdg = ap.hdgBugDeg;
  if (ap.lat === 'gps' && ap.gpsTargetIcao) {
    desiredHdg = ap.gpsTrackDeg;
  } else if ((ap.lat === 'nav' || ap.lat === 'apr') && nav.station && nav.toFlag !== 'OFF') {
    const course =
      nav.isIls && nav.station.courseDeg !== undefined ? nav.station.courseDeg : ap.obsDeg;
    const interceptGain = nav.isIls ? 14.0 : 9.0;
    const intercept = Math.max(-42, Math.min(42, nav.cdiDots * interceptGain));
    if (Math.abs(nav.cdiDots) < 1.2) ap.navCap = true;
    desiredHdg = ((course + intercept) % 360 + 360) % 360;
  }

  let targetRollDeg = 0;
  if (ap.lat === 'roll') {
    targetRollDeg = 0;
  } else {
    const hdgErr = wrapAngle180(desiredHdg - state.headingDeg);
    targetRollDeg = Math.max(-25, Math.min(25, hdgErr * 1.15));
  }

  const rollErr = targetRollDeg - state.rollDeg;
  const rollRateDamp = -state.angVel.z * 0.45; // note sign aligns to counter roll rate
  const rollCmd = Math.max(-0.85, Math.min(0.85, rollErr * 0.045 + rollRateDamp * 0.15));

  // 2. Vertical Guidance -> Target Vertical Speed & Pitch
  let targetVsFpm = ap.vsTargetFpm;
  if (ap.vert === 'gs' && nav.station && nav.isIls && nav.distNm < 22) {
    if (Math.abs(nav.gsDots) < 0.85) ap.gsCap = true;
    const refVs = -state.tasKnots * 101.268 * Math.sin(3.0 * DEG2RAD);
    targetVsFpm = Math.max(-1800, Math.min(500, refVs + nav.gsDots * 340));
  } else if (ap.vert === 'alt' || ap.altCap) {
    const altErrFt = ap.altTargetFt - altFt;
    if (Math.abs(altErrFt) < 120) ap.altCap = true;
    targetVsFpm = Math.max(-2200, Math.min(2200, altErrFt * 2.4));
  } else if (ap.vert === 'pitch') {
    targetVsFpm = 0;
  }

  const vsErrFpm = targetVsFpm - state.vsFpm;
  // Blend altitude hold / VS pitch target with speed protection
  const baseTrimPitch = state.iasKnots < approachSpeedKt * 0.92 ? -1.5 : 2.2;
  const targetPitchDeg =
    ap.vert === 'pitch'
      ? Math.max(-12, Math.min(18, state.pitchDeg))
      : Math.max(-14, Math.min(16, baseTrimPitch + vsErrFpm * 0.0042));

  const pitchErr = targetPitchDeg - state.pitchDeg;
  const pitchCmd = Math.max(-0.75, Math.min(0.75, pitchErr * 0.075 - state.angVel.x * 0.38));

  ap.fdPitchDeg = targetPitchDeg;
  ap.fdRollDeg = targetRollDeg;

  // 3. Autothrottle
  let throttleCmd: number | null = null;
  if (ap.at) {
    const spdErrKt = ap.spdTargetKt - state.iasKnots;
    const nextThr = state.throttle + (spdErrKt * 0.012) * Math.min(1, dt * 4);
    throttleCmd = Math.max(0.05, Math.min(1.0, nextThr));
  }

  return {
    pitchCmd,
    rollCmd,
    throttleCmd,
    engaged: true,
    disconnectReason: null,
  };
}
