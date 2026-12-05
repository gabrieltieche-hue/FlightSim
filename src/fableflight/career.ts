/**
 * Fableflight Pilot Career Engine
 * Manages Home Base, Cash €, Pilot XP & Ranks, 10 Aviation Licences,
 * Fleet Ownership, AI Pilot Fleet, Dynamic Job Board, and Flight Debrief Payouts.
 */

import { haversineDistanceAndBearing } from '../core/geodesy';
import { AircraftId } from '../core/aircraftProfiles';
import { LandingRecord } from './flightLog';
import { GlobalWorldDb } from './worldDb';

export type LicenceId =
  | 'PPL'
  | 'NGT'
  | 'IR'
  | 'ME'
  | 'CPL'
  | 'AERO'
  | 'G650'
  | 'B747'
  | 'ATPL'
  | 'DISP';

export interface LicenceDef {
  id: LicenceId;
  nameFr: string;
  nameEn: string;
  costEur: number;
  minXp: number;
  prereq: LicenceId[];
  perkFr: string;
  perkEn: string;
}

export const ALL_LICENCES: LicenceDef[] = [
  {
    id: 'PPL',
    nameFr: 'Licence Pilote Privé (PPL)',
    nameEn: 'Private Pilot Licence (PPL)',
    costEur: 0,
    minXp: 0,
    prereq: [],
    perkFr: 'Monomoteurs légers · Vols à vue de jour',
    perkEn: 'Single-engine light aircraft · Day VFR',
  },
  {
    id: 'NGT',
    nameFr: 'Qualification Vol de Nuit',
    nameEn: 'Night Rating (NGT)',
    costEur: 4500,
    minXp: 150,
    prereq: ['PPL'],
    perkFr: 'Missions nocturnes (+25 % prime)',
    perkEn: 'Night charters (+25% bonus)',
  },
  {
    id: 'IR',
    nameFr: 'Qualification Vol aux Instruments (IR)',
    nameEn: 'Instrument Rating (IR)',
    costEur: 8200,
    minXp: 350,
    prereq: ['PPL'],
    perkFr: 'Vol mauvais temps & approches ILS (+30 %)',
    perkEn: 'IMC weather & ILS approaches (+30%)',
  },
  {
    id: 'ME',
    nameFr: 'Qualification Multimoteur (ME)',
    nameEn: 'Multi-Engine Rating (ME)',
    costEur: 9500,
    minXp: 500,
    prereq: ['PPL'],
    perkFr: 'Débloque C-130H Hercules & bimoteurs',
    perkEn: 'Unlocks C-130H & multi-engine ops',
  },
  {
    id: 'CPL',
    nameFr: 'Licence Pilote Professionnel (CPL)',
    nameEn: 'Commercial Pilot Licence (CPL)',
    costEur: 14500,
    minXp: 850,
    prereq: ['NGT', 'IR'],
    perkFr: 'Contrats VIP, évacuations sanitaires & +35 % tarif',
    perkEn: 'Commercial Pax/Medical contracts +35%',
  },
  {
    id: 'AERO',
    nameFr: 'Qualification Voltige & Chasse',
    nameEn: 'Aerobatic & Tactical Rating',
    costEur: 22000,
    minXp: 1400,
    prereq: ['CPL'],
    perkFr: 'Débloque F/A-18C, F-4E, F-22A',
    perkEn: 'Unlocks F/A-18C, F-4E, F-22A',
  },
  {
    id: 'G650',
    nameFr: 'Qualification Type G650',
    nameEn: 'G650 Type Rating',
    costEur: 28000,
    minXp: 1700,
    prereq: ['CPL', 'ME'],
    perkFr: 'Aviation d’affaires intercontinentale',
    perkEn: 'Ultra-long-range business jets',
  },
  {
    id: 'B747',
    nameFr: 'Qualification Gros-Porteur (A350 / 747)',
    nameEn: 'Heavy Widebody Type Rating',
    costEur: 42000,
    minXp: 2400,
    prereq: ['CPL', 'ME'],
    perkFr: 'Débloque Airbus A350-900 & Boeing 747-400',
    perkEn: 'Unlocks Airbus A350-900 & Boeing 747-400',
  },
  {
    id: 'ATPL',
    nameFr: 'Commandant de Bord Ligne (ATPL)',
    nameEn: 'Airline Transport Pilot (ATPL)',
    costEur: 65000,
    minXp: 3600,
    prereq: ['B747'],
    perkFr: 'Débloque Concorde, SR-71 & Starship · Paie maximale',
    perkEn: 'Unlocks Concorde, SR-71 & Starship · Max payout',
  },
  {
    id: 'DISP',
    nameFr: 'Licence Dispatcher Compagnie',
    nameEn: 'Fleet Dispatcher Licence',
    costEur: 32000,
    minXp: 2000,
    prereq: ['CPL'],
    perkFr: 'Recrute des pilotes IA générant des revenus passifs',
    perkEn: 'Hire AI pilots for passive fleet earnings',
  },
];

export const AIRCRAFT_PRICES_EUR: Record<AircraftId, number> = {
  c172: 0,
  dr400: 16500,
  bonanza: 42000,
  c130: 145000,
  g650: 210000,
  a350: 390000,
  b747: 440000,
  fa18: 310000,
  f4: 260000,
  f22: 520000,
  concorde: 680000,
  sr71: 850000,
  starship: 1200000,
};

export interface CareerJob {
  id: string;
  kind: 'ferry' | 'sightseeing' | 'pax' | 'cargo' | 'medical' | 'display';
  titleFr: string;
  titleEn: string;
  originIcao: string;
  destIcao: string;
  destName: string;
  destLat: number;
  destLon: number;
  distanceKm: number;
  bearingDeg: number;
  aircraftId: AircraftId;
  payoutEur: number;
  xpReward: number;
  isNight: boolean;
  isBadWeather: boolean;
}

export interface CareerState {
  pilotName: string;
  homeBaseIcao: string;
  currentIcao: string;
  cashEur: number;
  xp: number;
  reputation: number; // 0..100
  licences: LicenceId[];
  ownedAircraft: AircraftId[];
  aiPilots: number;
  completedJobsCount: number;
  totalHours: number;
  activeJob: CareerJob | null;
}

const CAREER_KEY = 'ff_career_v1';

export function getPilotRank(xp: number, lang: 'fr' | 'en'): string {
  if (xp < 250) return lang === 'fr' ? 'Élève-Pilote' : 'Student Pilot';
  if (xp < 800) return lang === 'fr' ? 'Pilote Privé' : 'Private Pilot';
  if (xp < 1800) return lang === 'fr' ? 'Pilote Brousse & Affaires' : 'Charter Pilot';
  if (xp < 3500) return lang === 'fr' ? 'Copilote Ligne' : 'First Officer';
  if (xp < 6500) return lang === 'fr' ? 'Commandant de Bord' : 'Captain';
  return lang === 'fr' ? 'As Supersonique' : 'Supersonic Legend';
}

export function createDefaultCareer(): CareerState {
  return {
    pilotName: 'Cmdt. Horizon',
    homeBaseIcao: 'EBAW',
    currentIcao: 'EBAW',
    cashEur: 48000,
    xp: 220,
    reputation: 78,
    licences: ['PPL'],
    ownedAircraft: ['c172', 'dr400'],
    aiPilots: 0,
    completedJobsCount: 0,
    totalHours: 0,
    activeJob: null,
  };
}

export function loadCareerState(): CareerState {
  if (typeof localStorage === 'undefined') return createDefaultCareer();
  try {
    const raw = localStorage.getItem(CAREER_KEY);
    if (!raw) return createDefaultCareer();
    return { ...createDefaultCareer(), ...JSON.parse(raw) };
  } catch {
    return createDefaultCareer();
  }
}

export function saveCareerState(state: CareerState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CAREER_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function canUnlockLicence(career: CareerState, lic: LicenceDef): boolean {
  if (career.licences.includes(lic.id)) return false;
  if (career.cashEur < lic.costEur || career.xp < lic.minXp) return false;
  return lic.prereq.every((req) => career.licences.includes(req));
}

export function unlockLicence(career: CareerState, id: LicenceId): CareerState {
  const def = ALL_LICENCES.find((l) => l.id === id);
  if (!def || !canUnlockLicence(career, def)) return career;
  const next: CareerState = {
    ...career,
    cashEur: career.cashEur - def.costEur,
    licences: [...career.licences, id],
  };
  saveCareerState(next);
  return next;
}

export function buyCareerAircraft(career: CareerState, aircraftId: AircraftId): CareerState {
  const price = AIRCRAFT_PRICES_EUR[aircraftId];
  if (career.ownedAircraft.includes(aircraftId) || career.cashEur < price) return career;
  const next: CareerState = {
    ...career,
    cashEur: career.cashEur - price,
    ownedAircraft: [...career.ownedAircraft, aircraftId],
  };
  saveCareerState(next);
  return next;
}

export function hireAiPilot(career: CareerState): CareerState {
  const cost = 18000;
  if (!career.licences.includes('DISP') || career.cashEur < cost) return career;
  const next: CareerState = {
    ...career,
    cashEur: career.cashEur - cost,
    aiPilots: career.aiPilots + 1,
  };
  saveCareerState(next);
  return next;
}

export function generateCareerJobs(
  originIcao: string,
  originLat: number,
  originLon: number,
  worldDb: GlobalWorldDb | null,
  career: CareerState
): CareerJob[] {
  const fallbackDests = [
    { ident: 'EBBR', name: 'Brussels National', lat: 50.9014, lon: 4.4844 },
    { ident: 'EHAM', name: 'Amsterdam Schiphol', lat: 52.3086, lon: 4.7639 },
    { ident: 'EGLC', name: 'London City', lat: 51.5053, lon: 0.0553 },
    { ident: 'LFPG', name: 'Paris Charles de Gaulle', lat: 49.0097, lon: 2.5479 },
    { ident: 'LOWI', name: 'Innsbruck Kranebitten', lat: 47.2602, lon: 11.344 },
    { ident: 'EDDF', name: 'Frankfurt Main', lat: 50.0333, lon: 8.5706 },
  ];

  const candidateDests: Array<{ ident: string; name: string; lat: number; lon: number }> = [];
  if (worldDb) {
    for (const apt of worldDb.airports) {
      if (apt.ident === originIcao) continue;
      if (Math.abs(apt.lat - originLat) > 4.5 || Math.abs(apt.lon - originLon) > 6.5) continue;
      if (apt.kind === 0 && apt.rwys.length === 0) continue;
      const { distanceM } = haversineDistanceAndBearing(originLat, originLon, apt.lat, apt.lon);
      if (distanceM >= 22000 && distanceM <= 420000) {
        candidateDests.push({ ident: apt.ident, name: apt.name, lat: apt.lat, lon: apt.lon });
      }
      if (candidateDests.length >= 24) break;
    }
  }
  const pool = candidateDests.length >= 4 ? candidateDests : fallbackDests;

  const kinds: Array<CareerJob['kind']> = ['ferry', 'sightseeing', 'pax', 'cargo', 'medical', 'display'];
  const fleet = career.ownedAircraft.length > 0 ? career.ownedAircraft : (['c172'] as AircraftId[]);

  return kinds.map((kind, i) => {
    const dest = pool[i % pool.length];
    const { distanceM, bearingDeg } = haversineDistanceAndBearing(
      originLat,
      originLon,
      dest.lat,
      dest.lon
    );
    const distKm = Math.max(25, Math.round(distanceM / 1000));
    const aircraftId = fleet[i % fleet.length];
    const isNight = i === 1 || i === 4;
    const isBadWeather = i === 3 || i === 5;
    const basePay =
      1800 +
      distKm * 38 +
      (kind === 'medical' || kind === 'display' ? 3200 : 0) +
      (isNight ? 1200 : 0) +
      (isBadWeather ? 1500 : 0);

    const titlesFr: Record<CareerJob['kind'], string> = {
      ferry: `Convoyage technique vers ${dest.ident}`,
      sightseeing: `Vol panoramique vers ${dest.name}`,
      pax: `Charter passagers VIP · ${dest.ident}`,
      cargo: `Fret express prioritaire · ${dest.ident}`,
      medical: `Évacuation sanitaire urgente · ${dest.ident}`,
      display: `Démonstration aérienne · ${dest.ident}`,
    };
    const titlesEn: Record<CareerJob['kind'], string> = {
      ferry: `Aircraft Ferry to ${dest.ident}`,
      sightseeing: `Scenic Charter to ${dest.name}`,
      pax: `VIP Passenger Charter · ${dest.ident}`,
      cargo: `Priority Cargo Run · ${dest.ident}`,
      medical: `Urgent Medevac Flight · ${dest.ident}`,
      display: `Air Display Transfer · ${dest.ident}`,
    };

    return {
      id: `${originIcao}-${dest.ident}-${kind}`,
      kind,
      titleFr: titlesFr[kind],
      titleEn: titlesEn[kind],
      originIcao,
      destIcao: dest.ident,
      destName: dest.name,
      destLat: dest.lat,
      destLon: dest.lon,
      distanceKm: distKm,
      bearingDeg: Math.round(bearingDeg),
      aircraftId,
      payoutEur: Math.round(basePay / 50) * 50,
      xpReward: Math.round(75 + distKm * 1.4),
      isNight,
      isBadWeather,
    };
  });
}

export function completeCareerFlight(
  career: CareerState,
  landing: LandingRecord
): { nextCareer: CareerState; earnedEur: number; earnedXp: number; matchedJob: boolean } {
  const qualityMult = landing.score >= 90 ? 1.25 : landing.score >= 70 ? 1.0 : 0.72;
  const matchedJob =
    career.activeJob !== null && landing.airportIcao.toUpperCase() === career.activeJob.destIcao.toUpperCase();

  const basePay = career.activeJob
    ? matchedJob
      ? career.activeJob.payoutEur
      : Math.round(career.activeJob.payoutEur * 0.4)
    : Math.max(900, Math.round(landing.distanceKm * 28));

  const aiBonus = career.aiPilots * 1200;
  const earnedEur = Math.round(basePay * qualityMult) + aiBonus;
  const earnedXp = Math.round((career.activeJob ? career.activeJob.xpReward : 65) * qualityMult);

  const repDelta = landing.score >= 85 ? 3 : landing.score >= 60 ? 1 : -4;
  const next: CareerState = {
    ...career,
    currentIcao: landing.airportIcao,
    cashEur: career.cashEur + earnedEur,
    xp: career.xp + earnedXp,
    reputation: Math.max(10, Math.min(100, career.reputation + repDelta)),
    completedJobsCount: career.completedJobsCount + (matchedJob ? 1 : 0),
    totalHours: Number((career.totalHours + landing.flightTimeSec / 3600).toFixed(2)),
    activeJob: matchedJob ? null : career.activeJob,
  };
  saveCareerState(next);
  return { nextCareer: next, earnedEur, earnedXp, matchedJob };
}
