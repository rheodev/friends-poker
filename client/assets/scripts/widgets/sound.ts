import { sys } from 'cc';

const KEY = 'fgf.sound';

export type SfxName =
  | 'tap'
  | 'deal'
  | 'flip'
  | 'chip'
  | 'raise'
  | 'bigHand'
  | 'compare'
  | 'win'
  | 'turn'
  | 'fold'
  | 'tick';

class Sound {
  private context: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  enabled = sys.localStorage.getItem(KEY) !== 'off';

  /** Browsers only allow audio after a user gesture. */
  unlock() {
    const Context = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!this.context && Context) this.context = new Context();
    void this.context?.resume();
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
    const ctx = this.context;
    if (!this.enabled || !ctx || ctx.state !== 'running') return;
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
