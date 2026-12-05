/**
 * Fableflight Modals:
 * 1. Pause Dialog
 * 2. Terrain Impact / Crash Dialog
 * 3. Touchdown / Challenge / Career Flight Debrief Scorecard
 */

import React from 'react';
import { Award, RotateCcw, Trophy } from 'lucide-react';
import { SimPhase, TelemetrySnapshot } from '../engine/FlightEngine';
import { LANDING_GRADES, LandingRecord } from '../fableflight/flightLog';
import { ChallengeAttemptResult } from '../fableflight/challenges';
import { LocaleLang } from '../fableflight/locales';

interface FlightModalsProps {
  phase: SimPhase;
  lang: LocaleLang;
  telemetry: TelemetrySnapshot;
  landingSummary: LandingRecord | null;
  challengeResult: ChallengeAttemptResult | null;
  careerPayout: { earnedEur: number; earnedXp: number; matchedJob: boolean } | null;
  onDismissLanding: () => void;
  onEnterReplay: () => void;
  onResume: () => void;
  onRestart: (onRunway: boolean) => void;
  onReturnTitle: () => void;
}

export const FlightModals: React.FC<FlightModalsProps> = ({
  phase,
  lang,
  telemetry,
  landingSummary,
  challengeResult,
  careerPayout,
  onDismissLanding,
  onEnterReplay,
  onResume,
  onRestart,
  onReturnTitle,
}) => {
  // Touchdown Scorecard overlay (shown seamlessly when settled on ground after landing)
  if (phase === 'playing' && landingSummary) {
    const gradeInfo = LANDING_GRADES[landingSummary.grade];
    return (
      <div
        className="fixed inset-0 z-30 flex items-center justify-center p-4"
        style={{ backgroundColor: 'rgba(4, 8, 16, 0.62)' }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bilan d'atterrissage"
          className="w-full max-w-lg rounded-xl border border-white/15 p-5 shadow-2xl"
          style={{ backgroundColor: 'rgba(7, 11, 20, 0.96)' }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] uppercase tracking-widest text-slate-400 font-display">
                {landingSummary.airportIcao} · RWY {landingSummary.runwayIdent}
              </div>
              <h2 className="font-display text-2xl font-bold mt-0.5" style={{ color: gradeInfo.color }}>
                {lang === 'fr' ? gradeInfo.labelFr : gradeInfo.labelEn}
              </h2>
            </div>
            <div className="text-right font-mono-tabular">
              <div className="text-[10px] uppercase text-slate-400">SCORE</div>
              <div className="text-3xl font-bold text-slate-50 leading-none">
                {landingSummary.score}
                <span className="text-sm text-slate-400">/100</span>
              </div>
            </div>
          </div>

          {challengeResult && (
            <div className="mt-3 p-3 rounded-lg border border-amber-400/35 bg-amber-500/10 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-amber-200">
                <Trophy className="w-4 h-4 text-amber-400" />
                <span>
                  {challengeResult.passed
                    ? lang === 'fr'
                      ? `Défi réussi · Médaille ${challengeResult.medal.toUpperCase()}`
                      : `Challenge Passed · ${challengeResult.medal.toUpperCase()}`
                    : lang === 'fr'
                      ? 'Défi non validé (score >= 55 requis)'
                      : 'Challenge Failed (Score >= 55 required)'}
                </span>
              </div>
              <span className="font-mono-tabular text-xs text-amber-300">
                Best {challengeResult.bestScore}
              </span>
            </div>
          )}

          {careerPayout && (
            <div className="mt-3 p-3 rounded-lg border border-emerald-400/35 bg-emerald-500/10 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-emerald-200">
                <Award className="w-4 h-4 text-emerald-400" />
                <span>
                  {careerPayout.matchedJob
                    ? lang === 'fr'
                      ? 'Contrat carrière accompli !'
                      : 'Career Contract Completed!'
                    : lang === 'fr'
                      ? 'Vol libre rémunéré'
                      : 'Career Flight Payout'}
                </span>
              </div>
              <div className="font-mono-tabular font-bold text-emerald-300">
                +{careerPayout.earnedEur.toLocaleString()} € · +{careerPayout.earnedXp} XP
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 my-4 py-3 border-y border-white/10 font-mono-tabular text-xs">
            <div>
              <div className="text-[10px] text-slate-400">TOUCHER</div>
              <div className="font-semibold text-slate-100 mt-0.5">-{landingSummary.sinkFpm} fpm</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">MAX G</div>
              <div className="font-semibold text-slate-100 mt-0.5">{landingSummary.maxG} G</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">AXE</div>
              <div className="font-semibold text-slate-100 mt-0.5">
                {Math.abs(landingSummary.offCentreM).toFixed(1)} m
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">CRABE</div>
              <div className="font-semibold text-slate-100 mt-0.5">{landingSummary.crabDeg}°</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">REBOND</div>
              <div className="font-semibold text-slate-100 mt-0.5">{landingSummary.bounces}</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">SEUIL</div>
              <div className="font-semibold text-slate-100 mt-0.5">{landingSummary.pastThresholdM} m</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={onDismissLanding}
              className="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              {lang === 'fr' ? 'Continuer' : 'Continue'}
            </button>
            <button
              type="button"
              onClick={() => {
                onDismissLanding();
                onEnterReplay();
              }}
              className="py-2 px-3 rounded-lg bg-sky-500/20 border border-sky-400/40 text-sky-200 hover:bg-sky-500/30 text-xs font-medium flex items-center justify-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay
            </button>
            <button
              type="button"
              onClick={() => {
                onDismissLanding();
                onRestart(false);
              }}
              className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
            >
              {lang === 'fr' ? 'Rejouer' : 'Retry'}
            </button>
            <button
              type="button"
              onClick={() => {
                onDismissLanding();
                onReturnTitle();
              }}
              className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
            >
              Menu
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase !== 'paused' && phase !== 'gameover') return null;

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(4, 8, 16, 0.72)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={phase === 'paused' ? 'Simulation en pause' : 'Fin de vol'}
        className="w-full max-w-md rounded-xl border border-white/14 p-6 shadow-2xl"
        style={{ backgroundColor: 'rgba(7, 11, 20, 0.96)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl font-bold text-slate-50 tracking-wider">
            {phase === 'paused'
              ? lang === 'fr'
                ? 'VOL EN PAUSE'
                : 'PAUSED'
              : lang === 'fr'
                ? 'AVION DÉTRUIT'
                : 'AIRCRAFT WRECKED'}
          </h2>
          <span className="font-mono-tabular text-xs text-amber-400">
            {telemetry.nearestAirportIcao}
          </span>
        </div>
        <p className="text-xs text-slate-400 mt-1">
          {phase === 'paused'
            ? telemetry.aircraftName
            : lang === 'fr'
              ? 'Redémarrez en approche ou directement sur la piste.'
              : 'Respawn in final approach or directly on the runway.'}
        </p>

        <div className="grid grid-cols-3 gap-3 my-5 py-3.5 border-y border-white/10 font-mono-tabular">
          <div>
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">Altitude max</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">
              {telemetry.maxAltFt} ft
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">Distance</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">
              {telemetry.distanceKm} km
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">Durée</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">
              {telemetry.flightTimeSec} s
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          {phase === 'paused' ? (
            <button
              type="button"
              onClick={onResume}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm tracking-widest uppercase cursor-pointer"
            >
              {lang === 'fr' ? 'Reprendre le vol' : 'Resume Flight'}
            </button>
          ) : (
            <button
              type="button"
              data-start="true"
              onClick={() => onRestart(false)}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm tracking-widest uppercase cursor-pointer"
            >
              {lang === 'fr' ? 'Relancer en vol' : 'Respawn in Air'}
            </button>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onRestart(true)}
              className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
            >
              {lang === 'fr' ? 'Départ sur piste' : 'Start on Runway'}
            </button>
            <button
              type="button"
              onClick={onReturnTitle}
              className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
            >
              {lang === 'fr' ? 'Menu principal' : 'Main Menu'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
