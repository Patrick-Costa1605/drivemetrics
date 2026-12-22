/**
 * Sinais sonoros gerados com Web Audio, sem ficheiros. Nunca lança exceções:
 * sem AudioContext (ou antes de unlock()) simplesmente não toca.
 */
type ContextCtor = new () => AudioContext;

interface Note {
  freq: number;
  /** atraso em relação a agora, s */
  at?: number;
  duration: number;
  type?: OscillatorType;
  volume?: number;
}

const ATTACK = 0.008;

export class TelemetrySynth {
  muted = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private nextAlert = 0;

  /** chamar num gesto do utilizador (política de autoplay) */
  unlock() {
    try {
      if (!this.ctx) {
        const g = globalThis as unknown as { AudioContext?: ContextCtor; webkitAudioContext?: ContextCtor };
        const Ctor = g.AudioContext ?? g.webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 1;
        this.master.connect(this.ctx.destination);
        // O iOS só desbloqueia o áudio depois de tocar algo dentro do gesto.
        const silent = this.ctx.createBufferSource();
        silent.buffer = this.ctx.createBuffer(1, 1, 22050);
        silent.connect(this.ctx.destination);
        silent.start();
      }
      this.resume();
    } catch {
      this.ctx = this.master = null;
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    // Também cala o que já estiver agendado.
    if (this.master) this.master.gain.value = muted ? 0 : 1;
  }

  /** luz âmbar (false) ou verde (true) da árvore de partida */
  countdownBeep(go: boolean) {
    this.play(go ? [{ freq: 1046, duration: 0.45, type: 'square', volume: 0.35 }] : [{ freq: 523, duration: 0.14, type: 'square', volume: 0.3 }]);
  }

  falseStart() {
    this.play([
      { freq: 220, duration: 0.25, type: 'sawtooth', volume: 0.35 },
      { freq: 155, at: 0.28, duration: 0.45, type: 'sawtooth', volume: 0.35 },
    ]);
  }

  /** passagem por 50 (duas notas) e 100 km/h (três, mais agudas) */
  milestone(kmh: number) {
    const freqs = kmh >= 100 ? [1175, 1480, 1760] : [784, 988];
    this.play(freqs.map((freq, i) => ({ freq, at: i * 0.09, duration: 0.11, volume: 0.3 })));
  }

  /** intensity 0–1 acima do limite; quanto maior, mais agudo e mais rápido */
  gAlert(intensity: number) {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.currentTime < this.nextAlert) return;
    const k = Math.max(0, Math.min(1, intensity));
    this.nextAlert = ctx.currentTime + 0.6 - 0.45 * k;
    this.play([{ freq: 660 + 740 * k, duration: 0.09, type: 'triangle', volume: 0.2 + 0.25 * k }]);
  }

  private resume() {
    // 'suspended' e, no iOS, 'interrupted' (chamada, app em segundo plano).
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume()?.catch(() => {});
  }

  private play(notes: Note[]) {
    const { ctx, master } = this;
    if (!ctx || !master || this.muted) return;
    try {
      this.resume();
      for (const { freq, at = 0, duration, type = 'sine', volume = 0.3 } of notes) {
        const start = ctx.currentTime + at;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        // Envolvente curta para não haver estalidos.
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(volume, start + ATTACK);
        gain.gain.setValueAtTime(volume, start + duration - 0.03);
        gain.gain.linearRampToValueAtTime(0, start + duration);
        osc.connect(gain);
        gain.connect(master);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
        osc.start(start);
        osc.stop(start + duration);
      }
    } catch {
      // O áudio é acessório: nunca pode interromper a telemetria.
    }
  }
}
