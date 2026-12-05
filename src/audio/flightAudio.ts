/**
 * Fableflight Hybrid Aviation Soundscape Engine
 * - Instant zero-latency procedural Web Audio synthesis (jet, turboprop, piston, rocket)
 * - Async real Fableflight WAV/OGG sample hydration (`fa18_idle_loop`, `fa18_mil_loop`,
 *   `fa18_afterburner_ignite/loop/rumble_loop`, `fa18_cockpit_loop`, and menu chord/flyby cues)
 * - Smooth crossfading by RPM, Afterburner, Reverser, and Interior/Exterior Camera Mode.
 */

import { FlightState } from '../physics/flightPhysics';

const SAMPLE_URLS = {
  idle: '/fableflight/audio/fa18_idle_loop.wav',
  mil: '/fableflight/audio/fa18_mil_loop.wav',
  abIgnite: '/fableflight/audio/fa18_afterburner_ignite.wav',
  abLoop: '/fableflight/audio/fa18_afterburner_loop.wav',
  abRumble: '/fableflight/audio/fa18_afterburner_rumble_loop.wav',
  cockpit: '/fableflight/audio/fa18_cockpit_loop.wav',
} as const;

const MENU_URLS = [
  '/fableflight/audio/menu/chords1.ogg',
  '/fableflight/audio/menu/chords2.ogg',
  '/fableflight/audio/menu/chords3.ogg',
  '/fableflight/audio/menu/chords4.ogg',
  '/fableflight/audio/menu/flyby1.ogg',
  '/fableflight/audio/menu/flyby2.ogg',
  '/fableflight/audio/menu/flyby3.ogg',
];

export class FlightAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Procedural base nodes
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private turbineGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Real sampled Fableflight loop nodes
  private samplesLoaded = false;
  private samplesLoading = false;
  private idleSrc: AudioBufferSourceNode | null = null;
  private milSrc: AudioBufferSourceNode | null = null;
  private abSrc: AudioBufferSourceNode | null = null;
  private rumbleSrc: AudioBufferSourceNode | null = null;
  private cockpitSrc: AudioBufferSourceNode | null = null;
  private abIgniteBuf: AudioBuffer | null = null;

  private idleGain: GainNode | null = null;
  private milGain: GainNode | null = null;
  private abGain: GainNode | null = null;
  private rumbleGain: GainNode | null = null;
  private cockpitGain: GainNode | null = null;

  private menuBuffers: AudioBuffer[] = [];

  private engineType: 'jet' | 'turboprop' | 'piston' | 'rocket' = 'jet';
  private stallCooldown = 0;
  private wasOnGround = false;
  private wasAfterburner = false;
  private muted = false;
  private running = false;
  private isCockpitView = false;

  public setEngineType(type: 'jet' | 'turboprop' | 'piston' | 'rocket'): void {
    this.engineType = type;
  }

  public setCockpitView(inCockpit: boolean): void {
    this.isCockpitView = inCockpit;
  }

  public initAndStart(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.running = true;
      this.applyMute();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.24;
      master.connect(ctx.destination);
      this.masterGain = master;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.22;
      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 300;
      engGain.connect(engFilter);
      engFilter.connect(master);
      this.engineGain = engGain;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 52;
      osc1.connect(engGain);
      osc1.start();
      this.engineOsc1 = osc1;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 104;
      osc2.connect(engGain);
      osc2.start();
      this.engineOsc2 = osc2;

      const tGain = ctx.createGain();
      tGain.gain.value = 0.0;
      tGain.connect(master);
      this.turbineGain = tGain;

      const tOsc = ctx.createOscillator();
      tOsc.type = 'sine';
      tOsc.frequency.value = 380;
      tOsc.connect(tGain);
      tOsc.start();
      this.turbineOsc = tOsc;

      const bufSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.7;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.04;

      noiseSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      noiseSrc.start();

      this.windFilter = windFilter;
      this.windGain = windGain;
      this.running = true;

      void this.loadRealSamples(ctx, master);
    } catch {
      // Autoplay blocked or AudioContext unavailable
    }
  }

  private async fetchDecode(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      return await ctx.decodeAudioData(ab);
    } catch {
      return null;
    }
  }

  private async loadRealSamples(ctx: AudioContext, master: GainNode): Promise<void> {
    if (this.samplesLoading || this.samplesLoaded) return;
    this.samplesLoading = true;
    try {
      const [idle, mil, abIgnite, abLoop, abRumble, cockpit] = await Promise.all([
        this.fetchDecode(ctx, SAMPLE_URLS.idle),
        this.fetchDecode(ctx, SAMPLE_URLS.mil),
        this.fetchDecode(ctx, SAMPLE_URLS.abIgnite),
        this.fetchDecode(ctx, SAMPLE_URLS.abLoop),
        this.fetchDecode(ctx, SAMPLE_URLS.abRumble),
        this.fetchDecode(ctx, SAMPLE_URLS.cockpit),
      ]);
      if (!this.ctx) return;

      this.abIgniteBuf = abIgnite;

      const mountLoop = (buf: AudioBuffer | null): [AudioBufferSourceNode | null, GainNode | null] => {
        if (!buf) return [null, null];
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(master);
        src.start();
        return [src, g];
      };

      [this.idleSrc, this.idleGain] = mountLoop(idle);
      [this.milSrc, this.milGain] = mountLoop(mil);
      [this.abSrc, this.abGain] = mountLoop(abLoop);
      [this.rumbleSrc, this.rumbleGain] = mountLoop(abRumble);
      [this.cockpitSrc, this.cockpitGain] = mountLoop(cockpit);
      this.samplesLoaded = Boolean(idle && mil);
    } finally {
      this.samplesLoading = false;
    }
  }

  public async playMenuCue(index?: number): Promise<void> {
    this.initAndStart();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const pick = index !== undefined ? index % MENU_URLS.length : Math.floor(Math.random() * 4);
    let buf = this.menuBuffers[pick];
    if (!buf) {
      const decoded = await this.fetchDecode(this.ctx, MENU_URLS[pick]);
      if (!decoded || !this.ctx || !this.masterGain) return;
      this.menuBuffers[pick] = decoded;
      buf = decoded;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, this.ctx.currentTime);
    src.connect(g);
    g.connect(this.masterGain);
    src.start();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMute();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public pause(): void {
    this.running = false;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  private applyMute(): void {
    if (this.masterGain && this.ctx) {
      const target = !this.running || this.muted ? 0 : 0.24;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    }
  }

  public update(state: FlightState, dt: number): void {
    if (!this.ctx || !this.running || this.muted) {
      this.wasOnGround = state.onGround;
      this.wasAfterburner = state.afterburner > 0.25;
      return;
    }

    const now = this.ctx.currentTime;
    const isJetSampled =
      this.samplesLoaded && (this.engineType === 'jet' || this.engineType === 'rocket');
    const interiorScale = this.isCockpitView ? 0.36 : 1.0;

    if (isJetSampled && this.idleGain && this.milGain && this.idleSrc && this.milSrc) {
      // Mute procedural oscillators down when authentic jet WAV loops are active
      if (this.engineGain) this.engineGain.gain.setTargetAtTime(0.02, now, 0.12);
      if (this.turbineGain) {
        this.turbineGain.gain.setTargetAtTime((0.01 + state.rpm * 0.03) * interiorScale, now, 0.1);
      }

      const rpm = Math.max(0.15, Math.min(1.1, state.rpm));
      const abOn = state.afterburner > 0.25;
      const idleW = Math.max(0, 1 - rpm * 1.35) * interiorScale;
      const milW = Math.min(1, rpm * 1.15) * (abOn ? 0.55 : 0.85) * interiorScale;
      const abW = state.afterburner * 0.92 * interiorScale;

      this.idleSrc.playbackRate.setTargetAtTime(0.88 + rpm * 0.28, now, 0.1);
      this.milSrc.playbackRate.setTargetAtTime(0.76 + rpm * 0.42, now, 0.1);
      this.idleGain.gain.setTargetAtTime(idleW * 0.55, now, 0.08);
      this.milGain.gain.setTargetAtTime(milW * 0.65, now, 0.08);

      if (this.abGain && this.abSrc) {
        this.abSrc.playbackRate.setTargetAtTime(0.95 + rpm * 0.18, now, 0.08);
        this.abGain.gain.setTargetAtTime(abW * 0.6, now, 0.06);
      }
      if (this.rumbleGain) {
        this.rumbleGain.gain.setTargetAtTime(abW * 0.52, now, 0.08);
      }
      if (this.cockpitGain) {
        this.cockpitGain.gain.setTargetAtTime(this.isCockpitView ? 0.48 : 0, now, 0.09);
      }

      if (abOn && !this.wasAfterburner && this.abIgniteBuf && this.masterGain) {
        const ign = this.ctx.createBufferSource();
        ign.buffer = this.abIgniteBuf;
        const g = this.ctx.createGain();
        g.gain.value = 0.65 * interiorScale;
        ign.connect(g);
        g.connect(this.masterGain);
        ign.start();
      }
    } else if (this.engineOsc1 && this.engineOsc2 && this.engineGain) {
      if (this.engineType === 'jet' || this.engineType === 'rocket') {
        const jetBase = (this.engineType === 'rocket' ? 68 : 48) + state.rpm * 48;
        this.engineOsc1.frequency.setTargetAtTime(jetBase, now, 0.09);
        this.engineOsc2.frequency.setTargetAtTime(jetBase * 1.5, now, 0.09);
        this.engineGain.gain.setTargetAtTime(
          (0.14 + state.rpm * 0.22 + (state.afterburner ? 0.14 : 0)) * interiorScale,
          now,
          0.09
        );
        if (this.turbineOsc && this.turbineGain) {
          this.turbineOsc.frequency.setTargetAtTime(320 + state.rpm * 960, now, 0.1);
          this.turbineGain.gain.setTargetAtTime((0.018 + state.rpm * 0.055) * interiorScale, now, 0.1);
        }
      } else {
        const baseFreq = (this.engineType === 'piston' ? 32 : 40) + state.rpm * 64;
        this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.08);
        this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.08);
        this.engineGain.gain.setTargetAtTime((0.18 + state.rpm * 0.24) * interiorScale, now, 0.08);
        if (this.turbineGain) {
          this.turbineGain.gain.setTargetAtTime(0, now, 0.08);
        }
      }
    }

    if (this.windFilter && this.windGain) {
      const speedNorm = Math.min(1, state.iasKnots / 320);
      const revBoost = state.reverser ? 0.18 : 0;
      this.windFilter.frequency.setTargetAtTime(240 + speedNorm * 1300, now, 0.1);
      this.windGain.gain.setTargetAtTime((speedNorm * 0.28 + revBoost) * interiorScale, now, 0.1);
    }

    // Stall warning horn
    this.stallCooldown = Math.max(0, this.stallCooldown - dt);
    if (state.stalled && this.stallCooldown <= 0) {
      this.stallCooldown = 0.45;
      this.playBeep(880, 0.12, 0.18);
    }

    // Touchdown tire chirp
    if (state.onGround && !this.wasOnGround && state.iasKnots > 25) {
      this.playBeep(210, 0.09, 0.24);
    }
    this.wasOnGround = state.onGround;
    this.wasAfterburner = state.afterburner > 0.25;
  }

  private playBeep(freq: number, duration: number, vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(vol, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }

  public dispose(): void {
    this.running = false;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
