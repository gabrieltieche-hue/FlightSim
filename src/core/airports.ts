/**
 * Global ICAO Airport & Iconic Destination Database + Teleport Query Parser.
 * Includes Fableflight's Home Field EBAW (Antwerp), all 17 Challenge Airports,
 * and dynamic registry for 30,000+ OurAirports fields from GlobalWorldDb.
 */

export interface AirportDef {
  icao: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  elevationM: number;
  runwayHeadingDeg: number;
  runwayLengthM: number;
  runwayWidthM: number;
  spawnAltAglM: number;
  spawnSpeedKt: number;
  biomeHint: 'alpine' | 'urban' | 'coastal' | 'desert' | 'tropical';
  regionTag: string;
  hasCustomScenery?: boolean;
}

export const WORLD_AIRPORTS: AirportDef[] = [
  {
    icao: 'EBAW',
    name: 'Antwerp International',
    city: 'Anvers · Flandre',
    country: 'Belgium',
    lat: 51.1901,
    lon: 4.46291,
    elevationM: 12,
    runwayHeadingDeg: 290,
    runwayLengthM: 1507,
    runwayWidthM: 45,
    spawnAltAglM: 380,
    spawnSpeedKt: 135,
    biomeHint: 'urban',
    regionTag: 'Fableflight Scenery · EBAW 3D',
    hasCustomScenery: true,
  },
  {
    icao: 'LFLJ',
    name: 'Courchevel Altiport',
    city: 'Courchevel · Alpes',
    country: 'France',
    lat: 45.3967,
    lon: 6.6347,
    elevationM: 2006,
    runwayHeadingDeg: 220,
    runwayLengthM: 537,
    runwayWidthM: 40,
    spawnAltAglM: 420,
    spawnSpeedKt: 118,
    biomeHint: 'alpine',
    regionTag: 'IGN HD · Alpes',
  },
  {
    icao: 'LFPG',
    name: 'Paris-Charles-de-Gaulle',
    city: 'Paris',
    country: 'France',
    lat: 49.0097,
    lon: 2.5479,
    elevationM: 119,
    runwayHeadingDeg: 266,
    runwayLengthM: 4200,
    runwayWidthM: 60,
    spawnAltAglM: 380,
    spawnSpeedKt: 140,
    biomeHint: 'urban',
    regionTag: 'IGN HD · Île-de-France',
  },
  {
    icao: 'EBBR',
    name: 'Brussels Airport',
    city: 'Bruxelles',
    country: 'Belgium',
    lat: 50.9014,
    lon: 4.4844,
    elevationM: 56,
    runwayHeadingDeg: 250,
    runwayLengthM: 3638,
    runwayWidthM: 45,
    spawnAltAglM: 360,
    spawnSpeedKt: 135,
    biomeHint: 'urban',
    regionTag: 'Sentinel-2 · Brabant',
  },
  {
    icao: 'EHAM',
    name: 'Amsterdam Schiphol',
    city: 'Amsterdam',
    country: 'Netherlands',
    lat: 52.3086,
    lon: 4.7639,
    elevationM: -3,
    runwayHeadingDeg: 267,
    runwayLengthM: 3453,
    runwayWidthM: 45,
    spawnAltAglM: 360,
    spawnSpeedKt: 135,
    biomeHint: 'coastal',
    regionTag: 'Sentinel-2 · Noord-Holland',
  },
  {
    icao: 'EGLC',
    name: 'London City Airport',
    city: 'London',
    country: 'UK',
    lat: 51.5053,
    lon: 0.0553,
    elevationM: 6,
    runwayHeadingDeg: 273,
    runwayLengthM: 1508,
    runwayWidthM: 30,
    spawnAltAglM: 320,
    spawnSpeedKt: 128,
    biomeHint: 'urban',
    regionTag: 'Sentinel-2 · Thames',
  },
  {
    icao: 'LOWI',
    name: 'Innsbruck Kranebitten',
    city: 'Innsbruck · Tyrol',
    country: 'Austria',
    lat: 47.2602,
    lon: 11.344,
    elevationM: 581,
    runwayHeadingDeg: 259,
    runwayLengthM: 2000,
    runwayWidthM: 45,
    spawnAltAglM: 480,
    spawnSpeedKt: 125,
    biomeHint: 'alpine',
    regionTag: 'Sentinel-2 · Tyrol',
  },
  {
    icao: 'VNLK',
    name: 'Tenzing-Hillary Lukla',
    city: 'Lukla · Himalaya',
    country: 'Nepal',
    lat: 27.6878,
    lon: 86.7314,
    elevationM: 2845,
    runwayHeadingDeg: 58,
    runwayLengthM: 527,
    runwayWidthM: 30,
    spawnAltAglM: 550,
    spawnSpeedKt: 120,
    biomeHint: 'alpine',
    regionTag: 'Sentinel-2 · Everest',
  },
  {
    icao: 'VQPR',
    name: 'Paro International',
    city: 'Paro · Himalaya',
    country: 'Bhutan',
    lat: 27.4032,
    lon: 89.4246,
    elevationM: 2235,
    runwayHeadingDeg: 150,
    runwayLengthM: 2265,
    runwayWidthM: 45,
    spawnAltAglM: 520,
    spawnSpeedKt: 132,
    biomeHint: 'alpine',
    regionTag: 'Sentinel-2 · Bhoutan',
  },
  {
    icao: 'KSFO',
    name: 'San Francisco Intl',
    city: 'San Francisco',
    country: 'USA',
    lat: 37.6213,
    lon: -122.379,
    elevationM: 4,
    runwayHeadingDeg: 284,
    runwayLengthM: 3618,
    runwayWidthM: 60,
    spawnAltAglM: 360,
    spawnSpeedKt: 145,
    biomeHint: 'coastal',
    regionTag: 'USGS NAIP · California',
  },
  {
    icao: 'KJFK',
    name: 'John F. Kennedy Intl',
    city: 'New York',
    country: 'USA',
    lat: 40.6413,
    lon: -73.7781,
    elevationM: 4,
    runwayHeadingDeg: 314,
    runwayLengthM: 4423,
    runwayWidthM: 60,
    spawnAltAglM: 420,
    spawnSpeedKt: 145,
    biomeHint: 'urban',
    regionTag: 'USGS NAIP · New York',
  },
  {
    icao: 'KTEX',
    name: 'Telluride Regional',
    city: 'Telluride · Colorado',
    country: 'USA',
    lat: 37.9538,
    lon: -107.9085,
    elevationM: 2765,
    runwayHeadingDeg: 90,
    runwayLengthM: 2167,
    runwayWidthM: 30,
    spawnAltAglM: 460,
    spawnSpeedKt: 118,
    biomeHint: 'alpine',
    regionTag: 'USGS NAIP · Rockies',
  },
  {
    icao: 'TFFJ',
    name: 'Gustaf III Saint-Barthélemy',
    city: 'Saint-Barth',
    country: 'France',
    lat: 17.9044,
    lon: -62.8436,
    elevationM: 15,
    runwayHeadingDeg: 100,
    runwayLengthM: 646,
    runwayWidthM: 25,
    spawnAltAglM: 320,
    spawnSpeedKt: 110,
    biomeHint: 'tropical',
    regionTag: 'IGN HD · Caraïbes',
  },
  {
    icao: 'TNCM',
    name: 'Princess Juliana Intl',
    city: 'Sint Maarten · Maho',
    country: 'Sint Maarten',
    lat: 18.041,
    lon: -63.1089,
    elevationM: 4,
    runwayHeadingDeg: 96,
    runwayLengthM: 2300,
    runwayWidthM: 45,
    spawnAltAglM: 360,
    spawnSpeedKt: 148,
    biomeHint: 'tropical',
    regionTag: 'Sentinel-2 · Maho Beach',
  },
  {
    icao: 'TNCS',
    name: 'Juancho E. Yrausquin',
    city: 'Saba',
    country: 'Caribbean Netherlands',
    lat: 17.6454,
    lon: -63.2206,
    elevationM: 18,
    runwayHeadingDeg: 120,
    runwayLengthM: 400,
    runwayWidthM: 20,
    spawnAltAglM: 310,
    spawnSpeedKt: 95,
    biomeHint: 'tropical',
    regionTag: 'Sentinel-2 · Saba Cliff',
  },
  {
    icao: 'LXGB',
    name: 'Gibraltar International',
    city: 'Gibraltar',
    country: 'Gibraltar',
    lat: 36.1512,
    lon: -5.3497,
    elevationM: 5,
    runwayHeadingDeg: 270,
    runwayLengthM: 1776,
    runwayWidthM: 45,
    spawnAltAglM: 350,
    spawnSpeedKt: 132,
    biomeHint: 'coastal',
    regionTag: 'Sentinel-2 · Détroit',
  },
  {
    icao: 'LPMA',
    name: 'Cristiano Ronaldo Madeira',
    city: 'Funchal · Madère',
    country: 'Portugal',
    lat: 32.6979,
    lon: -16.7745,
    elevationM: 59,
    runwayHeadingDeg: 50,
    runwayLengthM: 2781,
    runwayWidthM: 45,
    spawnAltAglM: 380,
    spawnSpeedKt: 134,
    biomeHint: 'coastal',
    regionTag: 'Sentinel-2 · Madère',
  },
  {
    icao: 'NZQN',
    name: 'Queenstown Airport',
    city: 'Queenstown',
    country: 'New Zealand',
    lat: -45.0211,
    lon: 168.7392,
    elevationM: 357,
    runwayHeadingDeg: 234,
    runwayLengthM: 1891,
    runwayWidthM: 45,
    spawnAltAglM: 460,
    spawnSpeedKt: 128,
    biomeHint: 'alpine',
    regionTag: 'Sentinel-2 · Otago',
  },
  {
    icao: 'RJTT',
    name: 'Tokyo Haneda',
    city: 'Tokyo',
    country: 'Japan',
    lat: 35.5494,
    lon: 139.7798,
    elevationM: 11,
    runwayHeadingDeg: 337,
    runwayLengthM: 3000,
    runwayWidthM: 60,
    spawnAltAglM: 380,
    spawnSpeedKt: 135,
    biomeHint: 'coastal',
    regionTag: 'Sentinel-2 · Kanto',
  },
  {
    icao: 'SBGL',
    name: 'Rio Galeão Intl',
    city: 'Rio de Janeiro',
    country: 'Brazil',
    lat: -22.8099,
    lon: -43.2506,
    elevationM: 9,
    runwayHeadingDeg: 147,
    runwayLengthM: 4000,
    runwayWidthM: 45,
    spawnAltAglM: 410,
    spawnSpeedKt: 135,
    biomeHint: 'tropical',
    regionTag: 'Sentinel-2 · Guanabara',
  },
  {
    icao: 'OMDB',
    name: 'Dubai International',
    city: 'Dubai',
    country: 'UAE',
    lat: 25.2532,
    lon: 55.3657,
    elevationM: 19,
    runwayHeadingDeg: 120,
    runwayLengthM: 4447,
    runwayWidthM: 60,
    spawnAltAglM: 390,
    spawnSpeedKt: 138,
    biomeHint: 'desert',
    regionTag: 'Sentinel-2 · Gulf',
  },
  {
    icao: 'LFMN',
    name: "Nice Côte d'Azur",
    city: 'Nice',
    country: 'France',
    lat: 43.6584,
    lon: 7.2159,
    elevationM: 4,
    runwayHeadingDeg: 43,
    runwayLengthM: 2960,
    runwayWidthM: 45,
    spawnAltAglM: 340,
    spawnSpeedKt: 130,
    biomeHint: 'coastal',
    regionTag: 'IGN HD · Riviera',
  },
];

export type TeleportTarget =
  | { type: 'airport'; airport: AirportDef }
  | { type: 'coords'; lat: number; lon: number; label: string };

export function parseTeleportQuery(raw: string): TeleportTarget | null {
  const q = raw.trim();
  if (!q) return null;

  const coordMatch = q.match(
    /^(-?\d{1,2}(?:\.\d+)?)\s*[,\s;]+\s*(-?\d{1,3}(?:\.\d+)?)$/
  );
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -85 &&
      lat <= 85 &&
      lon >= -180 &&
      lon <= 180
    ) {
      return {
        type: 'coords',
        lat,
        lon,
        label: `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`,
      };
    }
  }

  const upper = q.toUpperCase();
  const exactIcao = WORLD_AIRPORTS.find((a) => a.icao === upper);
  if (exactIcao) return { type: 'airport', airport: exactIcao };

  const lower = q.toLowerCase();
  const fuzzy = WORLD_AIRPORTS.find(
    (a) =>
      a.icao.toLowerCase().includes(lower) ||
      a.name.toLowerCase().includes(lower) ||
      a.city.toLowerCase().includes(lower) ||
      a.country.toLowerCase().includes(lower)
  );
  if (fuzzy) return { type: 'airport', airport: fuzzy };

  return null;
}

export function getAirportByIcao(icao: string): AirportDef {
  return WORLD_AIRPORTS.find((a) => a.icao === icao.toUpperCase()) ?? WORLD_AIRPORTS[0];
}
