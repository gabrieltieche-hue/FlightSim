/**
 * Fableflight Slim Floating Flight Dock
 * - Compact 5-item + collapse floating toolbar (`Vues`, `Météo`, `OACI`, `Flotte`, `Systèmes`)
 * - Keeps >94% of lower viewport open with zero overlap against corner instruments
 */

import React, { useRef, useState } from 'react';
import {
  Camera,
  CloudSun,
  Globe,
  Plane,
  Sliders,
  ChevronDown,
  ChevronUp,
  Upload,
  RotateCcw,
  X,
} from 'lucide-react';
import { CameraMode, TelemetrySnapshot } from '../engine/FlightEngine';
import { WeatherParams } from '../physics/flightPhysics';
import { WORLD_AIRPORTS, parseTeleportQuery, TeleportTarget } from '../core/airports';
import { AIRCRAFT_LIST, AircraftId, getAircraftProfile } from '../core/aircraftProfiles';
import {
  GlobalWorldDb,
  globalAirportToAirportDef,
  searchGlobalAirports,
} from '../fableflight/worldDb';
import { LocaleLang } from '../fableflight/locales';
import { QUALITY_PRESET_OPTIONS, QualityPresetId } from '../engine/qualityPresets';

type DockTab = 'camera' | 'weather' | 'world' | 'aircraft' | 'systems';

interface FlightDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  lang: LocaleLang;
  telemetry: TelemetrySnapshot;
  worldDb: GlobalWorldDb | null;
  cameraMode: CameraMode;
  onChangeCamera: (mode: CameraMode) => void;
  weather: WeatherParams;
  onChangeWeather: (partial: Partial<WeatherParams>) => void;
  onTeleport: (target: TeleportTarget) => void;
  onUploadGLB: (file: File) => void;
  onResetDefaultAircraft: () => void;
  onToggleGear: () => void;
  onFlapsStep: (delta: number) => void;
  onToggleAfterburner: () => void;
  onToggleReverser: () => void;
  onToggleCanopy: () => void;
  mouseYokeEnabled: boolean;
  onToggleMouseYoke: (enabled: boolean) => void;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectLivery: (liveryId: string) => void;
  qualityPreset: QualityPresetId;
  onChangeQuality: (preset: QualityPresetId) => void;
}

export const FlightDock: React.FC<FlightDockProps> = ({
  collapsed,
  onToggleCollapse,
  lang,
  telemetry,
  worldDb,
  cameraMode,
  onChangeCamera,
  weather,
  onChangeWeather,
  onTeleport,
  onUploadGLB,
  onResetDefaultAircraft,
  onToggleGear,
  onFlapsStep,
  onToggleAfterburner,
  onToggleReverser,
  onToggleCanopy,
  mouseYokeEnabled,
  onToggleMouseYoke,
  onSelectAircraft,
  onSelectLivery,
  qualityPreset,
  onChangeQuality,
}) => {
  const [openDrawer, setOpenDrawer] = useState<DockTab | null>(null);
  const [teleportInput, setTeleportInput] = useState('');
  const [teleportError, setTeleportError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const toggleTab = (tab: DockTab) => {
    setOpenDrawer((prev) => (prev === tab ? null : tab));
  };

  const activeProfile =
    telemetry.aircraftId !== 'custom' ? getAircraftProfile(telemetry.aircraftId) : null;
  const flapsDeg = activeProfile?.flapNotchesDeg[telemetry.flapsIndex] ?? telemetry.flapsIndex * 10;

  const globalHits =
    worldDb && teleportInput.trim().length >= 2
      ? searchGlobalAirports(worldDb, teleportInput, 8)
      : [];

  const handleTeleportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (globalHits.length > 0 && !teleportInput.includes(',')) {
      onTeleport({ type: 'airport', airport: globalAirportToAirportDef(globalHits[0]) });
      setTeleportError('');
      setTeleportInput('');
      setOpenDrawer(null);
      return;
    }
    const parsed = parseTeleportQuery(teleportInput);
    if (!parsed) {
      setTeleportError(
        lang === 'fr'
          ? 'OACI ou GPS invalide (ex: EBAW, LFPG ou 45.83, 6.86)'
          : 'Invalid ICAO or GPS coords (e.g. EBAW, KJFK or 45.83, 6.86)'
      );
      return;
    }
    setTeleportError('');
    onTeleport(parsed);
    setTeleportInput('');
    setOpenDrawer(null);
  };

  const cameraModes: Array<{ id: CameraMode; label: string }> = [
    { id: 'chase', label: lang === 'fr' ? 'Poursuite' : 'Chase' },
    { id: 'cockpit', label: 'Cockpit 3D' },
    { id: 'orbit', label: lang === 'fr' ? 'Libre' : 'Orbit' },
    { id: 'flyby', label: lang === 'fr' ? 'Survol' : 'Flyby' },
  ];

  const timePresets = [
    { label: lang === 'fr' ? 'Aube' : 'Dawn', utc: 6.2 },
    { label: lang === 'fr' ? 'Midi' : 'Noon', utc: 13.0 },
    { label: lang === 'fr' ? 'Doré' : 'Dusk', utc: 18.6 },
    { label: lang === 'fr' ? 'Nuit' : 'Night', utc: 23.0 },
  ];

  if (collapsed) {
    return (
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-auto">
        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleCollapse();
          }}
          className="px-2.5 py-1 rounded-lg border border-white/12 text-[10.5px] font-medium text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer shadow-lg"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
        >
          <ChevronUp className="w-3.5 h-3.5 text-amber-400" />
          <span>[H]</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center pointer-events-none"
      style={{ maxWidth: 'min(520px, 52vw)', width: '100%' }}
    >
      {openDrawer && (
        <div
          className="pointer-events-auto w-full mb-2 rounded-xl border border-white/14 p-3 shadow-2xl"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.92)' }}
        >
          <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-white/10">
            <span className="text-[11px] font-display font-semibold uppercase tracking-wider text-amber-400">
              {openDrawer === 'camera' && (lang === 'fr' ? 'Caméras & Pilotage' : 'Camera & Yoke')}
              {openDrawer === 'weather' && (lang === 'fr' ? 'Météo & Heure UTC' : 'Weather & UTC Time')}
              {openDrawer === 'world' && (lang === 'fr' ? 'Téléportation Mondiale (30k+)' : 'Global Teleport (30k+)')}
              {openDrawer === 'aircraft' && (lang === 'fr' ? 'Flotte · Livrées · .GLB' : 'Fleet · Liveries · .GLB')}
              {openDrawer === 'systems' && (lang === 'fr' ? 'Systèmes de Bord' : 'Aircraft Systems')}
            </span>
            <button
              type="button"
              aria-label="Fermer le panneau"
              onClick={() => setOpenDrawer(null)}
              className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {openDrawer === 'camera' && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                {cameraModes.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onChangeCamera(m.id);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      cameraMode === m.id
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-slate-800/90 text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mouseYokeEnabled}
                  onChange={(e) => onToggleMouseYoke(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>{lang === 'fr' ? 'Manche souris' : 'Mouse Yoke'}</span>
              </label>
            </div>
          )}

          {openDrawer === 'weather' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>{lang === 'fr' ? 'Heure UTC' : 'UTC Hour'}</span>
                  <span className="font-mono-tabular text-amber-400">
                    {weather.utcHours.toFixed(1)}h
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={0.1}
                  value={weather.utcHours}
                  onChange={(e) => onChangeWeather({ utcHours: parseFloat(e.target.value) })}
                  className="aero-slider w-full"
                  aria-label="Heure UTC"
                />
                <div className="flex gap-1 mt-1.5">
                  {timePresets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => onChangeWeather({ utcHours: p.utc })}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>{lang === 'fr' ? 'Nuages' : 'Clouds'}</span>
                  <span className="font-mono-tabular">
                    {Math.round(weather.cloudCoverage * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={weather.cloudCoverage}
                  onChange={(e) => onChangeWeather({ cloudCoverage: parseFloat(e.target.value) })}
                  className="aero-slider w-full"
                  aria-label="Couverture nuageuse"
                />
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>{lang === 'fr' ? 'Vent' : 'Wind'}</span>
                  <span className="font-mono-tabular">{Math.round(weather.windSpeedKt)} kt</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={55}
                  step={1}
                  value={weather.windSpeedKt}
                  onChange={(e) =>
                    onChangeWeather({
                      windSpeedKt: parseFloat(e.target.value),
                      turbulence: Math.min(1, parseFloat(e.target.value) / 45),
                    })
                  }
                  className="aero-slider w-full"
                  aria-label="Vitesse du vent"
                />
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>{lang === 'fr' ? 'Pluie' : 'Rain'}</span>
                  <span className="font-mono-tabular">
                    {Math.round(weather.rainIntensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={weather.rainIntensity}
                  onChange={(e) => onChangeWeather({ rainIntensity: parseFloat(e.target.value) })}
                  className="aero-slider w-full"
                  aria-label="Intensité de la pluie"
                />
              </div>
            </div>
          )}

          {openDrawer === 'world' && (
            <div className="space-y-2">
              <form onSubmit={handleTeleportSubmit} className="flex gap-2">
                <input
                  type="text"
                  value={teleportInput}
                  onChange={(e) => setTeleportInput(e.target.value)}
                  placeholder="OACI, ville (EBAW, Tokyo, KJFK) ou GPS (45.83, 6.86)"
                  aria-label="Destination OACI ou GPS"
                  className="flex-1 px-3 py-1.5 rounded-md bg-slate-900 border border-white/15 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  {lang === 'fr' ? 'Téléporter' : 'Teleport'}
                </button>
              </form>
              {teleportError && <p className="text-[11px] text-red-400">{teleportError}</p>}
              {globalHits.length > 0 ? (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {globalHits.map((ap) => (
                    <button
                      key={ap.ident}
                      type="button"
                      onClick={() => {
                        onTeleport({ type: 'airport', airport: globalAirportToAirportDef(ap) });
                        setTeleportInput('');
                        setOpenDrawer(null);
                      }}
                      className="px-2.5 py-1 rounded bg-sky-500/20 border border-sky-400/40 hover:bg-sky-500/30 text-[11px] text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span className="font-display font-bold text-amber-300 mr-1">{ap.ident}</span>
                      <span>{ap.city || ap.name}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {WORLD_AIRPORTS.slice(0, 10).map((ap) => (
                    <button
                      key={ap.icao}
                      type="button"
                      onClick={() => {
                        onTeleport({ type: 'airport', airport: ap });
                        setOpenDrawer(null);
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-[11px] text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span className="font-display font-bold text-amber-400 mr-1">{ap.icao}</span>
                      <span>{ap.city.split(' · ')[0]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {openDrawer === 'aircraft' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto ff-scroll">
                {AIRCRAFT_LIST.map((ac) => {
                  const active = telemetry.aircraftId === ac.id;
                  return (
                    <button
                      key={ac.id}
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectAircraft(ac.id);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : 'bg-slate-800/90 text-slate-300 hover:text-white'
                      }`}
                    >
                      {ac.shortName}
                    </button>
                  );
                })}
              </div>

              {activeProfile && activeProfile.liveries.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
                  <span className="text-[11px] text-slate-400 mr-1">
                    {lang === 'fr' ? 'Livrée :' : 'Livery:'}
                  </span>
                  {activeProfile.liveries.map((liv) => (
                    <button
                      key={liv.id}
                      type="button"
                      onClick={() => onSelectLivery(liv.id)}
                      className={`px-2 py-1 rounded border text-[11px] flex items-center gap-1.5 cursor-pointer ${
                        telemetry.liveryId === liv.id
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200 font-semibold'
                          : 'border-white/10 bg-slate-800 text-slate-300 hover:text-white'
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
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                <div className="text-xs text-slate-300">
                  <span className="font-semibold text-slate-100">{telemetry.aircraftName}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".glb,.gltf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onUploadGLB(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{lang === 'fr' ? 'Importer .GLB' : 'Import .GLB'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onResetDefaultAircraft}
                    className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>A350</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {openDrawer === 'systems' && (
            <div className="space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onToggleGear();
                    }}
                    className={`px-3 py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
                      telemetry.gearDown
                        ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-300 font-semibold'
                        : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {lang === 'fr' ? 'Train' : 'Gear'} [G]
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onFlapsStep(-1);
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    {lang === 'fr' ? 'Volets -' : 'Flaps -'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onFlapsStep(1);
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    {lang === 'fr' ? `Volets ${flapsDeg}° +` : `Flaps ${flapsDeg}° +`} [F]
                  </button>

                  {activeProfile?.hasAfterburner && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onToggleAfterburner();
                      }}
                      className={`px-3 py-1.5 rounded-md font-mono-tabular cursor-pointer ${
                        telemetry.afterburner
                          ? 'bg-orange-500 text-slate-950 font-bold'
                          : 'bg-slate-800 text-orange-300 hover:bg-slate-700'
                      }`}
                    >
                      {lang === 'fr' ? 'PC' : 'AB'} [T]
                    </button>
                  )}

                  {activeProfile?.hasReverser && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onToggleReverser();
                      }}
                      className={`px-3 py-1.5 rounded-md font-mono-tabular cursor-pointer ${
                        telemetry.reverser
                          ? 'bg-amber-500 text-slate-950 font-bold'
                          : 'bg-slate-800 text-amber-300 hover:bg-slate-700'
                      }`}
                    >
                      REV [Z]
                    </button>
                  )}

                  {activeProfile?.hasCanopy && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onToggleCanopy();
                      }}
                      className={`px-3 py-1.5 rounded-md cursor-pointer ${
                        telemetry.canopy
                          ? 'bg-violet-400 text-slate-950 font-bold'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {lang === 'fr' ? 'Porte' : 'Door'} [K]
                    </button>
                  )}
                </div>

                <span className="text-[11px] font-mono-tabular text-slate-400">
                  {lang === 'fr' ? 'Carburant' : 'Fuel'} {telemetry.fuelPct}%
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                <span className="text-[11px] text-slate-400">
                  {lang === 'fr' ? 'Qualité GPU :' : 'Quality:'}
                </span>
                <div className="flex items-center gap-1">
                  {QUALITY_PRESET_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onChangeQuality(opt.id);
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                        qualityPreset === opt.id
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {lang === 'fr' ? opt.labelFr : opt.labelEn}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Slim 5-Item Floating Toolbar */}
      <div
        className="pointer-events-auto rounded-lg border border-white/10 px-1.5 py-1 flex items-center gap-0.5 shadow-xl"
        style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
      >
        <button
          type="button"
          onClick={() => toggleTab('camera')}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
            openDrawer === 'camera'
              ? 'bg-amber-400 text-slate-950 font-semibold'
              : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{lang === 'fr' ? 'Vues' : 'Views'}</span>
        </button>

        <button
          type="button"
          onClick={() => toggleTab('weather')}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
            openDrawer === 'weather'
              ? 'bg-amber-400 text-slate-950 font-semibold'
              : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          <CloudSun className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{lang === 'fr' ? 'Météo' : 'Wx'}</span>
        </button>

        <button
          type="button"
          onClick={() => toggleTab('world')}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
            openDrawer === 'world'
              ? 'bg-amber-400 text-slate-950 font-semibold'
              : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          <span>OACI</span>
        </button>

        <button
          type="button"
          onClick={() => toggleTab('aircraft')}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
            openDrawer === 'aircraft'
              ? 'bg-amber-400 text-slate-950 font-semibold'
              : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          <Plane className="w-3.5 h-3.5" />
          <span>{lang === 'fr' ? 'Flotte' : 'Fleet'}</span>
        </button>

        <button
          type="button"
          onClick={() => toggleTab('systems')}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
            openDrawer === 'systems'
              ? 'bg-amber-400 text-slate-950 font-semibold'
              : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{lang === 'fr' ? 'Systèmes' : 'Sys'}</span>
        </button>

        <span className="h-3.5 w-px bg-white/12 mx-0.5" aria-hidden="true" />

        <button
          type="button"
          aria-label="Masquer les contrôles"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleCollapse();
          }}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
