/**
 * Fableflight Challenges (all 17), Flight School Tutorials (5 missions),
 * Checklists, and Challenge Grading / Persistence.
 */

import { AircraftId } from '../core/aircraftProfiles';
import { LandingRecord } from './flightLog';

export type ChallengeMedal = 'none' | 'bronze' | 'silver' | 'gold';

export interface ChallengeDef {
  id: string;
  titleFr: string;
  titleEn: string;
  briefFr: string;
  briefEn: string;
  airportIcao: string;
  runway: string;
  aircraft: AircraftId;
  hour: number;
  windKt: number;
  windRelDeg: number;
  gusts: number;
  clouds: number;
  rain: number;
  difficulty: 1 | 2 | 3 | 4 | 5;
}

export const ALL_CHALLENGES: ChallengeDef[] = [
  {
    id: 'first',
    titleFr: 'Premier toucher à Anvers',
    titleEn: 'First Touchdown at Antwerp',
    briefFr: 'Ciel calme, Cessna 172 en courte finale sur la piste 29 d’Anvers.',
    briefEn: 'Calm air, Cessna 172 lined up on final for Antwerp Runway 29.',
    airportIcao: 'EBAW',
    runway: '29',
    aircraft: 'c172',
    hour: 14,
    windKt: 4,
    windRelDeg: 10,
    gusts: 0,
    clouds: 0.15,
    rain: 0,
    difficulty: 1,
  },
  {
    id: 'crosswind',
    titleFr: 'Vent traversier à Bruxelles',
    titleEn: 'Brussels Crosswind',
    briefFr: '14 nœuds plein travers +80° avec rafales sur EBBR 25R. Maintenez l’axe jusqu’au décrabage.',
    briefEn: '14 knots nearly abeam at +80° with gusts on EBBR 25R. Hold the centerline into the flare.',
    airportIcao: 'EBBR',
    runway: '25R',
    aircraft: 'c172',
    hour: 11,
    windKt: 14,
    windRelDeg: 80,
    gusts: 0.3,
    clouds: 0.45,
    rain: 0,
    difficulty: 3,
  },
  {
    id: 'night',
    titleFr: 'Approche de nuit',
    titleEn: 'Night Approach',
    briefFr: 'DR400 de nuit sur EBAW 29 : fiez-vous au PAPI, au balisage de piste et au vario.',
    briefEn: 'DR400 at night into EBAW 29: trust the PAPI, runway edge lights, and vertical speed.',
    airportIcao: 'EBAW',
    runway: '29',
    aircraft: 'dr400',
    hour: 22.5,
    windKt: 6,
    windRelDeg: -20,
    gusts: 0,
    clouds: 0.25,
    rain: 0,
    difficulty: 2,
  },
  {
    id: 'telluride',
    titleFr: 'Aéroport en altitude · Telluride',
    titleEn: 'High Altitude · Telluride',
    briefFr: '9 070 ft MSL dans les Rocheuses : air raréfié, vitesse vraie élevée au toucher.',
    briefEn: '9,070 ft MSL in the Rockies: thin air and high true airspeed at touchdown.',
    airportIcao: 'KTEX',
    runway: '09',
    aircraft: 'c172',
    hour: 10,
    windKt: 8,
    windRelDeg: 30,
    gusts: 0.1,
    clouds: 0.2,
    rain: 0,
    difficulty: 3,
  },
  {
    id: 'stbarth',
    titleFr: 'Descente du col · Saint-Barth',
    titleEn: 'Hilltop Dive · St. Barts',
    briefFr: 'Plongez après la Tourmente vers la piste courte de TFFJ 10 avant la plage.',
    briefEn: 'Clear the La Tourmente ridge and descend steeply onto short TFFJ 10 before the sand.',
    airportIcao: 'TFFJ',
    runway: '10',
    aircraft: 'c172',
    hour: 15,
    windKt: 12,
    windRelDeg: -15,
    gusts: 0.15,
    clouds: 0.25,
    rain: 0,
    difficulty: 4,
  },
  {
    id: 'mountain',
    titleFr: 'Vallée alpine · Innsbruck',
    titleEn: 'Alpine Valley · Innsbruck',
    briefFr: 'Encaissée entre deux sommets à 2 500 m. Soignez votre pente jusqu’à la piste 26.',
    briefEn: 'Canyon walls rising sharply on both sides of LOWI Runway 26.',
    airportIcao: 'LOWI',
    runway: '26',
    aircraft: 'c172',
    hour: 12,
    windKt: 10,
    windRelDeg: 15,
    gusts: 0.1,
    clouds: 0.35,
    rain: 0,
    difficulty: 3,
  },
  {
    id: 'courchevel',
    titleFr: 'Altiport de Courchevel',
    titleEn: 'Courchevel Altiport',
    briefFr: '537 m à 2 006 m d’altitude ! Vitesse parfaitement maîtrisée exigée sans remise de gaz.',
    briefEn: '537 m strip at 2,006 m altitude! Nail the approach speed with zero margin.',
    airportIcao: 'LFLJ',
    runway: '22',
    aircraft: 'dr400',
    hour: 11,
    windKt: 4,
    windRelDeg: 0,
    gusts: 0,
    clouds: 0.15,
    rain: 0,
    difficulty: 5,
  },
  {
    id: 'rain',
    titleFr: 'Averse sur Schiphol',
    titleEn: 'Rainstorm into Schiphol',
    briefFr: 'Gulfstream G650 sous pluie battante et 16 kt de travers sur EHAM 27.',
    briefEn: 'Gulfstream G650 in heavy rain and 16 kt crosswind on EHAM Runway 27.',
    airportIcao: 'EHAM',
    runway: '27',
    aircraft: 'g650',
    hour: 17,
    windKt: 16,
    windRelDeg: -35,
    gusts: 0.35,
    clouds: 0.85,
    rain: 0.7,
    difficulty: 3,
  },
  {
    id: 'london_city',
    titleFr: 'Plan fort à London City',
    titleEn: 'Steep Glide · London City',
    briefFr: 'Descente à 5,5° au crépuscule en G650 vers EGLC 27 entre les docks.',
    briefEn: 'Steep 5.5° approach at dusk in the G650 onto EGLC 27 over the Thames docks.',
    airportIcao: 'EGLC',
    runway: '27',
    aircraft: 'g650',
    hour: 19,
    windKt: 10,
    windRelDeg: -20,
    gusts: 0.2,
    clouds: 0.55,
    rain: 0.3,
    difficulty: 4,
  },
  {
    id: 'short',
    titleFr: 'Piste la plus courte · Saba',
    titleEn: 'Shortest Runway · Saba',
    briefFr: '400 m bordés de falaises plongeant dans les Caraïbes sur TNCS 12.',
    briefEn: 'Just 400 m atop a volcanic cliff above the Caribbean on TNCS Runway 12.',
    airportIcao: 'TNCS',
    runway: '12',
    aircraft: 'dr400',
    hour: 10,
    windKt: 12,
    windRelDeg: -30,
    gusts: 0.2,
    clouds: 0.25,
    rain: 0,
    difficulty: 5,
  },
  {
    id: 'lukla',
    titleFr: 'Toit du monde · Lukla',
    titleEn: 'Himalayas · Lukla',
    briefFr: '527 m à 2 846 m d’altitude face au mur rocheux himalayen.',
    briefEn: '527 m upward strip at 9,337 ft facing a sheer Himalayan cliff wall.',
    airportIcao: 'VNLK',
    runway: '06',
    aircraft: 'dr400',
    hour: 8,
    windKt: 6,
    windRelDeg: 20,
    gusts: 0.1,
    clouds: 0.3,
    rain: 0,
    difficulty: 5,
  },
  {
    id: 'jumbo',
    titleFr: 'Gros-porteur à San Francisco',
    titleEn: 'Heavy Jumbo at SFO',
    briefFr: 'Posez les 260 tonnes du Boeing 747-400 sur KSFO 28L au-dessus de la baie.',
    briefEn: 'Bring the 260-tonne Boeing 747-400 cleanly onto KSFO Runway 28L over the Bay.',
    airportIcao: 'KSFO',
    runway: '28L',
    aircraft: 'b747',
    hour: 16,
    windKt: 14,
    windRelDeg: 10,
    gusts: 0.2,
    clouds: 0.35,
    rain: 0,
    difficulty: 3,
  },
  {
    id: 'maho',
    titleFr: 'Maho Beach · Saint-Martin',
    titleEn: 'Maho Beach · St. Maarten',
    briefFr: 'Rasez la plage des Caraïbes aux commandes du Boeing 747 vers TNCM 10.',
    briefEn: 'Skim the sunbathers on Maho Beach in the Boeing 747 onto TNCM Runway 10.',
    airportIcao: 'TNCM',
    runway: '10',
    aircraft: 'b747',
    hour: 13,
    windKt: 12,
    windRelDeg: -10,
    gusts: 0.15,
    clouds: 0.25,
    rain: 0,
    difficulty: 4,
  },
  {
    id: 'gibraltar',
    titleFr: 'Rocher et rafales · Gibraltar',
    titleEn: 'Rock Shear · Gibraltar',
    briefFr: '20 nœuds +0.6 rafales et cisaillement près du Rocher sur LXGB 27.',
    briefEn: '20 kt winds with strong gusts churning off the Rock of Gibraltar on LXGB 27.',
    airportIcao: 'LXGB',
    runway: '27',
    aircraft: 'g650',
    hour: 12,
    windKt: 20,
    windRelDeg: 25,
    gusts: 0.6,
    clouds: 0.45,
    rain: 0,
    difficulty: 4,
  },
  {
    id: 'madeira',
    titleFr: 'Pilotis océaniques · Madère',
    titleEn: 'Ocean Viaduct · Madeira',
    briefFr: '18 nœuds traversiers et fortes rafales sur LPMA 05 au ras de l’Atlantique.',
    briefEn: '18 kt crosswind with strong coastal gusts onto Madeira’s ocean deck LPMA 05.',
    airportIcao: 'LPMA',
    runway: '05',
    aircraft: 'g650',
    hour: 17,
    windKt: 18,
    windRelDeg: 40,
    gusts: 0.6,
    clouds: 0.45,
    rain: 0,
    difficulty: 5,
  },
  {
    id: 'queenstown',
    titleFr: 'Fjord austral · Queenstown',
    titleEn: 'Southern Alps · Queenstown',
    briefFr: 'Slalom entre les sommets néo-zélandais jusqu’au lac Wakatipu sur NZQN 23.',
    briefEn: 'Thread the mountain basin of Lake Wakatipu in the G650 onto NZQN Runway 23.',
    airportIcao: 'NZQN',
    runway: '23',
    aircraft: 'g650',
    hour: 15,
    windKt: 10,
    windRelDeg: 15,
    gusts: 0.15,
    clouds: 0.3,
    rain: 0,
    difficulty: 4,
  },
  {
    id: 'paro',
    titleFr: 'Visuel sinueux · Paro (Bhoutan)',
    titleEn: 'Canyon Visual · Paro Bhutan',
    briefFr: 'L’approche la plus exigeante au monde entre montagnes à 4 000 m avant la piste 15.',
    briefEn: 'One of the world’s toughest canyon visual approaches before snapping to Paro 15.',
    airportIcao: 'VQPR',
    runway: '15',
    aircraft: 'g650',
    hour: 9,
    windKt: 12,
    windRelDeg: 40,
    gusts: 0.2,
    clouds: 0.25,
    rain: 0,
    difficulty: 5,
  },
];

export interface TutorialMission {
  id: string;
  titleFr: string;
  titleEn: string;
  subtitleFr: string;
  subtitleEn: string;
  airportIcao: string;
  aircraft: AircraftId;
  startOnRunway: boolean;
  stepsFr: string[];
  stepsEn: string[];
}

export const TUTORIAL_MISSIONS: TutorialMission[] = [
  {
    id: 'basic',
    titleFr: 'Leçon 1 · Assiette, Puissance & Virages',
    titleEn: 'Lesson 1 · Attitude, Power & Turns',
    subtitleFr: 'Maîtrisez le manche, la puissance et les virages coordonnés à 2 500 ft.',
    subtitleEn: 'Master pitch attitude, throttle control, and coordinated turns at 2,500 ft.',
    airportIcao: 'EBAW',
    aircraft: 'c172',
    startOnRunway: false,
    stepsFr: [
      'Stabilisez le vol en palier entre 1 800 et 3 000 ft',
      'Effectuez un virage de 30° à droite puis à gauche sans perdre 200 ft',
      'Réduisez les gaz et sortez 1 cran de volets [F] sous 110 kt',
    ],
    stepsEn: [
      'Hold level flight between 1,800 and 3,000 ft',
      'Perform a 30° coordinated turn left and right within 200 ft',
      'Reduce thrust and extend flaps 1 notch [F] below 110 kt',
    ],
  },
  {
    id: 'pattern',
    titleFr: 'Leçon 2 · Décollage & Tour de piste',
    titleEn: 'Lesson 2 · Takeoff & Traffic Pattern',
    subtitleFr: 'Alignement piste 29 EBAW, rotation à 60 kt, montée 500 fpm et circuit.',
    subtitleEn: 'Line up on EBAW 29, rotate at 60 kt, climb at 500 fpm and fly the circuit.',
    airportIcao: 'EBAW',
    aircraft: 'dr400',
    startOnRunway: true,
    stepsFr: [
      'Desserrez le frein de parc [B] et mettez plein gaz [Shift]',
      'Tirez doucement à 60 kt et rentrez les volets au-dessus de 300 ft',
      'Montez jusqu’à 1 200 ft QNH et virez vent traversier',
    ],
    stepsEn: [
      'Release parking brake [B] and apply full throttle [Shift]',
      'Rotate gently at 60 kt and retract flaps above 300 ft',
      'Climb to 1,200 ft and turn crosswind',
    ],
  },
  {
    id: 'nav',
    titleFr: 'Leçon 3 · Radionavigation VOR & Pilote Automatique',
    titleEn: 'Lesson 3 · VOR Navigation & Autopilot',
    subtitleFr: 'Engagez le pilote automatique, suivez un cap HDG et interceptez le VOR ANT.',
    subtitleEn: 'Engage Autopilot, track a heading bug and intercept ANT VOR.',
    airportIcao: 'EBAW',
    aircraft: 'g650',
    startOnRunway: false,
    stepsFr: [
      'Ouvrez le tiroir Radio [Tab] et sélectionnez le VOR ou l’ILS le plus proche',
      'Activez le Pilote Automatique (PA) en mode HDG ou NAV',
      'Maintenez 220 kt grâce à l’automanette (AT)',
    ],
    stepsEn: [
      'Open Flight Drawer [Tab] and tune the nearest VOR or ILS',
      'Engage Autopilot (AP) in HDG or NAV mode',
      'Hold 220 kt using Autothrottle (AT)',
    ],
  },
  {
    id: 'crosswind',
    titleFr: 'Leçon 4 · Décrabage Vent Traversier',
    titleEn: 'Lesson 4 · Crosswind Decrab',
    subtitleFr: 'Compensez la dérive en crabe face au vent puis alignez au palonnier.',
    subtitleEn: 'Hold crab angle into the wind and kick straight with rudder before touchdown.',
    airportIcao: 'EBBR',
    aircraft: 'c172',
    startOnRunway: false,
    stepsFr: [
      'Établissez un cap de correction face au vent sur EBBR 25R',
      'Gardez la piste centrée dans le pare-brise avec le manche',
      'Au-dessus du seuil, alignez le nez avec [Q/E] et touchez doucement',
    ],
    stepsEn: [
      'Establish wind correction crab angle onto EBBR 25R',
      'Keep runway centered using bank & pitch',
      'At flare, kick straight with [Q/E] rudder and touch down smoothly',
    ],
  },
  {
    id: 'glideslope',
    titleFr: 'Leçon 5 · Approche ILS & Remise de gaz',
    titleEn: 'Lesson 5 · ILS Approach & Reverse Thrust',
    subtitleFr: 'Suivez les barres du Directeur de Vol en A350 jusqu’à l’inversion de poussée.',
    subtitleEn: 'Fly the A350 Flight Director down the glideslope to reverser deployment.',
    airportIcao: 'KSFO',
    aircraft: 'a350',
    startOnRunway: false,
    stepsFr: [
      'Sortez le train [G] et les volets complets [F]',
      'Maintenez 140 kt sur le plan à 3° (-700 fpm)',
      'Au toucher, activez les inverseurs [Z] et les aérofreins [Espace]',
    ],
    stepsEn: [
      'Extend landing gear [G] and full flaps [F]',
      'Hold 140 kt down the 3° glide (-700 fpm)',
      'On touchdown, deploy thrust reversers [Z] and spoilers [Space]',
    ],
  },
];

export interface ChallengeAttemptResult {
  challengeId: string;
  passed: boolean;
  medal: ChallengeMedal;
  score: number;
  grade: number;
  sinkFpm: number;
  bestScore: number;
}

const CHALLENGE_KEY = 'ff_challenges_v1';

export function loadChallengeBests(): Record<string, { score: number; medal: ChallengeMedal }> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(CHALLENGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function judgeChallenge(
  challenge: ChallengeDef,
  landing: LandingRecord
): ChallengeAttemptResult {
  const passed = landing.score >= 55 && landing.sinkFpm <= 650;
  const medal: ChallengeMedal = !passed
    ? 'none'
    : landing.score >= 92
      ? 'gold'
      : landing.score >= 78
        ? 'silver'
        : 'bronze';

  const bests = loadChallengeBests();
  const prev = bests[challenge.id];
  const bestScore = Math.max(prev?.score ?? 0, landing.score);
  const rankOrder: Record<ChallengeMedal, number> = { none: 0, bronze: 1, silver: 2, gold: 3 };
  const bestMedal =
    rankOrder[medal] >= rankOrder[prev?.medal ?? 'none'] ? medal : prev?.medal ?? 'none';

  bests[challenge.id] = { score: bestScore, medal: bestMedal };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(CHALLENGE_KEY, JSON.stringify(bests));
    } catch {
      // Ignore storage errors
    }
  }

  return {
    challengeId: challenge.id,
    passed,
    medal,
    score: landing.score,
    grade: landing.grade,
    sinkFpm: landing.sinkFpm,
    bestScore,
  };
}

export interface ChecklistPhase {
  titleFr: string;
  titleEn: string;
  items: Array<{ id: string; labelFr: string; labelEn: string }>;
}

export function getAircraftChecklists(aircraftId: AircraftId): ChecklistPhase[] {
  const isJet = aircraftId !== 'c172' && aircraftId !== 'dr400' && aircraftId !== 'bonanza' && aircraftId !== 'c130';
  return [
    {
      titleFr: 'Mise en route & Roulage',
      titleEn: 'Start & Taxi',
      items: [
        { id: 'park', labelFr: 'Frein de parc [B] — VÉRIFIÉ', labelEn: 'Parking brake [B] — CHECKED' },
        { id: 'canopy', labelFr: 'Verrière / Porte [K] — FERMÉE', labelEn: 'Canopy / Door [K] — CLOSED' },
        { id: 'flaps_to', labelFr: 'Volets décollage [F] — CRANS 1-2', labelEn: 'Takeoff flaps [F] — SET' },
        { id: 'atis', labelFr: 'Fréquence ATIS & QNH — COLLATIONNÉS', labelEn: 'ATIS & QNH — COPIED' },
      ],
    },
    {
      titleFr: 'Décollage & Montée',
      titleEn: 'Takeoff & Climb',
      items: [
        { id: 'thr', labelFr: isJet ? 'Puissance TO/GA ou PC [T]' : 'Plein gaz continu [Shift]', labelEn: isJet ? 'Thrust TO/GA or AB [T]' : 'Full power [Shift]' },
        { id: 'gear_up', labelFr: 'Vario positif — Rentrer train [G]', labelEn: 'Positive rate — Gear UP [G]' },
        { id: 'flaps_up', labelFr: 'Accélération — Rentrer volets [R]', labelEn: 'Clean speed — Flaps UP [R]' },
      ],
    },
    {
      titleFr: 'Approche & Atterrissage',
      titleEn: 'Approach & Landing',
      items: [
        { id: 'gear_down', labelFr: 'Train d’atterrissage [G] — 3 VERTES', labelEn: 'Landing gear [G] — 3 GREEN' },
        { id: 'flaps_ldg', labelFr: 'Volets atterrissage [F] — COMPLET', labelEn: 'Landing flaps [F] — FULL' },
        { id: 'spd_brk', labelFr: 'Aérofreins [Espace] — ARMÉS', labelEn: 'Speedbrakes [Space] — ARMED' },
        { id: 'rev', labelFr: isJet ? 'Toucher — Inverseurs [Z] & freins' : 'Toucher — Freinage [B]', labelEn: isJet ? 'Touchdown — Reversers [Z] & brakes' : 'Touchdown — Wheel brakes [B]' },
      ],
    },
  ];
}
