/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CameraMode,
  FlightEngine,
  SimPhase,
  TelemetrySnapshot,
} from './engine/FlightEngine';
import { QualityPresetId, loadSavedQualityPreset } from './engine/qualityPresets';
import { AirportDef, TeleportTarget, getAirportByIcao } from './core/airports';
import { AircraftId, getAircraftProfile } from './core/aircraftProfiles';
import { WeatherParams } from './physics/flightPhysics';
import { createAutopilotState } from './fableflight/autopilot';
import { GlobalWorldDb, globalAirportToAirportDef } from './fableflight/worldDb';
import {
  ChallengeAttemptResult,
  ChallengeDef,
  TutorialMission,
  judgeChallenge,
} from './fableflight/challenges';
import {
  CareerJob,
  CareerState,
  completeCareerFlight,
  loadCareerState,
  saveCareerState,
} from './fableflight/career';
import { LandingRecord, saveLandingToLogbook } from './fableflight/flightLog';
import { LocaleLang, loadLocales } from './fableflight/locales';
import { TitleScreen } from './components/TitleScreen';
import { FlightHUD } from './components/FlightHUD';
import { FlightDock } from './components/FlightDock';
import { DrawerTab, InFlightDrawer } from './components/InFlightDrawer';
import { FlightModals } from './components/FlightModals';

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  iasKnots: 165,
  tasKnots: 172,
  mach: 0.26,
  altFt: 1520,
  aglFt: 1480,
  headingDeg: 288,
  pitchDeg: 2.2,
  rollDeg: 0,
  vsFpm: 0,
  aoaDeg: 2.2,
  gForce: 1.0,
  throttlePct: 68,
  flapsIndex: 0,
  gearDown: false,
  brakes: false,
  parkingBrake: false,
  airbrake: false,
  afterburner: false,
  reverser: false,
  canopy: false,
  fuelPct: 100,
  simRate: 1,
  stalled: false,
  onGround: false,
  lat: 51.1894,
  lon: 4.4603,
  distanceKm: 1.8,
  maxAltFt: 1520,
  flightTimeSec: 0,
  backendLabel: 'WebGPU',
  dataSourceLabel: 'Ortho HD · Synthèse',
  loadedTiles: 0,
  aircraftId: 'a350',
  aircraftName: 'Airbus A350-900',
  liveryId: 'borealis',
  nearestAirportIcao: 'EBAW',
  nearestAirportDistKm: 1.8,
  nearestAirportBearingDeg: 288,
  ap: createAutopilotState(288, 1520, 165),
  nav: {
    station: null,
    distNm: 0,
    bearingDeg: 0,
    radialDeg: 0,
    cdiDots: 0,
    gsDots: 0,
    toFlag: 'OFF',
    isIls: false,
  },
  atcFreqLabel: 'EBAW TWR 118.400',
  atcPhase: 'approach',
  atcSubtitle: null,
  replayActive: false,
  replayPlaying: false,
  replayProgress: 1,
  replayDurationSec: 0,
  qualityPreset: 'auto',
  resolvedQualityId: 'high',
  trafficContacts: [],
};

export default function App() {
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<FlightEngine | null>(null);

  const [lang, setLang] = useState<LocaleLang>('fr');
  const [phase, setPhase] = useState<SimPhase>('title');
  const [selectedIcao, setSelectedIcao] = useState<string>('EBAW');
  const [selectedAirportDef, setSelectedAirportDef] = useState<AirportDef>(() =>
    getAirportByIcao('EBAW')
  );
  const [selectedAircraftId, setSelectedAircraftId] = useState<AircraftId>('a350');
  const [selectedLiveryId, setSelectedLiveryId] = useState<string>('borealis');
  const [startOnRunway, setStartOnRunway] = useState<boolean>(false);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [mouseYokeEnabled, setMouseYokeEnabled] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string>('');
  const [worldDb, setWorldDb] = useState<GlobalWorldDb | null>(null);
  const [qualityPreset, setQualityPreset] = useState<QualityPresetId>(() => loadSavedQualityPreset());

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('atc');

  const [career, setCareer] = useState<CareerState>(() => loadCareerState());
  const careerRef = useRef<CareerState>(career);
  careerRef.current = career;

  const [activeChallenge, setActiveChallenge] = useState<ChallengeDef | null>(null);
  const activeChallengeRef = useRef<ChallengeDef | null>(null);
  activeChallengeRef.current = activeChallenge;

  const [activeTutorial, setActiveTutorial] = useState<TutorialMission | null>(null);
  const [landingSummary, setLandingSummary] = useState<LandingRecord | null>(null);
  const [challengeResult, setChallengeResult] = useState<ChallengeAttemptResult | null>(null);
  const [careerPayout, setCareerPayout] = useState<{
    earnedEur: number;
    earnedXp: number;
    matchedJob: boolean;
  } | null>(null);

  const [weather, setWeather] = useState<WeatherParams>({
    utcHours: 14.5,
    cloudCoverage: 0.32,
    windSpeedKt: 10,
    windDirDeg: 260,
    turbulence: 0.14,
    rainIntensity: 0,
  });

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    void loadLocales();
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(''), 3400);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  const handleLanding = useCallback((record: LandingRecord) => {
    saveLandingToLogbook(record);
    setLandingSummary(record);

    const ch = activeChallengeRef.current;
    if (ch) {
      const res = judgeChallenge(ch, record);
      setChallengeResult(res);
    } else {
      setChallengeResult(null);
    }

    if (careerRef.current.activeJob || !ch) {
      const payout = completeCareerFlight(careerRef.current, record);
      setCareer(payout.nextCareer);
      if (careerRef.current.activeJob) {
        setCareerPayout({
          earnedEur: payout.earnedEur,
          earnedXp: payout.earnedXp,
          matchedJob: payout.matchedJob,
        });
      } else {
        setCareerPayout(null);
      }
    }
  }, []);

  // Mount Three.js WebGPU/WebGL2 Engine once
  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return;

    const params = new URLSearchParams(window.location.search);
    const autoStart = params.get('autostart') === '1';
    const startRunway = params.get('startMode') === 'runway';
    const initialIcao = (params.get('icao') || 'EBAW').toUpperCase();
    const initialAcProf = getAircraftProfile(params.get('aircraft') || 'a350');
    setSelectedIcao(initialIcao);
    setSelectedAirportDef(getAirportByIcao(initialIcao));
    setSelectedAircraftId(initialAcProf.id);
    setSelectedLiveryId(initialAcProf.liveries[0]?.id ?? '');
    setStartOnRunway(startRunway);

    const engine = new FlightEngine(
      container,
      initialIcao,
      {
        onTelemetry: (snap) => setTelemetry(snap),
        onPhaseChange: (nextPhase) => {
          setPhase(nextPhase);
          if (nextPhase !== 'playing') {
            setDrawerOpen(false);
          }
        },
        onCameraModeChange: (nextCam) => setCameraMode(nextCam),
        onToast: (msg) => showToast(msg),
        onLanding: (rec) => handleLanding(rec),
        onDrawerHotkey: (mode) => {
          setDrawerTab((prevTab) => {
            const target: DrawerTab = mode === 'map' ? 'map' : 'atc';
            setDrawerOpen((wasOpen) => !(wasOpen && prevTab === target));
            return target;
          });
        },
        onWorldDbLoaded: (db) => setWorldDb(db),
      },
      initialAcProf.id,
      startRunway
    );
    engineRef.current = engine;

    let cancelled = false;
    void engine.init().then(() => {
      if (cancelled) return;
      if (autoStart) {
        engine.setPhase('playing');
      } else {
        document.body.dataset.state = 'title';
      }
    });

    return () => {
      cancelled = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, [showToast, handleLanding]);

  // Keyboard shortcut [H] for hiding/showing bottom dock
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'KeyH' && !e.repeat && phase === 'playing') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase]);

  const handleToggleLang = useCallback(() => {
    setLang((prev) => {
      const next: LocaleLang = prev === 'fr' ? 'en' : 'fr';
      engineRef.current?.setLanguage(next);
      return next;
    });
  }, []);

  const handleSelectAirport = useCallback(
    (airport: AirportDef) => {
      setSelectedIcao(airport.icao);
      setSelectedAirportDef(airport);
      engineRef.current?.spawnAtAirport(airport, startOnRunway);
    },
    [startOnRunway]
  );

  const handleSelectAircraft = useCallback((id: AircraftId) => {
    const prof = getAircraftProfile(id);
    setSelectedAircraftId(prof.id);
    setSelectedLiveryId(prof.liveries[0]?.id ?? '');
    engineRef.current?.setAircraftProfile(prof.id);
  }, []);

  const handleSelectLivery = useCallback((liveryId: string) => {
    setSelectedLiveryId(liveryId);
    engineRef.current?.setLivery(liveryId);
  }, []);

  const handleToggleRunwayStart = useCallback(
    (onRunway: boolean) => {
      setStartOnRunway(onRunway);
      engineRef.current?.spawnAtAirport(selectedAirportDef, onRunway);
    },
    [selectedAirportDef]
  );

  const handleStartFlight = useCallback(() => {
    setActiveChallenge(null);
    setActiveTutorial(null);
    setLandingSummary(null);
    setChallengeResult(null);
    setCareerPayout(null);
    engineRef.current?.setPhase('playing');
  }, []);

  const handleLaunchChallenge = useCallback((ch: ChallengeDef) => {
    setActiveChallenge(ch);
    setActiveTutorial(null);
    setLandingSummary(null);
    setChallengeResult(null);
    setCareerPayout(null);
    setSelectedIcao(ch.airportIcao);
    setSelectedAircraftId(ch.aircraft);
    engineRef.current?.launchChallenge(ch);
  }, []);

  const handleLaunchTutorial = useCallback((tut: TutorialMission) => {
    setActiveTutorial(tut);
    setActiveChallenge(null);
    setLandingSummary(null);
    setChallengeResult(null);
    setCareerPayout(null);
    const prof = getAircraftProfile(tut.aircraft);
    setSelectedAircraftId(prof.id);
    setSelectedIcao(tut.airportIcao);
    engineRef.current?.setAircraftProfile(prof.id);
    const ap = getAirportByIcao(tut.airportIcao);
    setSelectedAirportDef(ap);
    engineRef.current?.spawnAtAirport(ap, tut.startOnRunway);
    engineRef.current?.setPhase('playing');
  }, []);

  const handleLaunchCareerJob = useCallback(
    (job: CareerJob) => {
      const nextCareer: CareerState = { ...career, activeJob: job };
      setCareer(nextCareer);
      saveCareerState(nextCareer);
      setActiveChallenge(null);
      setActiveTutorial(null);
      setLandingSummary(null);
      setChallengeResult(null);
      setCareerPayout(null);

      const prof = getAircraftProfile(job.aircraftId);
      setSelectedAircraftId(prof.id);
      engineRef.current?.setAircraftProfile(prof.id);

      const dbApt = worldDb?.byIdent.get(job.originIcao);
      const aptDef = dbApt
        ? globalAirportToAirportDef(dbApt)
        : getAirportByIcao(job.originIcao);
      setSelectedIcao(aptDef.icao);
      setSelectedAirportDef(aptDef);
      engineRef.current?.spawnAtAirport(aptDef, true);
      engineRef.current?.setGpsDirect(job.destIcao, job.destLat, job.destLon);
      engineRef.current?.setPhase('playing');
      showToast(
        lang === 'fr'
          ? `Contrat actif : ${job.originIcao} → ${job.destIcao} (GPS Direct armé)`
          : `Active Job: ${job.originIcao} → ${job.destIcao} (GPS Direct armed)`
      );
    },
    [career, worldDb, lang, showToast]
  );

  const handleChangeWeather = useCallback((partial: Partial<WeatherParams>) => {
    setWeather((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.setWeather(partial);
      return next;
    });
  }, []);

  const handleTeleport = useCallback((target: TeleportTarget) => {
    if (target.type === 'airport') {
      setSelectedIcao(target.airport.icao);
      setSelectedAirportDef(target.airport);
    }
    engineRef.current?.teleportTo(target);
  }, []);

  const handleUploadGLB = useCallback((file: File) => {
    void engineRef.current?.importGLBFile(file);
  }, []);

  const handleCycleSimRate = useCallback(() => {
    const rates = [1, 2, 4, 8];
    const next = rates[(rates.indexOf(telemetry.simRate) + 1) % rates.length];
    engineRef.current?.setSimRate(next);
  }, [telemetry.simRate]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingFile(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && /\.(glb|gltf)$/i.test(file.name)) {
      handleUploadGLB(file);
    } else if (file) {
      showToast('Veuillez déposer un fichier .glb ou .gltf valide.');
    }
  };

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-slate-950 select-none touch-none"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Dedicated Isolated 3D WebGPU / WebGL2 Canvas Container */}
      <div
        ref={canvasContainerRef}
        data-testid="flight-canvas"
        className="fixed inset-0 z-0 select-none touch-none"
      />

      {/* Title Screen Stage */}
      {phase === 'title' && (
        <TitleScreen
          lang={lang}
          onToggleLang={handleToggleLang}
          selectedIcao={selectedIcao}
          selectedAircraftId={selectedAircraftId}
          selectedLiveryId={selectedLiveryId}
          startOnRunway={startOnRunway}
          worldDb={worldDb}
          career={career}
          onUpdateCareer={(next) => {
            setCareer(next);
            saveCareerState(next);
          }}
          onSelectAirport={handleSelectAirport}
          onSelectAircraft={handleSelectAircraft}
          onSelectLivery={handleSelectLivery}
          onToggleRunwayStart={handleToggleRunwayStart}
          onStartFlight={handleStartFlight}
          onLaunchChallenge={handleLaunchChallenge}
          onLaunchTutorial={handleLaunchTutorial}
          onLaunchCareerJob={handleLaunchCareerJob}
          onMenuInteract={() => engineRef.current?.playMenuCue()}
          qualityPreset={qualityPreset}
          onChangeQuality={(q) => {
            setQualityPreset(q);
            engineRef.current?.setQualityPreset(q);
          }}
        />
      )}

      {/* Active Flight HUD + Dock + Flight Drawer */}
      {phase === 'playing' && (
        <>
          <FlightHUD
            telemetry={telemetry}
            muted={muted}
            utcHours={weather.utcHours}
            lang={lang}
            onToggleMute={() => {
              const next = !muted;
              setMuted(next);
              engineRef.current?.setMuted(next);
            }}
            onPause={() => engineRef.current?.setPhase('paused')}
            onOpenDrawer={(mode) => {
              setDrawerTab(mode === 'map' ? 'map' : 'atc');
              setDrawerOpen(true);
            }}
            onToggleAp={() => engineRef.current?.toggleAutopilot()}
            onToggleAt={() => engineRef.current?.toggleAutothrottle()}
            onSetApLat={(m) => engineRef.current?.setApLatMode(m)}
            onAdjustApHdg={(d) => engineRef.current?.adjustApHeading(d)}
            onAdjustApAlt={(d) => engineRef.current?.adjustApAlt(d)}
            onAdjustApSpd={(d) => engineRef.current?.adjustApSpeed(d)}
            onCycleSimRate={handleCycleSimRate}
          />

          {activeTutorial && (
            <div
              className="fixed top-24 right-4 z-10 max-w-xs rounded-xl border border-sky-400/35 p-3 shadow-xl pointer-events-none"
              style={{ backgroundColor: 'rgba(7, 11, 20, 0.84)' }}
            >
              <div className="text-[11px] font-display font-bold uppercase tracking-wider text-sky-300">
                {lang === 'fr' ? activeTutorial.titleFr : activeTutorial.titleEn}
              </div>
              <ul className="mt-1.5 space-y-1 text-[11px] text-slate-200 list-disc pl-4">
                {(lang === 'fr' ? activeTutorial.stepsFr : activeTutorial.stepsEn).map((st) => (
                  <li key={st}>{st}</li>
                ))}
              </ul>
            </div>
          )}

          <FlightDock
            collapsed={dockCollapsed}
            onToggleCollapse={() => setDockCollapsed((c) => !c)}
            lang={lang}
            telemetry={telemetry}
            worldDb={worldDb}
            cameraMode={cameraMode}
            onChangeCamera={(m) => engineRef.current?.setCameraMode(m)}
            weather={weather}
            onChangeWeather={handleChangeWeather}
            onTeleport={handleTeleport}
            onUploadGLB={handleUploadGLB}
            onResetDefaultAircraft={() => handleSelectAircraft('a350')}
            onToggleGear={() => engineRef.current?.triggerGearToggle()}
            onFlapsStep={(d) => engineRef.current?.triggerFlapsDelta(d)}
            onToggleAfterburner={() => engineRef.current?.triggerAfterburnerToggle()}
            onToggleReverser={() => engineRef.current?.triggerReverserToggle()}
            onToggleCanopy={() => engineRef.current?.triggerCanopyToggle()}
            mouseYokeEnabled={mouseYokeEnabled}
            onToggleMouseYoke={(en) => {
              setMouseYokeEnabled(en);
              engineRef.current?.setMouseYokeEnabled(en);
            }}
            onSelectAircraft={handleSelectAircraft}
            onSelectLivery={handleSelectLivery}
            qualityPreset={qualityPreset}
            onChangeQuality={(q) => {
              setQualityPreset(q);
              engineRef.current?.setQualityPreset(q);
            }}
          />

          <InFlightDrawer
            open={drawerOpen}
            activeTab={drawerTab}
            onChangeTab={setDrawerTab}
            onClose={() => setDrawerOpen(false)}
            lang={lang}
            telemetry={telemetry}
            worldDb={worldDb}
            atcFrequencies={engineRef.current?.getAtcFrequencies() ?? []}
            atcMessages={engineRef.current?.getAtcMessages() ?? []}
            onTuneFreq={(f) => engineRef.current?.tuneAtcFrequency(f)}
            onAtcRequest={(act) => engineRef.current?.requestAtcAction(act, lang)}
            onTuneNavaid={(st) => engineRef.current?.tuneNavaid(st)}
            onSetGpsDirect={(icao, lat, lon) => engineRef.current?.setGpsDirect(icao, lat, lon)}
            onAdjustObs={(d) => engineRef.current?.adjustObs(d)}
            onTeleport={handleTeleport}
            onEnterReplay={() => {
              engineRef.current?.enterReplay();
              setDrawerOpen(false);
            }}
            onExitReplay={() => engineRef.current?.exitReplay()}
            onToggleReplayPlay={(p) => engineRef.current?.setReplayPlaying(p)}
            onSeekReplay={(n) => engineRef.current?.seekReplay(n)}
          />
        </>
      )}

      {/* Pause, Incident & Touchdown Scorecard Modals */}
      <FlightModals
        phase={phase}
        lang={lang}
        telemetry={telemetry}
        landingSummary={landingSummary}
        challengeResult={challengeResult}
        careerPayout={careerPayout}
        onDismissLanding={() => setLandingSummary(null)}
        onEnterReplay={() => engineRef.current?.enterReplay()}
        onResume={() => engineRef.current?.setPhase('playing')}
        onRestart={(onRunway) => {
          setLandingSummary(null);
          engineRef.current?.restartCurrentFlight(onRunway);
        }}
        onReturnTitle={() => {
          setLandingSummary(null);
          setActiveChallenge(null);
          setActiveTutorial(null);
          engineRef.current?.spawnAtAirport(selectedAirportDef, false);
          engineRef.current?.setPhase('title');
        }}
      />

      {/* Transient Toast Banner */}
      {toastMsg && (
        <div
          className="fixed top-20 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg border border-amber-400/40 text-xs font-medium text-slate-100 pointer-events-none"
          style={{ backgroundColor: 'rgba(10, 15, 26, 0.92)' }}
        >
          {toastMsg}
        </div>
      )}

      {/* Drag & Drop .GLB Overlay */}
      {isDraggingFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-amber-400 pointer-events-none"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.78)' }}
        >
          <div className="text-center px-6 py-4 rounded-xl bg-slate-900 border border-amber-400/50">
            <p className="font-display text-xl font-bold text-amber-400">
              Déposez votre avion (.GLB / .GLTF)
            </p>
            <p className="text-xs text-slate-300 mt-1">
              Conversion automatique à l&apos;échelle et intégration immédiate en vol
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
