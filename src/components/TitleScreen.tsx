/**
 * Fableflight Editorial Main Launcher over the Live 3D Orbital Camera
 * Tabs: Vol libre (13 aircraft + liveries + 30k+ airports) · Défis (17) & École (5) · Carrière
 */

import React, { useEffect, useState } from 'react';
import { Award, Compass, Globe, Lock, Plane, Search, Trophy, Users } from 'lucide-react';
import { WORLD_AIRPORTS, AirportDef } from '../core/airports';
import { AIRCRAFT_LIST, AircraftId, getAircraftProfile } from '../core/aircraftProfiles';
import {
  GlobalAirport,
  GlobalWorldDb,
  globalAirportToAirportDef,
  searchGlobalAirports,
} from '../fableflight/worldDb';
import {
  ALL_CHALLENGES,
  ChallengeDef,
  TUTORIAL_MISSIONS,
  TutorialMission,
  loadChallengeBests,
} from '../fableflight/challenges';
import {
  AIRCRAFT_PRICES_EUR,
  ALL_LICENCES,
  CareerJob,
  CareerState,
  buyCareerAircraft,
  canUnlockLicence,
  generateCareerJobs,
  getPilotRank,
  hireAiPilot,
  unlockLicence,
} from '../fableflight/career';
import { LandingRecord, loadFlightLogbook } from '../fableflight/flightLog';
import { LocaleLang } from '../fableflight/locales';
import { QUALITY_PRESET_OPTIONS, QualityPresetId } from '../engine/qualityPresets';

type LauncherTab = 'free' | 'challenges' | 'career';
type CareerSubTab = 'jobs' | 'licences' | 'fleet' | 'logbook';

interface TitleScreenProps {
  lang: LocaleLang;
  onToggleLang: () => void;
  selectedIcao: string;
  selectedAircraftId: AircraftId;
  selectedLiveryId: string;
  startOnRunway: boolean;
  worldDb: GlobalWorldDb | null;
  career: CareerState;
  onUpdateCareer: (next: CareerState) => void;
  onSelectAirport: (airport: AirportDef) => void;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectLivery: (liveryId: string) => void;
  onToggleRunwayStart: (onRunway: boolean) => void;
  onStartFlight: () => void;
  onLaunchChallenge: (ch: ChallengeDef) => void;
  onLaunchTutorial: (tut: TutorialMission) => void;
  onLaunchCareerJob: (job: CareerJob) => void;
  onMenuInteract: () => void;
  qualityPreset: QualityPresetId;
  onChangeQuality: (preset: QualityPresetId) => void;
}

const FEATURED_ICAOS = ['EBAW', 'LFLJ', 'KSFO', 'VNLK', 'TNCM', 'VQPR'];

export const TitleScreen: React.FC<TitleScreenProps> = ({
  lang,
  onToggleLang,
  selectedIcao,
  selectedAircraftId,
  selectedLiveryId,
  startOnRunway,
  worldDb,
  career,
  onUpdateCareer,
  onSelectAirport,
  onSelectAircraft,
  onSelectLivery,
  onToggleRunwayStart,
  onStartFlight,
  onLaunchChallenge,
  onLaunchTutorial,
  onLaunchCareerJob,
  onMenuInteract,
  qualityPreset,
  onChangeQuality,
}) => {
  const [tab, setTab] = useState<LauncherTab>('free');
  const [careerSub, setCareerSub] = useState<CareerSubTab>('jobs');
  const [airportQuery, setAirportQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        if (
          document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLSelectElement
        ) {
          return;
        }
        e.preventDefault();
        onStartFlight();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onStartFlight]);

  const activeProfile = getAircraftProfile(selectedAircraftId);
  const featuredAirports = FEATURED_ICAOS.map((code) =>
    WORLD_AIRPORTS.find((a) => a.icao === code)
  ).filter((a): a is AirportDef => Boolean(a));

  const searchedGlobal: GlobalAirport[] =
    worldDb && airportQuery.trim().length >= 2
      ? searchGlobalAirports(worldDb, airportQuery, 9)
      : [];

  const challengeBests = loadChallengeBests();
  const logbook: LandingRecord[] = loadFlightLogbook();

  const currentApt =
    worldDb?.byIdent.get(career.currentIcao) ??
    WORLD_AIRPORTS.find((a) => a.icao === career.currentIcao);
  const careerJobs = generateCareerJobs(
    career.currentIcao,
    currentApt?.lat ?? 51.19,
    currentApt?.lon ?? 4.4631,
    worldDb,
    career
  );

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 md:p-7">
      {/* Soft left gradient preserving clear 3D right & center landscape */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 20% 48%, rgba(5, 9, 17, 0.78) 0%, rgba(5, 9, 17, 0.36) 42%, rgba(5, 9, 17, 0.0) 72%)',
        }}
      />

      {/* Top Left Branded Fableflight Command Deck */}
      <div className="relative z-10 w-full max-w-[540px] flex flex-col max-h-[calc(100vh-58px)] pointer-events-auto">
        {/* Header Lockup + FR/EN */}
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-3">
            <img
              src="/fableflight/ui/launcher_icon.png"
              alt="Fableflight"
              className="w-10 h-10 rounded-lg border border-amber-400/45 object-cover bg-slate-950"
            />
            <div>
              <h1 className="font-display text-3xl font-bold tracking-wider text-slate-50 leading-none hud-text-shadow">
                FABLEFLIGHT
              </h1>
              <p className="text-[11px] text-amber-300/95 font-medium tracking-wide mt-0.5 hud-text-shadow">
                {lang === 'fr'
                  ? 'Simulateur Mondial · 13 Appareils Blender & 30 000 Aéroports'
                  : 'Global Flight Simulator · 13 Aircraft & 30,000+ Airfields'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              onMenuInteract();
              onToggleLang();
            }}
            className="px-2.5 py-1 rounded-lg border border-white/15 bg-slate-950/80 text-xs font-mono-tabular font-bold text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            {lang === 'fr' ? 'FR · EN' : 'EN · FR'}
          </button>
        </div>

        {/* Mode Switcher */}
        <div
          className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-white/12 mb-2.5"
          style={{ backgroundColor: 'rgba(7, 11, 20, 0.9)' }}
        >
          <button
            type="button"
            onClick={() => {
              onMenuInteract();
              setTab('free');
            }}
            className={`py-1.5 rounded-lg text-xs font-display font-bold tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'free'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Plane className="w-3.5 h-3.5" />
            <span>{lang === 'fr' ? 'Vol libre' : 'Free Flight'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onMenuInteract();
              setTab('challenges');
            }}
            className={`py-1.5 rounded-lg text-xs font-display font-bold tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'challenges'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>{lang === 'fr' ? 'Défis (22)' : 'Challenges (22)'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onMenuInteract();
              setTab('career');
            }}
            className={`py-1.5 rounded-lg text-xs font-display font-bold tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'career'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>{lang === 'fr' ? 'Carrière' : 'Career'}</span>
          </button>
        </div>

        {/* Main Card Body */}
        <div
          className="rounded-xl border border-white/12 p-4 shadow-2xl overflow-y-auto ff-scroll flex-1"
          style={{ backgroundColor: 'rgba(7, 11, 20, 0.88)' }}
        >
          {tab === 'free' && (
            <div className="space-y-3.5">
              {/* Visual 13-Aircraft Carousel */}
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1.5">
                  <span className="font-semibold tracking-widest text-slate-400 uppercase">
                    {lang === 'fr' ? 'Flotte (13 Appareils)' : 'Fleet (13 Aircraft)'}
                  </span>
                  <span className="text-sky-300 font-medium truncate pl-2">
                    {activeProfile.name} · {activeProfile.categoryLabel}
                  </span>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {AIRCRAFT_LIST.map((ac) => {
                    const active = ac.id === selectedAircraftId;
                    return (
                      <button
                        key={ac.id}
                        type="button"
                        data-aircraft={ac.id}
                        onClick={() => {
                          onMenuInteract();
                          onSelectAircraft(ac.id);
                        }}
                        className={`group rounded-lg border overflow-hidden text-left transition-all cursor-pointer ${
                          active
                            ? 'border-sky-400 bg-sky-500/20'
                            : 'border-white/10 bg-slate-900/75 hover:border-white/25'
                        }`}
                      >
                        <div className="h-9 bg-slate-950/90 overflow-hidden flex items-center justify-center">
                          <img
                            src={ac.stillUrl}
                            alt={ac.shortName}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        </div>
                        <div className="px-1.5 py-1 flex items-center justify-between gap-1">
                          <span className="font-display font-bold text-[11px] text-slate-100 truncate">
                            {ac.shortName}
                          </span>
                          {ac.hasAfterburner && (
                            <span className="text-[9px] font-mono-tabular text-orange-400 font-bold">
                              AB
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <p className="text-[11px] text-slate-300 mt-1.5 leading-snug">
                  {lang === 'fr' ? activeProfile.descriptionFr : activeProfile.descriptionEn}
                </p>

                {/* Livery Swatches when available */}
                {activeProfile.liveries.length > 1 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] uppercase tracking-wider text-slate-400 mr-1">
                      {lang === 'fr' ? 'Livrées :' : 'Liveries:'}
                    </span>
                    {activeProfile.liveries.map((liv) => {
                      const isSel = selectedLiveryId === liv.id;
                      return (
                        <button
                          key={liv.id}
                          type="button"
                          onClick={() => {
                            onMenuInteract();
                            onSelectLivery(liv.id);
                          }}
                          className={`px-2 py-0.5 rounded border text-[11px] flex items-center gap-1.5 cursor-pointer ${
                            isSel
                              ? 'border-amber-400 bg-amber-500/20 text-amber-200 font-semibold'
                              : 'border-white/10 bg-slate-900 text-slate-300 hover:border-white/30'
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-sm inline-block"
                            style={{
                              background: `linear-gradient(135deg, ${liv.swatch[0]}, ${liv.swatch[1]})`,
                            }}
                          />
                          <span>{liv.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Global Airport Picker + Search */}
              <div className="pt-2.5 border-t border-white/10">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-semibold tracking-widest text-slate-400 uppercase flex items-center gap-1">
                    <Globe className="w-3.5 h-3.5 text-amber-400" />
                    {lang === 'fr' ? 'Départ mondial' : 'Departure'}
                  </span>
                  <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-900 border border-white/10">
                    <button
                      type="button"
                      onClick={() => onToggleRunwayStart(false)}
                      className={`px-2.5 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        !startOnRunway
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {lang === 'fr' ? 'En approche' : 'Final Approach'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleRunwayStart(true)}
                      className={`px-2.5 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        startOnRunway
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {lang === 'fr' ? 'Sur piste' : 'On Runway'}
                    </button>
                  </div>
                </div>

                {/* Search 30,000+ World Airports */}
                <div className="relative mb-2">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={airportQuery}
                    onChange={(e) => setAirportQuery(e.target.value)}
                    placeholder={
                      worldDb
                        ? lang === 'fr'
                          ? `Rechercher parmi ${worldDb.airports.length.toLocaleString()} aéroports (OACI, ville...)`
                          : `Search ${worldDb.airports.length.toLocaleString()} global airports (ICAO, city...)`
                        : lang === 'fr'
                          ? 'Chargement base mondiale...'
                          : 'Loading global database...'
                    }
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950/90 border border-white/12 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                {searchedGlobal.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {searchedGlobal.map((apt) => (
                      <button
                        key={apt.ident}
                        type="button"
                        onClick={() => {
                          onMenuInteract();
                          onSelectAirport(globalAirportToAirportDef(apt));
                        }}
                        className={`text-left px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                          selectedIcao === apt.ident
                            ? 'bg-amber-500/20 border-amber-400 text-slate-50'
                            : 'bg-slate-900/75 border-white/8 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="flex justify-between font-mono-tabular">
                          <span className="font-display font-bold">{apt.ident}</span>
                          <span className="text-[10px] text-slate-400">
                            {Math.round(apt.elevM)}m
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-300 truncate">
                          {apt.city || apt.name}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {featuredAirports.map((ap) => {
                      const active = ap.icao === selectedIcao;
                      return (
                        <button
                          key={ap.icao}
                          type="button"
                          onClick={() => {
                            onMenuInteract();
                            onSelectAirport(ap);
                          }}
                          className={`text-left px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                            active
                              ? 'bg-amber-500/20 border-amber-400 text-slate-50'
                              : 'bg-slate-900/70 border-white/8 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-baseline justify-between gap-1">
                            <span className="font-display font-bold text-xs tracking-wider">
                              {ap.icao}
                              {ap.hasCustomScenery && (
                                <span className="ml-1 text-[9px] text-emerald-400">3D</span>
                              )}
                            </span>
                            <span className="font-mono-tabular text-[10px] text-slate-400">
                              {ap.elevationM}m
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-300 truncate">
                            {ap.city.split(' · ')[0]}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Adaptive GPU Quality Selector */}
              <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-widest text-slate-400 uppercase">
                  {lang === 'fr' ? 'Qualité GPU' : 'Graphics'}
                </span>
                <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-900 border border-white/10">
                  {QUALITY_PRESET_OPTIONS.map((opt) => {
                    const active = qualityPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onMenuInteract();
                          onChangeQuality(opt.id);
                        }}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {lang === 'fr' ? opt.labelFr : opt.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                data-start="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartFlight();
                }}
                className="w-full py-2.5 px-5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm tracking-widest uppercase transition-colors cursor-pointer"
              >
                {lang === 'fr' ? 'Décoller maintenant' : 'Take Off Now'}
              </button>
            </div>
          )}

          {tab === 'challenges' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-[11px] font-display font-bold uppercase tracking-wider text-sky-300 mb-2 flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5" />
                  {lang === 'fr' ? 'École de pilotage (5 Leçons)' : 'Flight School (5 Lessons)'}
                </h3>
                <div className="space-y-1.5">
                  {TUTORIAL_MISSIONS.map((tut) => (
                    <button
                      key={tut.id}
                      type="button"
                      onClick={() => onLaunchTutorial(tut)}
                      className="w-full text-left p-2.5 rounded-lg border border-white/10 bg-slate-900/75 hover:border-sky-400/70 cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-100">
                          {lang === 'fr' ? tut.titleFr : tut.titleEn}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5">
                          {lang === 'fr' ? tut.subtitleFr : tut.subtitleEn}
                        </div>
                      </div>
                      <span className="px-2 py-1 rounded bg-sky-500/20 text-sky-300 font-mono-tabular text-[10px] shrink-0">
                        {tut.aircraft.toUpperCase()} · {tut.airportIcao}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-white/10">
                <h3 className="text-[11px] font-display font-bold uppercase tracking-wider text-amber-400 mb-2 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" />
                  {lang === 'fr'
                    ? '17 Défis d’Atterrissage Mondiaux'
                    : '17 Global Landing Challenges'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {ALL_CHALLENGES.map((ch) => {
                    const best = challengeBests[ch.id];
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => onLaunchChallenge(ch)}
                        className="text-left p-2.5 rounded-lg border border-white/10 bg-slate-900/75 hover:border-amber-400 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="font-mono-tabular font-bold text-amber-300">
                            {ch.airportIcao} {ch.runway} · {ch.aircraft.toUpperCase()}
                          </span>
                          <span className="font-mono-tabular text-[10px] text-slate-400">
                            {best ? `${best.medal.toUpperCase()} ${best.score}` : '★'.repeat(ch.difficulty)}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-100 mt-0.5 truncate">
                          {lang === 'fr' ? ch.titleFr : ch.titleEn}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">
                          {lang === 'fr' ? ch.briefFr : ch.briefEn}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'career' && (
            <div className="space-y-3">
              {/* Pilot Summary Header */}
              <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-slate-900/90 border border-white/10 font-mono-tabular text-xs">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">
                    {getPilotRank(career.xp, lang)}
                  </div>
                  <div className="font-bold text-emerald-400 text-sm">
                    {career.cashEur.toLocaleString()} €
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">XP / BASE</div>
                  <div className="font-bold text-slate-100">
                    {career.xp} XP · {career.currentIcao}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">RÉPUTATION</div>
                  <div className="font-bold text-amber-300">
                    {career.reputation}% · {career.completedJobsCount} vols
                  </div>
                </div>
              </div>

              {/* Career Sub-navigation */}
              <div className="flex flex-wrap gap-1">
                {(['jobs', 'licences', 'fleet', 'logbook'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setCareerSub(s)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      careerSub === s
                        ? 'bg-sky-500 text-slate-950 font-bold'
                        : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    {s === 'jobs'
                      ? lang === 'fr'
                        ? 'Contrats (6)'
                        : 'Jobs (6)'
                      : s === 'licences'
                        ? 'Licences (10)'
                        : s === 'fleet'
                          ? lang === 'fr'
                            ? 'Hangar & IA'
                            : 'Fleet & AI'
                          : lang === 'fr'
                            ? `Carnet (${logbook.length})`
                            : `Logbook (${logbook.length})`}
                  </button>
                ))}
              </div>

              {careerSub === 'jobs' && (
                <div className="space-y-1.5">
                  {careerJobs.map((job) => (
                    <div
                      key={job.id}
                      className="p-2.5 rounded-lg border border-white/10 bg-slate-900/75 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100 truncate">
                          {lang === 'fr' ? job.titleFr : job.titleEn}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                          {job.originIcao} → {job.destIcao} ({job.distanceKm} km · {job.bearingDeg}°) ·{' '}
                          {job.aircraftId.toUpperCase()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onLaunchCareerJob(job)}
                        className="px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shrink-0 cursor-pointer"
                      >
                        +{job.payoutEur.toLocaleString()} €
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {careerSub === 'licences' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {ALL_LICENCES.map((lic) => {
                    const owned = career.licences.includes(lic.id);
                    const unlockable = canUnlockLicence(career, lic);
                    return (
                      <div
                        key={lic.id}
                        className={`p-2.5 rounded-lg border text-xs ${
                          owned
                            ? 'border-emerald-400/50 bg-emerald-500/10'
                            : 'border-white/10 bg-slate-900/75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 font-bold">
                          <span className="text-slate-100">{lic.id}</span>
                          {owned ? (
                            <span className="text-emerald-400 text-[10px]">OBTENUE</span>
                          ) : (
                            <button
                              type="button"
                              disabled={!unlockable}
                              onClick={() => onUpdateCareer(unlockLicence(career, lic.id))}
                              className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular ${
                                unlockable
                                  ? 'bg-amber-500 text-slate-950 cursor-pointer'
                                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                              }`}
                            >
                              {lic.costEur.toLocaleString()} € · {lic.minXp} XP
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-300 mt-0.5">
                          {lang === 'fr' ? lic.nameFr : lic.nameEn}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {lang === 'fr' ? lic.perkFr : lic.perkEn}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {careerSub === 'fleet' && (
                <div className="space-y-2.5">
                  <div className="p-2.5 rounded-lg border border-white/10 bg-slate-900/80 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-sky-400" />
                      <span>
                        {lang === 'fr'
                          ? `Pilotes IA employés : ${career.aiPilots} (+${(career.aiPilots * 1200).toLocaleString()} €/vol)`
                          : `Hired AI Pilots: ${career.aiPilots}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={!career.licences.includes('DISP') || career.cashEur < 18000}
                      onClick={() => onUpdateCareer(hireAiPilot(career))}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                        career.licences.includes('DISP') && career.cashEur >= 18000
                          ? 'bg-sky-500 text-slate-950 cursor-pointer'
                          : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      {career.licences.includes('DISP') ? '+1 Pilote (18 000 €)' : 'Req. DISP'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {AIRCRAFT_LIST.map((ac) => {
                      const owned = career.ownedAircraft.includes(ac.id);
                      const price = AIRCRAFT_PRICES_EUR[ac.id];
                      const canBuy = !owned && career.cashEur >= price;
                      return (
                        <div
                          key={ac.id}
                          className="p-2 rounded-lg border border-white/10 bg-slate-900/75 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-display font-bold text-slate-100 truncate">
                            {ac.shortName}
                          </span>
                          {owned ? (
                            <span className="text-[10px] text-emerald-400 font-mono-tabular">
                              HANGAR
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canBuy}
                              onClick={() => onUpdateCareer(buyCareerAircraft(career, ac.id))}
                              className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular flex items-center gap-1 ${
                                canBuy
                                  ? 'bg-amber-500 text-slate-950 cursor-pointer'
                                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                              }`}
                            >
                              {!canBuy && <Lock className="w-2.5 h-2.5" />}
                              {(price / 1000).toFixed(0)}k €
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {careerSub === 'logbook' && (
                <div className="space-y-1.5">
                  {logbook.length === 0 ? (
                    <p className="text-xs text-slate-400 py-6 text-center">
                      {lang === 'fr'
                        ? 'Aucun atterrissage enregistré pour le moment.'
                        : 'No landings recorded yet.'}
                    </p>
                  ) : (
                    logbook.slice(0, 12).map((rec) => (
                      <div
                        key={rec.id}
                        className="px-3 py-2 rounded-lg border border-white/10 bg-slate-900/75 flex items-center justify-between text-xs font-mono-tabular"
                      >
                        <div>
                          <span className="font-bold text-amber-300 mr-2">
                            {rec.airportIcao} RWY {rec.runwayIdent}
                          </span>
                          <span className="text-slate-300">{String(rec.aircraftId).toUpperCase()}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-emerald-400 font-bold mr-2">{rec.score}/100</span>
                          <span className="text-slate-400">-{rec.sinkFpm} fpm</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Clean Single-Line Control Legend */}
      <div className="relative z-10 self-start text-[11px] text-slate-200 bg-slate-950/75 border border-white/10 px-3 py-1 rounded-lg flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span>Z/W/S : Tangage</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>Q/A/D : Roulis/Lacet</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>Maj/Ctrl : Gaz</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>T : PC/AB</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>Z : Inverseurs</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>G : Train</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>F : Volets</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>K : Porte</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>Tab : Radio/ATC</span>
        <span aria-hidden="true" className="text-slate-400">·</span>
        <span>J : Carte VFR</span>
      </div>
    </div>
  );
};
