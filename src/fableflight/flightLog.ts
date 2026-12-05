/**
 * Fableflight Touchdown Tracker, Landing Grade Scoring & Persistent Pilot Logbook
 * Exact port of `Grade::of(sinkFpm, bounces)` and `rate()` from Fableflight (`flight_log.rs`).
 */

import { DEG2RAD } from '../core/geodesy';
import { AircraftId } from '../core/aircraftProfiles';
import { AirportDef } from '../core/airports';
import { FlightState } from '../physics/flightPhysics';

export type LandingGrade = 0 | 1 | 2 | 3 | 4;

export interface LandingGradeInfo {
  grade: LandingGrade;
  labelFr: string;
  labelEn: string;
  color: string;
}

export const LANDING_GRADES: Record<LandingGrade, LandingGradeInfo> = {
  0: { grade: 0, labelFr: 'Beurre (Butter)', labelEn: 'Butter', color: '#22c55e' },
  1: { grade: 1, labelFr: 'Doux', labelEn: 'Smooth', color: '#38bdf8' },
  2: { grade: 2, labelFr: 'Ferme', labelEn: 'Firm', color: '#f59e0b' },
  3: { grade: 3, labelFr: 'Dur', labelEn: 'Hard', color: '#f97316' },
  4: { grade: 4, labelFr: 'Très dur', labelEn: 'Very Hard', color: '#ef4444' },
};

export interface LandingRecord {
  id: string;
  airportIcao: string;
  runwayIdent: string;
  aircraftId: AircraftId | 'custom';
  sinkFpm: number;
  maxG: number;
  bankDeg: number;
  crabDeg: number;
  offCentreM: number;
  pastThresholdM: number;
  runwayWidthM: number;
  bounces: number;
  grade: LandingGrade;
  score: number;
  dateIso: string;
  flightTimeSec: number;
  distanceKm: number;
}

export function gradeLanding(sinkFpm: number, bounces: number): LandingGrade {
  const absSink = Math.abs(sinkFpm);
  const base =
    absSink <= 60 ? 0 : absSink <= 180 ? 1 : absSink <= 360 ? 2 : absSink <= 600 ? 3 : 4;
  return Math.min(4, base + Math.max(0, bounces)) as LandingGrade;
}

export function rateLanding(params: {
  sinkFpm: number;
  bounces: number;
  bankDeg: number;
  crabDeg: number;
  offCentreM: number;
  pastThresholdM: number;
  runwayWidthM: number;
}): number {
  const sink = Math.abs(params.sinkFpm);
  const penSink = Math.min(60, Math.max(0, ((sink - 60) / 540) * 50));
  const penBounces = Math.max(0, params.bounces) * 12;
  const penBank = Math.min(10, Math.max(0, Math.abs(params.bankDeg) - 2) * 2);
  const penCrab = Math.min(10, Math.max(0, Math.abs(params.crabDeg) - 3) * 1.5);
  const halfW = Math.max(5, params.runwayWidthM * 0.5);
  const penCenter = Math.min(15, (Math.abs(params.offCentreM) / halfW) * 15);
  const penShort = params.pastThresholdM < 0 ? 20 : 0;

  return Math.max(
    0,
    Math.min(100, Math.round(100 - penSink - penBounces - penBank - penCrab - penCenter - penShort))
  );
}

export function computeRunwayTouchdownOffset(
  lat: number,
  lon: number,
  airport: AirportDef
): { offCentreM: number; pastThresholdM: number } {
  const dNorthM = (lat - airport.lat) * 111132.0;
  const dEastM = (lon - airport.lon) * 111320.0 * Math.cos(airport.lat * DEG2RAD);
  const hdgRad = airport.runwayHeadingDeg * DEG2RAD;
  const fwdX = Math.sin(hdgRad);
  const fwdZ = Math.cos(hdgRad);

  const alongFromCenterM = dEastM * fwdX + dNorthM * fwdZ;
  const acrossM = dEastM * fwdZ - dNorthM * fwdX;
  // Runway threshold is -runwayLengthM / 2 from center
  const pastThresholdM = alongFromCenterM + airport.runwayLengthM * 0.5;
  return {
    offCentreM: acrossM,
    pastThresholdM,
  };
}

export class FlightTracker {
  private wasOnGround = true;
  private hasBeenAirborne = false;
  private airborneTimeSec = 0;
  private settleTimerSec = 0;
  private firstContactLat = 0;
  private firstContactLon = 0;
  private peakSinkFpm = 0;
  private peakG = 1;
  private contactBankDeg = 0;
  private contactCrabDeg = 0;
  private bounces = 0;
  private pendingSettle = false;

  public reset(startedOnGround: boolean): void {
    this.wasOnGround = startedOnGround;
    this.hasBeenAirborne = !startedOnGround;
    this.airborneTimeSec = startedOnGround ? 0 : 4.0;
    this.settleTimerSec = 0;
    this.peakSinkFpm = 0;
    this.peakG = 1;
    this.contactBankDeg = 0;
    this.contactCrabDeg = 0;
    this.bounces = 0;
    this.pendingSettle = false;
  }

  public update(
    state: FlightState,
    lat: number,
    lon: number,
    airport: AirportDef,
    aircraftId: AircraftId | 'custom',
    dt: number
  ): LandingRecord | null {
    if (state.crashed) {
      this.pendingSettle = false;
      return null;
    }

    if (!state.onGround && state.aglM > 4.5) {
      this.airborneTimeSec += dt;
      if (this.airborneTimeSec > 1.8) {
        this.hasBeenAirborne = true;
      }
    }

    // Track bounce if we just touched down recently and lifted off briefly
    if (this.pendingSettle) {
      this.settleTimerSec += dt;
      if (state.onGround) {
        this.peakG = Math.max(this.peakG, state.gForce);
      } else if (this.wasOnGround) {
        this.bounces++;
      }
      if (state.onGround && !this.wasOnGround) {
        this.peakSinkFpm = Math.max(this.peakSinkFpm, Math.abs(state.vsFpm));
      }

      if (this.settleTimerSec >= 2.2 && state.onGround) {
        this.pendingSettle = false;
        const { offCentreM, pastThresholdM } = computeRunwayTouchdownOffset(
          this.firstContactLat,
          this.firstContactLon,
          airport
        );
        const grade = gradeLanding(this.peakSinkFpm, this.bounces);
        const score = rateLanding({
          sinkFpm: this.peakSinkFpm,
          bounces: this.bounces,
          bankDeg: this.contactBankDeg,
          crabDeg: this.contactCrabDeg,
          offCentreM,
          pastThresholdM,
          runwayWidthM: airport.runwayWidthM,
        });
        this.wasOnGround = state.onGround;
        return {
          id: `${Date.now()}-${Math.round(Math.random() * 1e4)}`,
          airportIcao: airport.icao,
          runwayIdent: String(Math.round(airport.runwayHeadingDeg / 10)).padStart(2, '0'),
          aircraftId,
          sinkFpm: Math.round(this.peakSinkFpm),
          maxG: Number(this.peakG.toFixed(2)),
          bankDeg: Number(this.contactBankDeg.toFixed(1)),
          crabDeg: Number(this.contactCrabDeg.toFixed(1)),
          offCentreM: Number(offCentreM.toFixed(1)),
          pastThresholdM: Number(pastThresholdM.toFixed(0)),
          runwayWidthM: airport.runwayWidthM,
          bounces: this.bounces,
          grade,
          score,
          dateIso: new Date().toISOString(),
          flightTimeSec: Math.round(state.flightTimeSec),
          distanceKm: Number((state.distanceFlownM / 1000).toFixed(1)),
        };
      }
    } else if (this.hasBeenAirborne && state.onGround && !this.wasOnGround && state.iasKnots > 22) {
      this.pendingSettle = true;
      this.settleTimerSec = 0;
      this.bounces = 0;
      this.firstContactLat = lat;
      this.firstContactLon = lon;
      this.peakSinkFpm = Math.max(20, Math.abs(state.vsFpm));
      this.peakG = Math.max(1.0, state.gForce);
      this.contactBankDeg = state.rollDeg;
      let hDiff = ((state.headingDeg - airport.runwayHeadingDeg + 540) % 360) - 180;
      if (Math.abs(hDiff) > 90) {
        hDiff = ((state.headingDeg - (airport.runwayHeadingDeg + 180) + 540) % 360) - 180;
      }
      this.contactCrabDeg = hDiff;
    }

    this.wasOnGround = state.onGround;
    return null;
  }
}

const LOGBOOK_KEY = 'ff_logbook_v1';

export function loadFlightLogbook(): LandingRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOGBOOK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLandingToLogbook(rec: LandingRecord): LandingRecord[] {
  const prev = loadFlightLogbook();
  const next = [rec, ...prev].slice(0, 60);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOGBOOK_KEY, JSON.stringify(next));
    } catch {
      // Storage quota ignored
    }
  }
  return next;
}
