import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';

import { parseFfacBuffer, gunzipBytes, ffSmoothstep, ffPulse } from './ffacLoader';
import { parseFfscBuffer } from './ffscLoader';
import { parseFfwtBuffer, queryTurbinesNear } from './ffwtLoader';
import {
  parseAirportsTsv,
  parseNavaidsTsv,
  parseFrequenciesTsv,
  searchGlobalAirports,
  findNearestNavaids,
} from './worldDb';
import {
  computeNavReading,
  createAutopilotState,
  stepAutopilot,
} from './autopilot';
import { gradeLanding, rateLanding } from './flightLog';
import {
  ALL_CHALLENGES,
  TUTORIAL_MISSIONS,
  getAircraftChecklists,
  judgeChallenge,
} from './challenges';
import {
  ALL_LICENCES,
  completeCareerFlight,
  createDefaultCareer,
  generateCareerJobs,
  unlockLicence,
} from './career';
import { getAircraftProfile } from '../core/aircraftProfiles';
import { createInitialFlightState, stepFlightPhysics } from '../physics/flightPhysics';

const BIN_MODELS = [
  'a350',
  'concorde',
  'fa18',
  'f22',
  'f4',
  'g650',
  'sr71',
  'starship',
  'wind_turbine',
];

test('All 9 Blender FFAC .bin.gz models decode cleanly with finite vertices', () => {
  for (const name of BIN_MODELS) {
    const gz = fs.readFileSync(`public/fableflight/${name}.bin.gz`);
    const raw = zlib.gunzipSync(gz);
    const model = parseFfacBuffer(raw);
    assert.ok(model.version === 1 || model.version === 2);
    assert.ok(model.pieces.length >= 8, `${name} should have pieces`);
    const first = model.pieces[0];
    assert.ok(first.vertexCount > 10);
    assert.ok(Number.isFinite(first.positions[0]));
  }
  assert.equal(ffSmoothstep(0, 1, 0.5), 0.5);
  assert.ok(ffPulse(0, 0.2, 0.8, 1.0, 0.5) > 0.99);
});

test('gunzipBytes decompresses real .gz payloads and passes through pre-decompressed buffers', async () => {
  const gz = fs.readFileSync('public/fableflight/concorde.bin.gz');
  const raw = new Uint8Array(zlib.gunzipSync(gz));
  const pass = await gunzipBytes(raw);
  assert.equal(pass, raw);
  const decodedFromGz = await gunzipBytes(new Uint8Array(gz));
  assert.equal(decodedFromGz.byteLength, raw.byteLength);
  assert.equal(String.fromCharCode(decodedFromGz[0], decodedFromGz[1], decodedFromGz[2], decodedFromGz[3]), 'FFAC');
});

test('gunzipBytes decompresses real .gz payloads and passes through pre-decompressed buffers', async () => {
  const gz = fs.readFileSync('public/fableflight/concorde.bin.gz');
  const raw = new Uint8Array(zlib.gunzipSync(gz));
  const pass = await gunzipBytes(raw);
  assert.equal(pass, raw);
  const decodedFromGz = await gunzipBytes(new Uint8Array(gz));
  assert.equal(decodedFromGz.byteLength, raw.byteLength);
  assert.equal(String.fromCharCode(decodedFromGz[0], decodedFromGz[1], decodedFromGz[2], decodedFromGz[3]), 'FFAC');
});

test('EBAW Antwerp handcrafted FFSC v3 pack & global FFWT wind turbines parse cleanly', () => {
  const ebRaw = zlib.gunzipSync(fs.readFileSync('public/fableflight/scenery/ebaw/pack.bin.gz'));
  const eb = parseFfscBuffer('EBAW', ebRaw);
  assert.equal(eb.layers.length, 53);
  assert.equal(eb.mats.length, 69);
  assert.equal(eb.meshes.length, 320);
  assert.equal(eb.insts.length, 3954);

  const wtRaw = zlib.gunzipSync(fs.readFileSync('public/fableflight/wind_turbines.bin.gz'));
  const wtDb = parseFfwtBuffer(wtRaw);
  assert.ok(wtDb.totalCount > 50000);
  const nearAntwerp = queryTurbinesNear(wtDb, 51.19, 4.46, 30, 50);
  assert.ok(nearAntwerp.length > 0);
});

test('Global OurAirports, Navaids & Frequencies TSV databases parse & index EBAW/KSFO', () => {
  const dec = new TextDecoder('utf-8');
  const apRaw = zlib.gunzipSync(fs.readFileSync('public/fableflight/airports.tsv.gz'));
  const navRaw = zlib.gunzipSync(fs.readFileSync('public/fableflight/navaids.tsv.gz'));
  const freqRaw = zlib.gunzipSync(fs.readFileSync('public/fableflight/frequencies.tsv.gz'));

  const { airports, byIdent, grid } = parseAirportsTsv(dec.decode(apRaw));
  const navaids = parseNavaidsTsv(dec.decode(navRaw));
  const frequenciesByIdent = parseFrequenciesTsv(dec.decode(freqRaw));

  assert.ok(airports.length > 25000);
  assert.ok(navaids.length > 5000);
  const ebaw = byIdent.get('EBAW');
  assert.ok(ebaw && ebaw.rwys.length >= 1);
  assert.ok((frequenciesByIdent.get('EBAW')?.length ?? 0) >= 1);

  const db = { airports, byIdent, grid, navaids, frequenciesByIdent };
  const sfoHits = searchGlobalAirports(db, 'KSFO', 5);
  assert.equal(sfoHits[0]?.ident, 'KSFO');

  const navNearEbaw = findNearestNavaids(db, 51.19, 4.46, 80, 10);
  assert.ok(navNearEbaw.length >= 1);
});

test('Autopilot HDG/ALT/APR guidance & VOR/ILS CDI deviation compute accurately', () => {
  const f18 = getAircraftProfile('fa18');
  const st = createInitialFlightState({ x: 0, y: 1200, z: 0 }, 90, 260, false, f18.specs);
  const ap = createAutopilotState(120, 4500, 260);
  ap.on = true;
  ap.at = true;

  const ilsStation = {
    kind: 'ILS' as const,
    ident: '29',
    name: 'EBAW',
    freqKhz: 0,
    lat: 51.19,
    lon: 4.48,
    elevM: 12,
    dme: true,
    courseDeg: 288,
  };
  const nav = computeNavReading(51.19, 4.55, 3937, 288, ilsStation);
  assert.equal(nav.isIls, true);
  assert.equal(nav.toFlag, 'TO');
  assert.ok(nav.distNm > 2);

  const out = stepAutopilot(ap, st, 3937, nav, 1 / 60, 0, 0, f18.approachSpeedKt);
  assert.equal(out.engaged, true);
  assert.ok(out.rollCmd !== null && out.rollCmd > 0); // turn right toward HDG 120 from 090
  assert.ok(out.pitchCmd !== null);
  assert.ok(out.throttleCmd !== null);
});

test('Challenges (17), Tutorials (5), Landing Scoring & Career Flow operate end-to-end', () => {
  assert.equal(ALL_CHALLENGES.length, 17);
  assert.equal(TUTORIAL_MISSIONS.length, 5);
  assert.equal(ALL_LICENCES.length, 10);
  assert.ok(getAircraftChecklists('a350').length === 3);

  assert.equal(gradeLanding(-45, 0), 0); // Butter
  assert.equal(gradeLanding(-140, 0), 1); // Smooth
  assert.equal(gradeLanding(-140, 2), 3); // +2 bounces penalty

  const scoreButter = rateLanding({
    sinkFpm: 45,
    bounces: 0,
    bankDeg: 0.5,
    crabDeg: 1.0,
    offCentreM: 0.4,
    pastThresholdM: 220,
    runwayWidthM: 45,
  });
  assert.ok(scoreButter >= 96);

  const challengeRes = judgeChallenge(ALL_CHALLENGES[0], {
    id: 'test',
    airportIcao: 'EBAW',
    runwayIdent: '29',
    aircraftId: 'c172',
    sinkFpm: 50,
    maxG: 1.15,
    bankDeg: 1,
    crabDeg: 1,
    offCentreM: 0.5,
    pastThresholdM: 180,
    runwayWidthM: 45,
    bounces: 0,
    grade: 0,
    score: scoreButter,
    dateIso: new Date().toISOString(),
    flightTimeSec: 120,
    distanceKm: 4.5,
  });
  assert.equal(challengeRes.passed, true);
  assert.equal(challengeRes.medal, 'gold');

  // Career progression: unlock NGT & complete contract
  let career = createDefaultCareer();
  career = unlockLicence(career, 'NGT');
  assert.equal(career.licences.includes('NGT'), true);
  const jobs = generateCareerJobs('EBAW', 51.19, 4.46, null, career);
  assert.equal(jobs.length, 6);
  career = { ...career, activeJob: jobs[0] };
  const payout = completeCareerFlight(career, {
    id: 'c-1',
    airportIcao: jobs[0].destIcao,
    runwayIdent: '25',
    aircraftId: 'c172',
    sinkFpm: 80,
    maxG: 1.2,
    bankDeg: 1,
    crabDeg: 1,
    offCentreM: 1,
    pastThresholdM: 200,
    runwayWidthM: 45,
    bounces: 0,
    grade: 1,
    score: 94,
    dateIso: new Date().toISOString(),
    flightTimeSec: 450,
    distanceKm: jobs[0].distanceKm,
  });
  assert.equal(payout.matchedJob, true);
  assert.ok(payout.earnedEur >= jobs[0].payoutEur);
});

test('Afterburner & thrust reversers visibly affect acceleration in flightPhysics', () => {
  const fa18 = getAircraftProfile('fa18');
  let milState = createInitialFlightState({ x: 0, y: 1000, z: 0 }, 90, 260, false, fa18.specs);
  let abState = { ...milState };

  for (let i = 0; i < 60; i++) {
    milState = stepFlightPhysics(
      milState,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 1, throttleDirect: 1, brakes: false, airbrake: false, afterburner: false },
      { utcHours: 14, cloudCoverage: 0, windSpeedKt: 0, windDirDeg: 0, turbulence: 0, rainIntensity: 0 },
      0,
      milState.pos.y,
      1 / 60,
      fa18.specs
    );
    abState = stepFlightPhysics(
      abState,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 1, throttleDirect: 1, brakes: false, airbrake: false, afterburner: true },
      { utcHours: 14, cloudCoverage: 0, windSpeedKt: 0, windDirDeg: 0, turbulence: 0, rainIntensity: 0 },
      0,
      abState.pos.y,
      1 / 60,
      fa18.specs
    );
  }
  assert.ok(abState.iasKnots > milState.iasKnots + 3);
});
