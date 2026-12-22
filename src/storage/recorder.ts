import { smoothness } from '../analysis/smoothness';
import { distanceM } from '../sensors/geo';
import type { LiveState, RawPosition } from '../sensors/types';
import { appendChunk, getSamples, listSessions, putSession, type Session, type StoredSample } from './db';

const SAMPLE_MS = 100;
const FLUSH_MS = 2000;
/** tempo máximo que uma amostra espera pelo fix seguinte antes de ir para disco */
const HOLD_MS = 3000;

/** Caixa negra: amostra a 10 Hz e persiste a cada 2 s. */
export class Recorder {
  session: Session | null = null;
  error: string | null = null;
  private buffer: StoredSample[] = [];
  private seq = 0;
  private lastSample = 0;
  private lastFlush = 0;
  private lastPos: RawPosition | null = null;
  private anchor: RawPosition | null = null;
  private anchorSpeed = 0;
  private queue: Promise<void> = Promise.resolve();

  async start(now: number, simulated: boolean, vehicle?: string) {
    const session: Session = {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      startedAt: now,
      endedAt: null,
      simulated,
      vehicle,
      stats: { distance: 0, maxSpeed: 0, maxAccelG: 0, maxBrakeG: 0, maxLateralG: 0 },
      smoothness: null,
    };
    await putSession(session);
    this.session = session;
    this.buffer = [];
    this.seq = 0;
    this.lastSample = this.lastFlush = now;
    this.lastPos = this.anchor = null;
    this.error = null;
  }

  sample(s: LiveState) {
    const session = this.session;
    // Tolerância de 5 ms: a 50 Hz, o jitter faria amostrar a 8 Hz.
    if (!session || s.t - this.lastSample < SAMPLE_MS - 5) return;
    this.lastSample = s.t;
    this.buffer.push({
      t: s.t,
      lat: s.gpsFresh ? s.lat : null,
      lon: s.gpsFresh ? s.lon : null,
      speed: s.speed,
      gx: s.gx,
      gy: s.gy,
      pitch: s.pitch,
      roll: s.roll,
      cal: s.calibrated,
      distance: s.distance,
      alt: s.alt,
    });
    const st = session.stats;
    st.maxAccelG = Math.max(st.maxAccelG, s.gy);
    st.maxBrakeG = Math.max(st.maxBrakeG, -s.gy);
    st.maxLateralG = Math.max(st.maxLateralG, Math.abs(s.gx));
    if (s.t - this.lastFlush >= FLUSH_MS) void this.flush(s.t, false);
  }

  fix(speed: number, p: RawPosition) {
    const session = this.session;
    if (!session || p.accuracy > 30) return;
    // Salto impossível desde o fix anterior (GPS a reencontrar-se, restart do simulador): não é distância.
    const a = this.anchor;
    const reach = a && Math.max(speed, this.anchorSpeed) * ((p.t - a.t) / 1000) + 60 + 2 * p.accuracy;
    if (a && distanceM(a.lat, a.lon, p.lat, p.lon) > reach!) this.lastPos = null;
    this.anchorSpeed = speed;
    this.reposition(p);
    session.stats.maxSpeed = Math.max(session.stats.maxSpeed, speed);
    if (speed < 0.8) return; // parado: a deriva do GPS não conta como distância
    if (this.lastPos) session.stats.distance += distanceM(this.lastPos.lat, this.lastPos.lon, p.lat, p.lon);
    this.lastPos = p;
  }

  /**
   * A posição ao vivo é extrapolada e passa das curvas. Quando chega o fix
   * seguinte, as amostras entre os dois são interpoladas antes de gravar.
   */
  private reposition(p: RawPosition) {
    const a = this.anchor;
    this.anchor = p;
    if (!a || p.t - a.t <= 0 || p.t - a.t > 2500 || distanceM(a.lat, a.lon, p.lat, p.lon) > 150) return;
    for (const s of this.buffer) {
      if (s.lat === null || s.t < a.t || s.t > p.t) continue;
      const k = (s.t - a.t) / (p.t - a.t);
      s.lat = a.lat + (p.lat - a.lat) * k;
      s.lon = a.lon + (p.lon - a.lon) * k;
    }
  }

  /** all = false deixa em memória as amostras que ainda esperam por um fix. */
  flush(now = Date.now(), all = true): Promise<void> {
    const session = this.session;
    if (!session) return this.queue;
    const ready = (s: StoredSample) => all || s.t <= (this.anchor?.t ?? 0) || now - s.t > HOLD_MS;
    const samples = this.buffer.filter(ready);
    if (!samples.length) return this.queue;
    this.buffer = this.buffer.filter((s) => !ready(s));
    const seq = this.seq++;
    this.lastFlush = now;
    const snapshot = { ...session, stats: { ...session.stats } };
    this.queue = this.queue
      .then(() => appendChunk(snapshot, seq, samples))
      .catch(() => {
        this.error = 'Falha ao gravar. Verifica o espaço disponível.';
      });
    return this.queue;
  }

  async stop(now: number): Promise<Session | null> {
    const session = this.session;
    if (!session) return null;
    // Depois do último fix a posição é só extrapolada e já não será corrigida.
    for (const x of this.buffer) if (this.anchor && x.t > this.anchor.t) x.lat = x.lon = null;
    const flushed = this.flush(now);
    this.session = null;
    await flushed;
    return finalize(session, now);
  }
}

async function finalize(session: Session, endedAt: number): Promise<Session> {
  const done = { ...session, endedAt, smoothness: smoothness(await getSamples(session.id)) };
  await putSession(done);
  return done;
}

/** Fecha sessões que ficaram abertas porque a app foi terminada a meio. */
export async function recoverSessions() {
  for (const s of await listSessions()) {
    if (s.endedAt !== null) continue;
    const samples = await getSamples(s.id);
    await finalize(s, samples.at(-1)?.t ?? s.startedAt);
  }
}
