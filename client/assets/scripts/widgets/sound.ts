import { sys } from 'cc';

const KEY = 'fgf.sound';

export type SfxName =
  | 'tap'
  | 'deal'
  | 'flip'
  | 'chip'
  | 'raise'
  | 'allIn'
  | 'bigHand'
  | 'compare'
  | 'win'
  | 'turn'
  | 'fold'
  | 'tick'
  | 'play'
  | 'pass'
  | 'bid'
  | 'bomb'
  | 'rocket'
  | 'plane'
  | 'alert';

class Sound {
  private context: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private musicBuffer: AudioBuffer | null = null;
  enabled = sys.localStorage.getItem(KEY) !== 'off';
  music = sys.localStorage.getItem('fgf.music') === 'on';
  vibration = sys.localStorage.getItem('fgf.vibration') !== 'off';

  /** Browsers only allow audio after a user gesture. */
  unlock() {
    const Context = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!this.context && Context) this.context = new Context();
    void this.context?.resume();
    if (this.music && this.context && !this.musicSource) this.startMusic(this.context);
  }

  private startMusic(ctx: AudioContext) {
    // Render a soft arpeggio once; the audio clock loops it without JS timers.
    if (!this.musicBuffer) {
      const notes = [220, 329.63, 392, 523.25, 174.61, 261.63, 329.63, 440,
        130.81, 196, 293.66, 329.63, 196, 293.66, 392, 246.94];
      const beat = Math.round(ctx.sampleRate * 0.75);
      this.musicBuffer = ctx.createBuffer(1, notes.length * beat, ctx.sampleRate);
      const samples = this.musicBuffer.getChannelData(0);
      notes.forEach((freq, index) => {
        for (let i = 0; i < beat * 2; i++) {
          const t = i / ctx.sampleRate;
          const envelope = Math.min(1, t * 30) * Math.exp(-4 * t) * (1 - i / (beat * 2));
          samples[(index * beat + i) % samples.length] += 0.045 * envelope * Math.sin(2 * Math.PI * freq * t);
        }
      });
    }
    const source = ctx.createBufferSource();
    source.buffer = this.musicBuffer;
    source.loop = true;
    source.connect(ctx.destination);
    source.start();
    this.musicSource = source;
  }

  toggleMusic() {
    this.music = !this.music;
    sys.localStorage.setItem('fgf.music', this.music ? 'on' : 'off');
    if (this.music) this.unlock();
    else {
      this.musicSource?.stop();
      this.musicSource = null;
    }
  }

  toggleVibration() {
    this.vibration = !this.vibration;
    sys.localStorage.setItem('fgf.vibration', this.vibration ? 'on' : 'off');
    if (typeof navigator !== 'undefined') navigator.vibrate?.(this.vibration ? 24 : 0);
  }

  toggle() {
    this.enabled = !this.enabled;
    sys.localStorage.setItem(KEY, this.enabled ? 'on' : 'off');
    if (this.enabled) {
      this.unlock();
      this.play('tap');
    }
  }

  play(name: SfxName) {
    if (name === 'turn' && this.vibration && typeof navigator !== 'undefined') navigator.vibrate?.(24);
    if (!this.enabled) return;
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    switch (name) {
      case 'tap':
        this.tone(ctx, now, 620, 420, 0.032, 0.08, 'sine');
        break;
      case 'deal':
        this.noise(ctx, now, 0.055, 2200, 0.14);
        this.tone(ctx, now, 420, 260, 0.035, 0.06, 'triangle');
        break;
      case 'flip':
        this.noise(ctx, now, 0.05, 3200, 0.13);
        this.tone(ctx, now + 0.015, 760, 1080, 0.07, 0.09, 'sine');
        break;
      case 'chip':
        this.tone(ctx, now, 2250, 2100, 0.045, 0.11, 'sine');
        this.tone(ctx, now, 3420, 3280, 0.03, 0.06, 'triangle');
        this.tone(ctx, now + 0.038, 2580, 2400, 0.05, 0.09, 'sine');
        break;
      case 'raise':
        this.tone(ctx, now, 2100, 2000, 0.04, 0.11, 'sine');
        this.tone(ctx, now + 0.042, 2650, 2520, 0.045, 0.12, 'sine');
        this.tone(ctx, now + 0.088, 3250, 3120, 0.06, 0.11, 'triangle');
        break;
      case 'allIn':
        this.tone(ctx, now, 185, 68, 0.24, 0.18, 'triangle');
        this.noise(ctx, now, 0.1, 1500, 0.12);
        this.tone(ctx, now + 0.06, 1800, 1550, 0.09, 0.1, 'sine');
        break;
      case 'bigHand': {
        const chord = [587.33, 739.99, 880, 1174.66];
        chord.forEach((f, idx) => {
          this.tone(ctx, now + idx * 0.045, f, f * 1.004, 0.3, 0.1, 'sine');
        });
        break;
      }
      case 'compare':
        this.tone(ctx, now, 170, 72, 0.22, 0.22, 'sawtooth');
        this.noise(ctx, now + 0.02, 0.12, 1100, 0.16);
        this.tone(ctx, now + 0.16, 440, 290, 0.18, 0.14, 'triangle');
        break;
      case 'win': {
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
        notes.forEach((freq, idx) => {
          this.tone(ctx, now + idx * 0.075, freq, freq * 1.005, 0.26, 0.12, 'triangle');
        });
        break;
      }
      case 'turn':
        this.tone(ctx, now, 880, 880, 0.09, 0.1, 'sine');
        this.tone(ctx, now + 0.08, 1174.66, 1174.66, 0.14, 0.11, 'sine');
        break;
      case 'fold':
        this.noise(ctx, now, 0.08, 1200, 0.11);
        this.tone(ctx, now, 340, 190, 0.1, 0.08, 'sine');
        break;
      case 'tick':
        this.tone(ctx, now, 980, 820, 0.03, 0.06, 'sine');
        break;
      case 'play':
        this.noise(ctx, now, 0.045, 2400, 0.14);
        this.tone(ctx, now, 520, 320, 0.05, 0.08, 'triangle');
        break;
      case 'pass':
        this.tone(ctx, now, 340, 240, 0.075, 0.07, 'sine');
        break;
      case 'bid':
        this.tone(ctx, now, 660, 880, 0.08, 0.1, 'triangle');
        break;
      case 'bomb':
        this.tone(ctx, now, 160, 42, 0.34, 0.24, 'sawtooth');
        this.noise(ctx, now, 0.24, 900, 0.22);
        break;
      case 'rocket':
        this.tone(ctx, now, 280, 1400, 0.22, 0.16, 'sawtooth');
        this.noise(ctx, now + 0.16, 0.28, 1200, 0.24);
        this.tone(ctx, now + 0.16, 190, 48, 0.32, 0.24, 'triangle');
        break;
      case 'plane':
        this.tone(ctx, now, 240, 680, 0.26, 0.14, 'sawtooth');
        this.noise(ctx, now, 0.26, 1800, 0.12);
        break;
      case 'alert':
        this.tone(ctx, now, 1040, 1040, 0.08, 0.11, 'square');
        this.tone(ctx, now + 0.12, 1320, 1320, 0.1, 0.11, 'square');
        break;
    }
  }

  private tone(
    ctx: AudioContext,
    at: number,
    startFreq: number,
    endFreq: number,
    duration: number,
    volume: number,
    type: OscillatorType,
  ) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, at);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), at + duration);
    }
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration + 0.01);
  }

  private noise(ctx: AudioContext, at: number, duration: number, freq: number, volume: number) {
    if (!this.noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 0.25);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq, at);
    filter.Q.setValueAtTime(1.4, at);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(at);
    source.stop(at + duration + 0.01);
  }
}

export const sfx = new Sound();
