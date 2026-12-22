import { afterEach, describe, expect, it } from 'vitest';
import { TelemetrySynth } from '../src/audio/telemetrySynth';

class FakeParam {
  value = 0;
  setValueAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime() {}
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  type = 'sine';
  buffer: unknown = null;
  onended: (() => void) | null = null;
  started: number | null = null;
  connect() {}
  disconnect() {}
  start(at = 0) {
    this.started = at;
  }
  stop() {}
}

class FakeContext {
  static last: FakeContext;
  currentTime = 0;
  state = 'suspended';
  destination = {};
  oscillators: FakeNode[] = [];
  gains: FakeNode[] = [];
  constructor() {
    FakeContext.last = this;
  }
  createGain() {
    const n = new FakeNode();
    this.gains.push(n);
    return n;
  }
  createOscillator() {
    const n = new FakeNode();
    this.oscillators.push(n);
    return n;
  }
  createBufferSource() {
    return new FakeNode();
  }
  createBuffer() {
    return {};
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
}

const globals = globalThis as { AudioContext?: unknown };
const synth = () => {
  globals.AudioContext = FakeContext;
  const s = new TelemetrySynth();
  s.unlock();
  return { s, ctx: FakeContext.last };
};
const freqs = (ctx: FakeContext, from = 0) => ctx.oscillators.slice(from).map((o) => o.frequency.value);

afterEach(() => delete globals.AudioContext);

describe('sintetizador de telemetria', () => {
  it('não falha sem AudioContext', () => {
    const s = new TelemetrySynth();
    expect(() => {
      s.countdownBeep(true);
      s.unlock();
      s.setMuted(true);
      s.setMuted(false);
      s.falseStart();
      s.milestone(100);
      s.gAlert(1);
    }).not.toThrow();
  });

  it('desbloqueia o contexto no gesto e distingue os sinais', () => {
    const { s, ctx } = synth();
    expect(ctx.state).toBe('running');
    s.countdownBeep(false);
    s.countdownBeep(true);
    const [amber, green] = freqs(ctx);
    expect(green).toBeGreaterThan(amber);
    s.milestone(50);
    expect(ctx.oscillators).toHaveLength(4);
    s.milestone(100);
    expect(ctx.oscillators).toHaveLength(7);
    s.falseStart();
    expect(ctx.oscillators).toHaveLength(9);
  });

  it('limita a cadência do alerta G, que acelera e sobe com a intensidade', () => {
    const { s, ctx } = synth();
    const count = (intensity: number) => {
      const from = ctx.oscillators.length;
      for (let i = 0; i < 300; i++) {
        ctx.currentTime += 0.01;
        s.gAlert(intensity);
      }
      return { n: ctx.oscillators.length - from, freq: freqs(ctx, from)[0] };
    };
    const weak = count(0);
    const strong = count(1);
    expect(weak.n).toBeLessThanOrEqual(6);
    expect(strong.n).toBeGreaterThan(weak.n * 2);
    expect(strong.n).toBeLessThanOrEqual(20);
    expect(strong.freq).toBeGreaterThan(weak.freq);
  });

  it('em silêncio não agenda nada e cala o ganho principal', () => {
    const { s, ctx } = synth();
    s.setMuted(true);
    s.countdownBeep(true);
    s.gAlert(1);
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.gains[0].gain.value).toBe(0);
    s.setMuted(false);
    expect(ctx.gains[0].gain.value).toBe(1);
  });
});
