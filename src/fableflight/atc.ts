/**
 * Fableflight Interactive ATC & Phraseology System
 * Uses real OurAirports frequencies (`frequencies.tsv.gz`), airport/runway context,
 * dynamic QNH, automated traffic advisories, and pilot request phraseology.
 */

import { haversineDistanceAndBearing } from '../core/geodesy';
import { FlightState } from '../physics/flightPhysics';
import { LocaleLang } from './locales';
import { AtcFreqEntry, GlobalAirport, GlobalWorldDb } from './worldDb';

export type AtcPhase = 'ground' | 'takeoff' | 'departure' | 'cruise' | 'approach' | 'final' | 'landed';

export interface AtcMessage {
  id: number;
  sender: string;
  freqMhz: number;
  text: string;
  kind: 'pilot' | 'atc' | 'atis';
  timestampSec: number;
}

export interface TunedFrequency {
  ident: string;
  kind: string;
  mhz: number;
  label: string;
}

export function buildAtcFrequencyList(
  lat: number,
  lon: number,
  worldDb: GlobalWorldDb | null,
  activeIcao: string
): TunedFrequency[] {
  const out: TunedFrequency[] = [];
  const seen = new Set<string>();

  if (worldDb) {
    const primaryList = worldDb.frequenciesByIdent.get(activeIcao.toUpperCase()) ?? [];
    for (const f of primaryList) {
      const k = `${f.ident}:${f.mhz.toFixed(3)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({
        ident: f.ident,
        kind: f.kind,
        mhz: f.mhz,
        label: `${f.ident} ${f.kind} (${f.description})`,
      });
    }

    // Add nearby airport frequencies within 70km
    const nearby: Array<{ apt: GlobalAirport; dKm: number }> = [];
    for (const apt of worldDb.airports) {
      if (Math.abs(apt.lat - lat) > 0.8 || Math.abs(apt.lon - lon) > 1.1) continue;
      const { distanceM } = haversineDistanceAndBearing(lat, lon, apt.lat, apt.lon);
      if (distanceM <= 70000) {
        nearby.push({ apt, dKm: distanceM / 1000 });
      }
    }
    nearby.sort((a, b) => a.dKm - b.dKm);
    for (const n of nearby.slice(0, 6)) {
      const list = worldDb.frequenciesByIdent.get(n.apt.ident) ?? [];
      for (const f of list.slice(0, 4)) {
        const k = `${f.ident}:${f.mhz.toFixed(3)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({
          ident: f.ident,
          kind: f.kind,
          mhz: f.mhz,
          label: `${f.ident} ${f.kind} · ${Math.round(n.dKm)} km`,
        });
      }
    }
  }

  if (out.length === 0) {
    out.push(
      { ident: activeIcao, kind: 'TWR', mhz: 118.2, label: `${activeIcao} Tower` },
      { ident: activeIcao, kind: 'APP', mhz: 120.7, label: `${activeIcao} Approach` },
      { ident: activeIcao, kind: 'ATIS', mhz: 127.8, label: `${activeIcao} ATIS` },
      { ident: 'UNCTAF', kind: 'CTAF', mhz: 122.8, label: 'Unicom / CTAF 122.800' }
    );
  }
  return out.slice(0, 16);
}

export class AtcController {
  public phase: AtcPhase = 'ground';
  public callsign = 'FABLE-01';
  public activeFreq: TunedFrequency = {
    ident: 'EBAW',
    kind: 'TWR',
    mhz: 118.4,
    label: 'EBAW Tower',
  };
  public messages: AtcMessage[] = [];
  public latestBanner: AtcMessage | null = null;
  private nextId = 1;
  private lastBannerTimeSec = 0;

  public reset(icao: string, callsign: string, onGround: boolean, freqs?: AtcFreqEntry[]): void {
    this.callsign = callsign;
    this.phase = onGround ? 'ground' : 'approach';
    this.messages = [];
    this.latestBanner = null;
    if (freqs && freqs.length > 0) {
      const twr = freqs.find((f) => f.kind === 'TWR') ?? freqs[0];
      this.activeFreq = {
        ident: twr.ident,
        kind: twr.kind,
        mhz: twr.mhz,
        label: `${twr.ident} ${twr.kind}`,
      };
    } else {
      this.activeFreq = {
        ident: icao,
        kind: 'TWR',
        mhz: 118.4,
        label: `${icao} Tower`,
      };
    }
  }

  public tuneFrequency(freq: TunedFrequency): void {
    this.activeFreq = freq;
  }

  private push(sender: string, text: string, kind: AtcMessage['kind'], timeSec: number): void {
    const msg: AtcMessage = {
      id: this.nextId++,
      sender,
      freqMhz: this.activeFreq.mhz,
      text,
      kind,
      timestampSec: timeSec,
    };
    this.messages = [...this.messages.slice(-29), msg];
    this.latestBanner = msg;
    this.lastBannerTimeSec = timeSec;
  }

  public getActiveSubtitle(timeSec: number): AtcMessage | null {
    if (!this.latestBanner) return null;
    if (timeSec - this.lastBannerTimeSec > 9.5) return null;
    return this.latestBanner;
  }

  public requestAtis(
    icao: string,
    windDirDeg: number,
    windSpeedKt: number,
    qnhHpa: number,
    runwayIdent: string,
    cloudCover: number,
    timeSec: number,
    lang: LocaleLang
  ): void {
    const sky =
      cloudCover < 0.2 ? 'CAVOK' : cloudCover < 0.5 ? 'FEW045 SCT080' : 'BKN028 OVC055';
    const windStr = `${String(Math.round(windDirDeg)).padStart(3, '0')}/${String(Math.round(windSpeedKt)).padStart(2, '0')}KT`;
    const msg =
      lang === 'fr'
        ? `${icao} Information Alpha · Vent ${windStr} · ${sky} · QNH ${qnhHpa} · Piste en service ${runwayIdent}.`
        : `${icao} Information Alpha · Wind ${windStr} · ${sky} · QNH ${qnhHpa} · Runway in use ${runwayIdent}.`;
    this.push(`${icao} ATIS`, msg, 'atis', timeSec);
  }

  public requestTakeoffClearance(
    icao: string,
    runwayIdent: string,
    windDirDeg: number,
    windSpeedKt: number,
    timeSec: number,
    lang: LocaleLang
  ): void {
    const pilotText =
      lang === 'fr'
        ? `${icao} Tour, ${this.callsign}, point d'arrêt piste ${runwayIdent}, prêt au décollage.`
        : `${icao} Tower, ${this.callsign}, holding short runway ${runwayIdent}, ready for departure.`;
    this.push(this.callsign, pilotText, 'pilot', timeSec);

    const wDir = String(Math.round(windDirDeg)).padStart(3, '0');
    const atcText =
      lang === 'fr'
        ? `${this.callsign}, vent ${wDir}° à ${Math.round(windSpeedKt)} kt, autorisé décollage piste ${runwayIdent}.`
        : `${this.callsign}, wind ${wDir} at ${Math.round(windSpeedKt)} knots, cleared for takeoff runway ${runwayIdent}.`;
    this.push(`${icao} TWR`, atcText, 'atc', timeSec);
    this.phase = 'takeoff';
  }

  public requestLandingClearance(
    icao: string,
    runwayIdent: string,
    windDirDeg: number,
    windSpeedKt: number,
    qnhHpa: number,
    timeSec: number,
    lang: LocaleLang
  ): void {
    const pilotText =
      lang === 'fr'
        ? `${icao} Tour, ${this.callsign}, en finale piste ${runwayIdent}.`
        : `${icao} Tower, ${this.callsign}, final runway ${runwayIdent}.`;
    this.push(this.callsign, pilotText, 'pilot', timeSec);

    const wDir = String(Math.round(windDirDeg)).padStart(3, '0');
    const atcText =
      lang === 'fr'
        ? `${this.callsign}, vent ${wDir}°/${Math.round(windSpeedKt)} kt, QNH ${qnhHpa}, autorisé atterrissage piste ${runwayIdent}.`
        : `${this.callsign}, wind ${wDir}/${Math.round(windSpeedKt)} kt, QNH ${qnhHpa}, cleared to land runway ${runwayIdent}.`;
    this.push(`${icao} TWR`, atcText, 'atc', timeSec);
    this.phase = 'final';
  }

  public requestVfrVectors(
    icao: string,
    bearingDeg: number,
    distKm: number,
    runwayHdgDeg: number,
    timeSec: number,
    lang: LocaleLang
  ): void {
    const pilotText =
      lang === 'fr'
        ? `${icao} Approche, ${this.callsign}, demande guidage pour l'arrivée.`
        : `${icao} Approach, ${this.callsign}, request vectors for landing.`;
    this.push(this.callsign, pilotText, 'pilot', timeSec);

    const atcText =
      lang === 'fr'
        ? `${this.callsign}, virez au cap ${String(Math.round(bearingDeg)).padStart(3, '0')}°, aérodrome à ${Math.round(distKm)} km, QFU ${String(Math.round(runwayHdgDeg)).padStart(3, '0')}°.`
        : `${this.callsign}, turn heading ${String(Math.round(bearingDeg)).padStart(3, '0')}, field ${Math.round(distKm)} km, runway course ${String(Math.round(runwayHdgDeg)).padStart(3, '0')}.`;
    this.push(`${icao} APP`, atcText, 'atc', timeSec);
    this.phase = 'approach';
  }

  public autoStep(
    state: FlightState,
    nearestIcao: string,
    nearestDistKm: number,
    runwayIdent: string,
    windDirDeg: number,
    windSpeedKt: number,
    timeSec: number,
    lang: LocaleLang
  ): void {
    if (this.phase === 'ground' && !state.onGround && state.aglM > 18) {
      this.phase = 'departure';
      const txt =
        lang === 'fr'
          ? `${this.callsign}, décollage enregistré, contactez le départ sur 120.700. Bon vol.`
          : `${this.callsign}, airborne, contact departure 120.700. Good day.`;
      this.push(`${nearestIcao} TWR`, txt, 'atc', timeSec);
    } else if (this.phase === 'takeoff' && !state.onGround && state.aglM > 140) {
      this.phase = 'departure';
    } else if (this.phase === 'departure' && state.aglM > 900) {
      this.phase = 'cruise';
    } else if (
      (this.phase === 'cruise' || this.phase === 'approach') &&
      !state.onGround &&
      nearestDistKm < 7.5 &&
      state.aglM < 550 &&
      state.vsFpm < -120
    ) {
      this.phase = 'final';
      const wDir = String(Math.round(windDirDeg)).padStart(3, '0');
      const txt =
        lang === 'fr'
          ? `${this.callsign}, autorisé atterrissage piste ${runwayIdent}, vent ${wDir}°/${Math.round(windSpeedKt)} kt.`
          : `${this.callsign}, cleared to land runway ${runwayIdent}, wind ${wDir}/${Math.round(windSpeedKt)} kt.`;
      this.push(`${nearestIcao} TWR`, txt, 'atc', timeSec);
    } else if (
      (this.phase === 'final' || this.phase === 'approach') &&
      state.onGround &&
      state.iasKnots < 32
    ) {
      this.phase = 'landed';
      const txt =
        lang === 'fr'
          ? `${this.callsign}, bienvenue à ${nearestIcao}, dégagez la piste dès que possible.`
          : `${this.callsign}, welcome to ${nearestIcao}, vacate runway when able.`;
      this.push(`${nearestIcao} GND`, txt, 'atc', timeSec);
    }
  }
}
