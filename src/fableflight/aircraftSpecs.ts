/**
 * Authentic 13-Aircraft Fableflight Fleet Catalogue & Calibrated Flight Specs
 * Faithful port of Fableflight aircraft specs (Mass, Fuel, Wing Area, Span, Thrust,
 * Afterburner, Reversers, Gear Geometry, Eye Coordinates, Paint Projections & Liveries).
 */

import { AircraftSpecs } from '../physics/flightPhysics';

export type FableAircraftId =
  | 'c172'
  | 'dr400'
  | 'bonanza'
  | 'g650'
  | 'a350'
  | 'b747'
  | 'c130'
  | 'concorde'
  | 'fa18'
  | 'f4'
  | 'f22'
  | 'sr71'
  | 'starship';

export interface PaintProjectionConfig {
  jpgUrl: string;
  views: 1 | 3 | 4 | 6;
  span: number;
  length: number;
  centre: [number, number];
  relief: number;
  sheen: number;
}

export interface AircraftLivery {
  id: string;
  name: string;
  swatch: [string, string];
  stillUrl: string;
  paint?: PaintProjectionConfig;
  accentHex?: string;
}

export interface FableAircraftProfile {
  id: FableAircraftId;
  name: string;
  shortName: string;
  category: 'light' | 'airliner' | 'bizjet' | 'transport' | 'fighter' | 'supersonic' | 'rocket';
  categoryLabel: string;
  engineType: 'piston' | 'turboprop' | 'jet' | 'rocket';
  engineCount: number;
  hasAfterburner: boolean;
  hasReverser: boolean;
  hasCanopy: boolean;
  hasChute: boolean;
  hasDroopNose: boolean;
  flapNotchesDeg: number[];
  vneKt: number;
  mmo: number;
  cruiseSpeedKt: number;
  approachSpeedKt: number;
  chaseDistanceM: number;
  chaseHeightM: number;
  titleRadiusM: number;
  eyePos: [number, number, number];
  cgOffsetZ: number;
  modelUrl?: string;
  stillUrl: string;
  liveryAccent: string;
  descriptionFr: string;
  descriptionEn: string;
  specs: AircraftSpecs;
  paint?: PaintProjectionConfig;
  liveries: AircraftLivery[];
  audioSamples?: 'fa18' | 'jet' | 'prop';
}

const KT_TO_MS = 0.514444;

export const FABLE_AIRCRAFT: Record<FableAircraftId, FableAircraftProfile> = {
  a350: {
    id: 'a350',
    name: 'Airbus A350-900',
    shortName: 'A350-900',
    category: 'airliner',
    categoryLabel: 'Long-courrier · Trent XWB',
    engineType: 'jet',
    engineCount: 2,
    hasAfterburner: false,
    hasReverser: true,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 8, 17, 26, 40],
    vneKt: 340,
    mmo: 0.89,
    cruiseSpeedKt: 285,
    approachSpeedKt: 140,
    chaseDistanceM: 76,
    chaseHeightM: 15,
    titleRadiusM: 68,
    eyePos: [-0.53, 1.27, -27.89],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/a350.bin.gz',
    stillUrl: '/fableflight/aircraft/a350.png',
    liveryAccent: '#38bdf8',
    descriptionFr:
      'Long-courrier bicouloir, 220 t. Croisière Mach 0.85 à 41 000 ft, commandes de vol électriques, becs/volets 1/2/3/FULL, inverseurs [Z] et porte passagers [K].',
    descriptionEn:
      'Long-range twin-aisle airliner, 220 t. Mach 0.85 cruise at 35-43,000 ft; fly-by-wire, slats and flaps 1/2/3/FULL, ~140 kt approach.',
    specs: {
      massKg: 220262,
      fuelKg: 110523,
      wingAreaM2: 442.0,
      wingspanM: 64.75,
      aspectRatio: 9.48,
      oswaldEff: 0.85,
      cd0: 0.021,
      maxThrustN: 2 * 374500,
      afterburnerBoost: 1.0,
      reverseFactor: 0.3,
      gearHeightM: 5.25,
      stallAoaDeg: 13.5,
      gLimit: 2.6,
      fbwG: 2.5,
      mcrit: 0.8,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/a350_paint.jpg',
      views: 6,
      span: 66.0,
      length: 68.4,
      centre: [30.93 - 33.4, 8.6 - 5.0],
      relief: 1.0,
      sheen: 0.0,
    },
    liveries: [
      {
        id: 'borealis',
        name: 'Borealis',
        swatch: ['#073042', '#2d9c79'],
        stillUrl: '/fableflight/aircraft/liveries/a350_borealis.png',
        paint: {
          jpgUrl: '/fableflight/a350_borealis.jpg',
          views: 1,
          span: 66.0,
          length: 68.4,
          centre: [30.93 - 33.4, 8.6 - 5.0],
          relief: 1.0,
          sheen: 0.0,
        },
      },
      {
        id: 'caldera',
        name: 'Caldera',
        swatch: ['#3b1510', '#d95b26'],
        stillUrl: '/fableflight/aircraft/liveries/a350_caldera.png',
        paint: {
          jpgUrl: '/fableflight/a350_caldera.jpg',
          views: 1,
          span: 66.0,
          length: 68.4,
          centre: [30.93 - 33.4, 8.6 - 5.0],
          relief: 1.0,
          sheen: 0.0,
        },
      },
      {
        id: 'pelagic',
        name: 'Pelagic',
        swatch: ['#062048', '#1f7fa0'],
        stillUrl: '/fableflight/aircraft/liveries/a350_pelagic.png',
        paint: {
          jpgUrl: '/fableflight/a350_pelagic.jpg',
          views: 1,
          span: 66.0,
          length: 68.4,
          centre: [30.93 - 33.4, 8.6 - 5.0],
          relief: 1.0,
          sheen: 0.0,
        },
      },
      {
        id: 'sunbird',
        name: 'Sunbird',
        swatch: ['#4d2209', '#eab308'],
        stillUrl: '/fableflight/aircraft/liveries/a350_sunbird.png',
        paint: {
          jpgUrl: '/fableflight/a350_sunbird.jpg',
          views: 1,
          span: 66.0,
          length: 68.4,
          centre: [30.93 - 33.4, 8.6 - 5.0],
          relief: 1.0,
          sheen: 0.0,
        },
      },
      {
        id: 'glacier',
        name: 'Glacier',
        swatch: ['#12263f', '#6098bd'],
        stillUrl: '/fableflight/aircraft/liveries/a350_glacier.png',
        paint: {
          jpgUrl: '/fableflight/a350_glacier.jpg',
          views: 1,
          span: 66.0,
          length: 68.4,
          centre: [30.93 - 33.4, 8.6 - 5.0],
          relief: 1.0,
          sheen: 0.0,
        },
      },
      {
        id: 'factory',
        name: 'Prototype',
        swatch: ['#1e3a5f', '#e2e8f0'],
        stillUrl: '/fableflight/aircraft/a350.png',
        paint: {
          jpgUrl: '/fableflight/a350_paint.jpg',
          views: 6,
          span: 66.0,
          length: 68.4,
          centre: [30.93 - 33.4, 8.6 - 5.0],
          relief: 1.0,
          sheen: 0.0,
        },
      },
    ],
    audioSamples: 'jet',
  },

  fa18: {
    id: 'fa18',
    name: 'F/A-18C Hornet',
    shortName: 'F/A-18C',
    category: 'fighter',
    categoryLabel: 'Chasseur embarqué · F404',
    engineType: 'jet',
    engineCount: 2,
    hasAfterburner: true,
    hasReverser: false,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 30, 45],
    vneKt: 750,
    mmo: 1.8,
    cruiseSpeedKt: 380,
    approachSpeedKt: 135,
    chaseDistanceM: 22,
    chaseHeightM: 4.5,
    titleRadiusM: 20,
    eyePos: [0.0, 1.0, -4.55],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/fa18.bin.gz',
    stillUrl: '/fableflight/aircraft/fa18.png',
    liveryAccent: '#64748b',
    descriptionFr:
      'Chasseur embarqué biréacteur, 15,5 t. Commandes électriques limitées à 7,5 g ; [T] postcombustion, [Espace] ou [/] aérofrein dorsal, approche 135 kt.',
    descriptionEn:
      'Twin-engine carrier fighter, 15.5 t. Fly-by-wire holds it to 7.5 g; afterburner, speedbrake, 135 kt carrier approach.',
    specs: {
      massKg: 15500,
      fuelKg: 4900,
      wingAreaM2: 37.16,
      wingspanM: 12.3,
      aspectRatio: 4.07,
      oswaldEff: 0.78,
      cd0: 0.022,
      maxThrustN: 2 * 44000,
      afterburnerBoost: 1.8,
      reverseFactor: 0,
      gearHeightM: 2.02,
      stallAoaDeg: 24.0,
      gLimit: 9.0,
      fbwG: 7.5,
      mcrit: 0.85,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/fa18_paint.jpg',
      views: 3,
      span: 13.2,
      length: 19.8,
      centre: [0.4, 1.0],
      relief: 1.0,
      sheen: 0.0,
    },
    liveries: [
      {
        id: 'navy',
        name: 'Tactical Grey',
        swatch: ['#475569', '#94a3b8'],
        stillUrl: '/fableflight/aircraft/fa18.png',
      },
    ],
    audioSamples: 'fa18',
  },

  f22: {
    id: 'f22',
    name: 'F-22A Raptor',
    shortName: 'F-22A',
    category: 'fighter',
    categoryLabel: 'Supériorité aérienne · F119',
    engineType: 'jet',
    engineCount: 2,
    hasAfterburner: true,
    hasReverser: false,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 20, 35],
    vneKt: 800,
    mmo: 2.25,
    cruiseSpeedKt: 430,
    approachSpeedKt: 142,
    chaseDistanceM: 25,
    chaseHeightM: 5.0,
    titleRadiusM: 22,
    eyePos: [0.0, 1.04, -5.2],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/f22.bin.gz',
    stillUrl: '/fableflight/aircraft/f22.png',
    liveryAccent: '#94a3b8',
    descriptionFr:
      'Chasseur furtif à poussée vectorielle, 25 t. Supercroisière supersonique sans postcombustion en altitude, facteur de charge 9 g.',
    descriptionEn:
      'Twin-engine stealth fighter, 25 t. Fly-by-wire holds it to 9 g; supersonic without afterburner up high.',
    specs: {
      massKg: 25300,
      fuelKg: 8200,
      wingAreaM2: 78.04,
      wingspanM: 13.56,
      aspectRatio: 2.36,
      oswaldEff: 0.76,
      cd0: 0.02,
      maxThrustN: 2 * 115700,
      afterburnerBoost: 1.35,
      reverseFactor: 0,
      gearHeightM: 2.15,
      stallAoaDeg: 32.0,
      gLimit: 10.5,
      fbwG: 9.0,
      mcrit: 0.88,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/f22_paint.jpg',
      views: 4,
      span: 14.4,
      length: 21.6,
      centre: [0.4, 1.0],
      relief: 1.0,
      sheen: 0.0,
    },
    liveries: [
      {
        id: 'raptor',
        name: 'Raptor Camo',
        swatch: ['#334155', '#64748b'],
        stillUrl: '/fableflight/aircraft/f22.png',
      },
    ],
    audioSamples: 'fa18',
  },

  concorde: {
    id: 'concorde',
    name: 'Aérospatiale/BAC Concorde',
    shortName: 'Concorde',
    category: 'supersonic',
    categoryLabel: 'Supersonique Mach 2 · Olympus 593',
    engineType: 'jet',
    engineCount: 4,
    hasAfterburner: true,
    hasReverser: true,
    hasCanopy: false,
    hasChute: false,
    hasDroopNose: true,
    flapNotchesDeg: [0, 5, 12.5],
    vneKt: 530,
    mmo: 2.04,
    cruiseSpeedKt: 420,
    approachSpeedKt: 162,
    chaseDistanceM: 64,
    chaseHeightM: 12,
    titleRadiusM: 58,
    eyePos: [-0.42, 0.6, -23.15],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/concorde.bin.gz',
    stillUrl: '/fableflight/aircraft/concorde.png',
    liveryAccent: '#f8fafc',
    descriptionFr:
      'Supersonique de ligne quadriréacteur, 137 t. Mach 2 à 55 000 ft ; [F] abaisse le nez articulé (5° décollage, 12,5° approche), [T] réchauffe.',
    descriptionEn:
      'Four-engine supersonic airliner, 137 t. Mach 2 at 55,000 ft; F droops the nose (5° takeoff, 12.5° approach).',
    specs: {
      massKg: 136500,
      fuelKg: 95680,
      wingAreaM2: 358.25,
      wingspanM: 25.6,
      aspectRatio: 1.83,
      oswaldEff: 0.72,
      cd0: 0.019,
      maxThrustN: 4 * 140000,
      afterburnerBoost: 1.21,
      reverseFactor: 0.3,
      gearHeightM: 5.6,
      stallAoaDeg: 25.0,
      gLimit: 2.6,
      mcrit: 0.93,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/concorde_paint.jpg',
      views: 4,
      span: 44.0,
      length: 66.0,
      centre: [2.17, 1.0],
      relief: 1.0,
      sheen: 0.0,
    },
    liveries: [
      {
        id: 'classic',
        name: 'Supersonic White',
        swatch: ['#f8fafc', '#1e293b'],
        stillUrl: '/fableflight/aircraft/concorde.png',
      },
    ],
    audioSamples: 'jet',
  },

  sr71: {
    id: 'sr71',
    name: 'SR-71A Blackbird',
    shortName: 'SR-71A',
    category: 'supersonic',
    categoryLabel: 'Stratosphérique Mach 3.2 · J58',
    engineType: 'jet',
    engineCount: 2,
    hasAfterburner: true,
    hasReverser: false,
    hasCanopy: true,
    hasChute: true,
    hasDroopNose: false,
    flapNotchesDeg: [0],
    vneKt: 500,
    mmo: 3.3,
    cruiseSpeedKt: 450,
    approachSpeedKt: 175,
    chaseDistanceM: 38,
    chaseHeightM: 7.5,
    titleRadiusM: 35,
    eyePos: [0.0, 0.95, -14.3],
    cgOffsetZ: 3.3,
    modelUrl: '/fableflight/sr71.bin.gz',
    stillUrl: '/fableflight/aircraft/sr71.png',
    liveryAccent: '#334155',
    descriptionFr:
      'Avion de reconnaissance Mach 3,2 à 80 000 ft, 50 t. Cônes d’entrée d’air dynamiques selon le Mach et parachute-frein au sol.',
    descriptionEn:
      'Two-seat Mach 3 reconnaissance aircraft, 50 t. Mach 3.2 at 80,000 ft, dynamic inlet spikes, drag chute on landing.',
    specs: {
      massKg: 50500,
      fuelKg: 36500,
      wingAreaM2: 170.0,
      wingspanM: 16.94,
      aspectRatio: 1.69,
      oswaldEff: 0.72,
      cd0: 0.017,
      maxThrustN: 2 * 80070,
      afterburnerBoost: 1.42,
      reverseFactor: 0,
      gearHeightM: 2.3,
      stallAoaDeg: 24.0,
      gLimit: 3.5,
      mcrit: 0.92,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/sr71_paint.jpg',
      views: 4,
      span: 24.0,
      length: 36.0,
      centre: [1.63 + 3.3, 1.0],
      relief: 12.0,
      sheen: 0.3,
    },
    liveries: [
      {
        id: 'blackbird',
        name: 'Titanium Black',
        swatch: ['#0f172a', '#ef4444'],
        stillUrl: '/fableflight/aircraft/sr71.png',
      },
    ],
    audioSamples: 'fa18',
  },

  f4: {
    id: 'f4',
    name: 'F-4E Phantom II',
    shortName: 'F-4E',
    category: 'fighter',
    categoryLabel: 'Chasseur-bombardier · J79',
    engineType: 'jet',
    engineCount: 2,
    hasAfterburner: true,
    hasReverser: false,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 30, 60],
    vneKt: 750,
    mmo: 2.23,
    cruiseSpeedKt: 360,
    approachSpeedKt: 150,
    chaseDistanceM: 23,
    chaseHeightM: 4.5,
    titleRadiusM: 21,
    eyePos: [0.0, 1.08, -5.1],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/f4.bin.gz',
    stillUrl: '/fableflight/aircraft/f4.png',
    liveryAccent: '#65a30d',
    descriptionFr:
      'Chasseur biplace biréacteur, 17 t. Pilotage mécanique direct sans commandes électriques : surveillez les g et l’incidence ; approche 150 kt.',
    descriptionEn:
      'Twin-engine two-seat fighter, 17 t. Pure mechanical controls without FBW; 150 kt approach.',
    specs: {
      massKg: 16900,
      fuelKg: 5879,
      wingAreaM2: 49.2,
      wingspanM: 11.7,
      aspectRatio: 2.78,
      oswaldEff: 0.74,
      cd0: 0.024,
      maxThrustN: 2 * 52960,
      afterburnerBoost: 1.5,
      reverseFactor: 0,
      gearHeightM: 2.05,
      stallAoaDeg: 20.5,
      gLimit: 8.5,
      mcrit: 0.85,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/f4_paint.jpg',
      views: 4,
      span: 13.2,
      length: 19.8,
      centre: [0.4, 1.0],
      relief: 1.0,
      sheen: 0.0,
    },
    liveries: [
      {
        id: 'sea',
        name: 'SEA Camo',
        swatch: ['#3f6212', '#78716c'],
        stillUrl: '/fableflight/aircraft/f4.png',
      },
    ],
    audioSamples: 'fa18',
  },

  g650: {
    id: 'g650',
    name: 'Gulfstream G650',
    shortName: 'G650',
    category: 'bizjet',
    categoryLabel: 'Jet d’affaires long-courrier · BR725',
    engineType: 'jet',
    engineCount: 2,
    hasAfterburner: false,
    hasReverser: true,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 10, 20, 39],
    vneKt: 340,
    mmo: 0.925,
    cruiseSpeedKt: 270,
    approachSpeedKt: 130,
    chaseDistanceM: 34,
    chaseHeightM: 7.0,
    titleRadiusM: 32,
    eyePos: [-0.52, 0.78, -11.35],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/g650.bin.gz',
    stillUrl: '/fableflight/aircraft/g650.png',
    liveryAccent: '#f59e0b',
    descriptionFr:
      'Jet d’affaires très long rayon, 36 t. Croisière Mach 0.85-0.90 à 45 000 ft, volets 10/20/39°, inverseurs [Z] et escalier intégré [K].',
    descriptionEn:
      'Twin-engine long-range business jet, 36 t. Mach 0.85-0.90 cruise, flaps 10/20/39, ~130 kt approach.',
    specs: {
      massKg: 35334,
      fuelKg: 20048,
      wingAreaM2: 119.2,
      wingspanM: 30.36,
      aspectRatio: 7.73,
      oswaldEff: 0.84,
      cd0: 0.022,
      maxThrustN: 2 * 75200,
      afterburnerBoost: 1.0,
      reverseFactor: 0.3,
      gearHeightM: 2.65,
      stallAoaDeg: 14.6,
      gLimit: 2.6,
      fbwG: 2.5,
      mcrit: 0.8,
      isJet: true,
    },
    paint: {
      jpgUrl: '/fableflight/g650_paint.jpg',
      views: 4,
      span: 31.4,
      length: 31.8,
      centre: [14.35 - 15.2, 3.9 - 2.55],
      relief: 1.0,
      sheen: 0.0,
    },
    liveries: [
      {
        id: 'stripe',
        name: 'Signature',
        swatch: ['#f8fafc', '#1e3a8a'],
        stillUrl: '/fableflight/aircraft/g650.png',
        paint: {
          jpgUrl: '/fableflight/g650_paint.jpg',
          views: 4,
          span: 31.4,
          length: 31.8,
          centre: [14.35 - 15.2, 3.9 - 2.55],
          relief: 1.0,
          sheen: 0.0,
        },
      },
      {
        id: 'plain',
        name: 'Blanc pur',
        swatch: ['#e2e8f0', '#94a3b8'],
        stillUrl: '/fableflight/aircraft/g650.png',
        paint: {
          jpgUrl: '/fableflight/g650_plain.jpg',
          views: 4,
          span: 31.4,
          length: 31.8,
          centre: [14.35 - 15.2, 3.9 - 2.55],
          relief: 1.0,
          sheen: 0.0,
        },
      },
    ],
    audioSamples: 'jet',
  },

  b747: {
    id: 'b747',
    name: 'Boeing 747-400',
    shortName: 'B747-400',
    category: 'airliner',
    categoryLabel: 'Quadriréacteur gros-porteur · CF6',
    engineType: 'jet',
    engineCount: 4,
    hasAfterburner: false,
    hasReverser: true,
    hasCanopy: false,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 1, 5, 10, 20, 25, 30],
    vneKt: 365,
    mmo: 0.92,
    cruiseSpeedKt: 275,
    approachSpeedKt: 150,
    chaseDistanceM: 82,
    chaseHeightM: 16.5,
    titleRadiusM: 76,
    eyePos: [-0.55, 2.9, -29.2],
    cgOffsetZ: 0,
    stillUrl: '/fableflight/aircraft/747.png',
    liveryAccent: '#0ea5e9',
    descriptionFr:
      'Gros-porteur quadriréacteur légendaire, 290 t. Inertie importante, croisière Mach 0.85 et approche stabilisée à 150 kt.',
    descriptionEn:
      'Four-engine wide-body airliner, 290 t. Heavy and stately; Mach 0.85 cruise, 150 kt approach.',
    specs: {
      massKg: 290000,
      fuelKg: 174000,
      wingAreaM2: 541.2,
      wingspanM: 64.44,
      aspectRatio: 7.67,
      oswaldEff: 0.82,
      cd0: 0.024,
      maxThrustN: 4 * 252000,
      afterburnerBoost: 1.0,
      reverseFactor: 0.35,
      gearHeightM: 5.1,
      stallAoaDeg: 14.2,
      gLimit: 2.6,
      mcrit: 0.78,
      isJet: true,
    },
    liveries: [
      {
        id: 'classic',
        name: 'Horizon Cargo/Pax',
        swatch: ['#0f2b4c', '#0284c7'],
        stillUrl: '/fableflight/aircraft/747.png',
      },
    ],
    audioSamples: 'jet',
  },

  c130: {
    id: 'c130',
    name: 'Lockheed C-130H Hercules',
    shortName: 'C-130H',
    category: 'transport',
    categoryLabel: 'Transport tactique · 4× Allison T56',
    engineType: 'turboprop',
    engineCount: 4,
    hasAfterburner: false,
    hasReverser: true,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 20, 50, 100],
    vneKt: 290,
    mmo: 0.62,
    cruiseSpeedKt: 215,
    approachSpeedKt: 118,
    chaseDistanceM: 46,
    chaseHeightM: 9.5,
    titleRadiusM: 42,
    eyePos: [-0.52, 0.85, -12.6],
    cgOffsetZ: 0,
    stillUrl: '/fableflight/aircraft/c130.png',
    liveryAccent: '#84cc16',
    descriptionFr:
      'Quadriturbopropulseur tactique robuste, 56 t. Décollages et atterrissages courts sur terrains sommaires ; rampe cargo arrière.',
    descriptionEn:
      'Four-engine tactical turboprop transport, 56 t. Built for short rough strips; rear cargo ramp.',
    specs: {
      massKg: 56000,
      fuelKg: 19600,
      wingAreaM2: 162.1,
      wingspanM: 40.41,
      aspectRatio: 10.07,
      oswaldEff: 0.81,
      cd0: 0.029,
      maxThrustN: 4 * 24500,
      afterburnerBoost: 1.0,
      reverseFactor: 0.35,
      gearHeightM: 3.15,
      stallAoaDeg: 15.5,
      gLimit: 3.0,
      isJet: false,
    },
    liveries: [
      {
        id: 'tactical',
        name: 'Tactical Olive',
        swatch: ['#3f6212', '#a3e635'],
        stillUrl: '/fableflight/aircraft/c130.png',
      },
    ],
    audioSamples: 'prop',
  },

  bonanza: {
    id: 'bonanza',
    name: 'Beechcraft Bonanza A36',
    shortName: 'Bonanza',
    category: 'light',
    categoryLabel: 'Monomoteur rapide · 300 hp',
    engineType: 'piston',
    engineCount: 1,
    hasAfterburner: false,
    hasReverser: false,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 12, 30],
    vneKt: 203,
    mmo: 0.45,
    cruiseSpeedKt: 165,
    approachSpeedKt: 82,
    chaseDistanceM: 16,
    chaseHeightM: 3.2,
    titleRadiusM: 15,
    eyePos: [-0.28, 0.44, -0.95],
    cgOffsetZ: 0,
    stillUrl: '/fableflight/aircraft/bonanza.png',
    liveryAccent: '#e11d48',
    descriptionFr:
      'Monomoteur 6 places, 300 ch, train rentrant. Rapide, homogène et précis en croisière à 170 kt.',
    descriptionEn:
      'Six-seat single, 300 hp, retractable gear. Solid, quick and well harmonised: 170 kt cruise.',
    specs: {
      massKg: 1404,
      fuelKg: 201,
      wingAreaM2: 16.82,
      wingspanM: 10.21,
      aspectRatio: 6.2,
      oswaldEff: 0.82,
      cd0: 0.027,
      maxThrustN: 4200,
      gearHeightM: 1.38,
      stallAoaDeg: 15.2,
      gLimit: 4.6,
      isJet: false,
    },
    liveries: [
      {
        id: 'classic',
        name: 'Crimson Gold',
        swatch: ['#f8fafc', '#dc2626'],
        stillUrl: '/fableflight/aircraft/bonanza.png',
      },
    ],
    audioSamples: 'prop',
  },

  c172: {
    id: 'c172',
    name: 'Cessna 172 Skyhawk RG',
    shortName: 'C172 RG',
    category: 'light',
    categoryLabel: 'École & tourisme · 180 hp',
    engineType: 'piston',
    engineCount: 1,
    hasAfterburner: false,
    hasReverser: false,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 10, 20, 30],
    vneKt: 163,
    mmo: 0.35,
    cruiseSpeedKt: 118,
    approachSpeedKt: 65,
    chaseDistanceM: 15,
    chaseHeightM: 3.0,
    titleRadiusM: 14,
    eyePos: [-0.26, 0.38, -0.55],
    cgOffsetZ: 0,
    stillUrl: '/fableflight/aircraft/c172.png',
    liveryAccent: '#2563eb',
    descriptionFr:
      'Quadriplace aile haute emblématique, 180 ch, train rentrant. Tolérant, stable et idéal pour l’écolage ou les défis de précision.',
    descriptionEn:
      'Four-seat single, 180 hp, retractable gear. Forgiving and steady: 125 kt cruise.',
    specs: {
      massKg: 1100,
      fuelKg: 169,
      wingAreaM2: 16.2,
      wingspanM: 11.0,
      aspectRatio: 7.47,
      oswaldEff: 0.8,
      cd0: 0.028,
      maxThrustN: 3100,
      gearHeightM: 1.42,
      stallAoaDeg: 15.6,
      gLimit: 4.6,
      isJet: false,
    },
    liveries: [
      {
        id: 'skyhawk',
        name: 'Azure Trainer',
        swatch: ['#f1f5f9', '#2563eb'],
        stillUrl: '/fableflight/aircraft/c172.png',
      },
    ],
    audioSamples: 'prop',
  },

  dr400: {
    id: 'dr400',
    name: 'Robin DR400-180',
    shortName: 'DR400',
    category: 'light',
    categoryLabel: 'Tourisme & montagne · 180 hp',
    engineType: 'piston',
    engineCount: 1,
    hasAfterburner: false,
    hasReverser: false,
    hasCanopy: true,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0, 15, 60],
    vneKt: 166,
    mmo: 0.35,
    cruiseSpeedKt: 120,
    approachSpeedKt: 62,
    chaseDistanceM: 14.5,
    chaseHeightM: 2.9,
    titleRadiusM: 13.5,
    eyePos: [-0.26, 0.35, -0.52],
    cgOffsetZ: 0,
    stillUrl: '/fableflight/aircraft/dr400.png',
    liveryAccent: '#ef4444',
    descriptionFr:
      'Quadriplace français à ailes brisées et train fixe, 180 ch. Léger aux commandes avec volets à 60° pour Courchevel et Lukla.',
    descriptionEn:
      'French four-seat wooden tourer, 180 hp, fixed gear. Light controls; 60° flaps for steep mountain approaches.',
    specs: {
      massKg: 900,
      fuelKg: 137,
      wingAreaM2: 13.6,
      wingspanM: 8.72,
      aspectRatio: 5.59,
      oswaldEff: 0.79,
      cd0: 0.027,
      maxThrustN: 2700,
      gearHeightM: 1.32,
      stallAoaDeg: 15.8,
      gLimit: 3.9,
      isJet: false,
    },
    liveries: [
      {
        id: 'alpine',
        name: 'Tricolore Alpin',
        swatch: ['#f8fafc', '#dc2626'],
        stillUrl: '/fableflight/aircraft/dr400.png',
      },
    ],
    audioSamples: 'prop',
  },

  starship: {
    id: 'starship',
    name: 'SpaceX Starship',
    shortName: 'Starship',
    category: 'rocket',
    categoryLabel: 'Lanceur orbital 121 m · 33× Raptor',
    engineType: 'rocket',
    engineCount: 33,
    hasAfterburner: true,
    hasReverser: false,
    hasCanopy: false,
    hasChute: false,
    hasDroopNose: false,
    flapNotchesDeg: [0],
    vneKt: 2500,
    mmo: 12.0,
    cruiseSpeedKt: 520,
    approachSpeedKt: 190,
    chaseDistanceM: 135,
    chaseHeightM: 28,
    titleRadiusM: 120,
    eyePos: [0.0, 5.2, -50.0],
    cgOffsetZ: 0,
    modelUrl: '/fableflight/starship.bin.gz',
    stillUrl: '/fableflight/aircraft/starship.png',
    liveryAccent: '#e2e8f0',
    descriptionFr:
      'Fusée bicorps en acier inoxydable de 121 m et 5 000 t sur le pas de tir. 33 moteurs Raptor (73,5 MN), ailerons aérodynamiques et séparation d’étage.',
    descriptionEn:
      'Two-stage stainless-steel rocket, 121 m and 5,000 t. 33 Raptor engines (73.5 MN), grid fins, flaps and stage separation.',
    specs: {
      massKg: 4975000,
      fuelKg: 3400000,
      wingAreaM2: 63.6,
      wingspanM: 18.0,
      aspectRatio: 1.5,
      oswaldEff: 0.65,
      cd0: 0.22,
      maxThrustN: 73500000,
      afterburnerBoost: 1.0,
      gearHeightM: 24.0,
      stallAoaDeg: 45.0,
      gLimit: 6.0,
      isJet: true,
    },
    liveries: [
      {
        id: 'stainless',
        name: 'Stainless / Heatshield',
        swatch: ['#94a3b8', '#0f172a'],
        stillUrl: '/fableflight/aircraft/starship.png',
      },
    ],
    audioSamples: 'fa18',
  },
};

export type AircraftId = FableAircraftId;
export type AircraftProfile = FableAircraftProfile;

export const AIRCRAFT_LIST: FableAircraftProfile[] = [
  FABLE_AIRCRAFT.a350,
  FABLE_AIRCRAFT.fa18,
  FABLE_AIRCRAFT.f22,
  FABLE_AIRCRAFT.concorde,
  FABLE_AIRCRAFT.g650,
  FABLE_AIRCRAFT.sr71,
  FABLE_AIRCRAFT.f4,
  FABLE_AIRCRAFT.b747,
  FABLE_AIRCRAFT.c130,
  FABLE_AIRCRAFT.bonanza,
  FABLE_AIRCRAFT.c172,
  FABLE_AIRCRAFT.dr400,
  FABLE_AIRCRAFT.starship,
];

const ALIAS_MAP: Record<string, FableAircraftId> = {
  a320neo: 'a350',
  a380: 'b747',
  tbm960: 'bonanza',
  '747': 'b747',
  f18: 'fa18',
  'fa-18': 'fa18',
  'f-4': 'f4',
  'f-22': 'f22',
  'sr-71': 'sr71',
  blackbird: 'sr71',
};

export function getAircraftProfile(id: string | null | undefined): FableAircraftProfile {
  if (!id) return FABLE_AIRCRAFT.a350;
  const lower = id.toLowerCase();
  if (lower in FABLE_AIRCRAFT) {
    return FABLE_AIRCRAFT[lower as FableAircraftId];
  }
  const alias = ALIAS_MAP[lower];
  if (alias) return FABLE_AIRCRAFT[alias];
  return FABLE_AIRCRAFT.a350;
}

/** Keep compatibility export name for existing imports if needed */
export const AIRCRAFT_PROFILES = FABLE_AIRCRAFT;
export const LEGACY_KT_TO_MS = KT_TO_MS;
