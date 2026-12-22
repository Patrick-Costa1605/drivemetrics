import { BrakeTimer } from '../analysis/braking';
import { DragTimer } from '../analysis/drag';
import { StageTimer } from '../analysis/stage';
import { TelemetrySynth } from '../audio/telemetrySynth';
import { DeviceSensorSource, isIOS, requestSensorPermissions } from '../sensors/device';
import { SensorEngine } from '../sensors/engine';
import { Simulator, type VehicleProfileId } from '../sensors/simulator';
import type { LiveState, SensorSource } from '../sensors/types';
import { ScreenWakeLock } from '../sensors/wakeLock';
import { deleteSession, getSamples, getSession, putBrake, putDrag, putStage } from '../storage/db';
import { Recorder, recoverSessions } from '../storage/recorder';
import { getSettings, subscribeSettings, updateSettings } from './settings';

const CALIBRATION_KEY = 'drivemetrics.calibration';
const TREE_STEP_MS = 500;
const SIM_REACTION_MS = 350;

export type Mode = 'off' | 'device' | 'simulator';
/** árvore de luzes da partida; red = falsa partida */
export type TreePhase = 'off' | 'amber1' | 'amber2' | 'amber3' | 'green' | 'red';

export interface Peaks {
  /** máximo combinado e respetiva posição */
  g: number;
  gx: number;
  gy: number;
  /** máximos separados, todos positivos, em g */
  accel: number;
  brake: number;
  left: number;
  right: number;
}

const noPeaks = (): Peaks => ({ g: 0, gx: 0, gy: 0, accel: 0, brake: 0, left: 0, right: 0 });

/** Liga fontes, motor, gravador e cronómetros. Vive fora do React para sobreviver à navegação. */
class Controller {
  readonly engine = new SensorEngine(typeof navigator !== 'undefined' && isIOS());
  readonly recorder = new Recorder();
  readonly drag = new DragTimer();
  readonly brake = new BrakeTimer();
  readonly stage = new StageTimer();
  readonly synth = new TelemetrySynth();
  mode: Mode = 'off';
  notice: string | null = null;
  peak: Peaks = noPeaks();
  tree: TreePhase = 'off';
  /** tempo de reação da última partida, s */
  reaction: number | null = null;
  stageReferenceId: string | null = null;
  /** muda sempre que há algo discreto novo para mostrar */
  version = 0;
  readonly ready: Promise<void>;

  private source: SensorSource | null = null;
  private readonly wakeLock = new ScreenWakeLock();
  private listeners = new Set<() => void>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private autoCalibrate: ReturnType<typeof setTimeout> | null = null;
  private greenAt = 0;
  private starting = false;
  private toggling = false;
  private lockWanted = false;
  private lastSignature = '';
  private lastMilestoneKmh = 0;
  private savedDrag = 0;
  private savedBrake = false;
  private savedStage = false;

  constructor() {
    this.engine.onSample((s) => this.onSample(s));
    this.engine.onFix((t, speed, p, source) => {
      this.recorder.fix(speed, p);
      // Uma velocidade repetida não é uma medição: os cronómetros não a podem ver.
      if (source !== 'held') {
        this.drag.fix(t, speed, source === 'derived');
        this.brake.fix(t, speed, source === 'derived');
      }
      this.persistResults();
      this.emitIfChanged();
    });
    this.engine.onError(() => this.emitIfChanged());
    this.synth.setMuted(getSettings().muted);
    subscribeSettings(() => {
      this.synth.setMuted(getSettings().muted);
      this.emit();
    });
    this.ready = recoverSessions().catch(() => {});
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void this.recorder.flush();
      });
    }
  }

  private onSample(s: LiveState) {
    const p = this.peak;
    const g = Math.hypot(s.gx, s.gy);
    if (g > p.g) Object.assign(p, { g, gx: s.gx, gy: s.gy });
    p.accel = Math.max(p.accel, s.gy);
    p.brake = Math.max(p.brake, -s.gy);
    p.right = Math.max(p.right, s.gx);
    p.left = Math.max(p.left, -s.gx);

    this.recorder.sample(s);
    this.brake.sample(s.t, s.gy, s.speed, s.distance, s);
    this.stage.sample(s.t, s.lat, s.lon, s.speed, Math.hypot(s.gx, s.gy));
    this.runDrag(s);
    this.alerts(s);
    this.persistResults();
    this.emitIfChanged();
  }

  private runDrag(s: LiveState) {
    const before = this.drag.state.phase;
    this.drag.sample(s.t, s.gy, s.speed, s.distance, s);
    const d = this.drag.state;
    if (before === 'armed' && d.phase === 'running') {
      if (this.tree === 'green') this.reaction = Math.max(0, (d.t0 - this.greenAt) / 1000);
      else if (this.tree !== 'off') {
        this.clearTimers();
        this.drag.reset('Falsa partida: o carro mexeu antes do verde.');
        this.tree = 'red';
        this.synth.falseStart();
      }
    }
    // As luzes apagam-se pouco depois da partida; o vermelho fica até nova ação.
    const launched = this.tree === 'green' && d.phase === 'running' && d.elapsed > 1.5;
    const ended = before === 'running' && d.phase !== 'running' && this.tree !== 'red';
    if (launched || ended) this.tree = 'off';
    if (d.phase === 'running') {
      const kmh = s.speed * 3.6;
      for (const mark of [50, 100]) {
        if (this.lastMilestoneKmh < mark && kmh >= mark) {
          this.lastMilestoneKmh = mark;
          this.synth.milestone(mark);
        }
      }
    }
  }

  private alerts(s: LiveState) {
    if (!s.calibrated || s.speed < 3) return;
    const { lateralAlertG, brakeAlertG } = getSettings();
    const excess = Math.max(Math.abs(s.gx) - lateralAlertG, -s.gy - brakeAlertG);
    if (excess > 0) this.synth.gAlert(Math.min(1, excess / 0.3));
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private emit() {
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  /** Notifica a UI só quando muda algo discreto; os valores contínuos são lidos em rAF. */
  private emitIfChanged() {
    // Falsa partida, tentativa abortada ou troço abandonado também largam o ecrã.
    if (this.lockWanted) this.releaseWakeLock();
    const s = this.engine.state;
    const signature = [
      s.calibrated, s.headingAligned, Math.round(s.alignment * 20), s.gpsFresh, s.error, s.stationary,
      this.drag.state.phase, this.drag.state.message, Object.keys(this.drag.state.splits).length,
      this.brake.state.phase, this.brake.state.message,
      this.stage.state.phase, this.stage.state.message,
      this.tree, this.recorder.error,
      this.source instanceof Simulator ? this.source.gear : 0,
    ].join('|');
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.emit();
  }

  get recording() {
    return this.recorder.session !== null;
  }

  get simulator(): Simulator | null {
    return this.source instanceof Simulator ? this.source : null;
  }

  /** metros até à partida do troço escolhido; muda continuamente, ler em rAF */
  get distanceToStageStart(): number | null {
    return this.stage.distanceToStart(this.engine.state.lat, this.engine.state.lon);
  }

  /** Chamar diretamente num onClick (requisito do iOS). */
  async connectDevice() {
    if (this.mode === 'device' || this.recording) return;
    this.synth.unlock();
    const permission = requestSensorPermissions();
    const result = await permission;
    if (!result.ok) {
      this.notice = result.reason!;
      return this.emit();
    }
    this.use(new DeviceSensorSource(), 'device');
    try {
      const saved = localStorage.getItem(CALIBRATION_KEY);
      if (saved) {
        this.engine.setCalibration(JSON.parse(saved));
        if (this.engine.getCalibration()) this.notice = 'Calibração anterior reposta. Se moveste o suporte, calibra de novo.';
        else this.forgetCalibration();
      }
    } catch {
      this.forgetCalibration();
    }
    this.emit();
  }

  private forgetCalibration() {
    try {
      localStorage.removeItem(CALIBRATION_KEY);
    } catch {
      // armazenamento bloqueado: não há nada a apagar
    }
  }

  async toggleSimulator() {
    this.synth.unlock();
    // Um segundo toque enquanto a sessão fecha voltaria a ligar o que o primeiro vai desligar.
    if (this.toggling) return;
    if (this.recording) {
      this.toggling = true;
      try {
        await this.stopRecording();
      } finally {
        this.toggling = false;
      }
    }
    if (this.mode === 'simulator') return this.disconnect();
    const sim = new Simulator();
    sim.setProfile(getSettings().simProfile);
    this.use(sim, 'simulator');
    // O simulador arranca parado, o que permite calibrar sozinho.
    this.autoCalibrate = setTimeout(() => this.calibrate(), 1800);
    this.emit();
  }

  setSimProfile(id: VehicleProfileId) {
    updateSettings({ simProfile: id });
    this.simulator?.setProfile(id);
    this.emit();
  }

  private use(source: SensorSource, mode: Mode) {
    this.disconnect();
    this.source = source;
    this.mode = mode;
    source.start(this.engine);
  }

  disconnect() {
    if (this.autoCalibrate) clearTimeout(this.autoCalibrate);
    this.clearTimers();
    this.source?.stop();
    this.source = null;
    this.mode = 'off';
    this.notice = null;
    this.tree = 'off';
    this.engine.reset();
    this.drag.reset();
    this.brake.reset();
    this.stage.reset();
    this.releaseWakeLock();
    this.resetPeak();
    this.emit();
  }

  calibrate() {
    const result = this.engine.calibrate();
    if (result.ok) {
      this.saveCalibration();
      this.resetPeak();
      this.notice = 'Suporte calibrado.';
    } else this.notice = result.reason;
    this.emit();
  }

  private saveCalibration() {
    const calibration = this.engine.getCalibration();
    if (this.mode !== 'device' || !calibration) return;
    try {
      localStorage.setItem(CALIBRATION_KEY, JSON.stringify(calibration));
    } catch {
      // sem armazenamento: recalibra-se na próxima vez
    }
  }

  resetPeak() {
    this.peak = noPeaks();
    this.emit();
  }

  async startRecording() {
    if (this.mode === 'off' || this.recording || this.starting) return;
    this.starting = true;
    this.acquireWakeLock();
    const source = this.source;
    try {
      // A recuperação não pode apanhar a sessão que vai ser criada.
      await this.ready;
      if (this.source === source) {
        await this.recorder.start(Date.now(), this.mode === 'simulator', this.simulator?.profile);
        // A fonte pode ter sido desligada enquanto se abria o armazenamento.
        if (this.source === source) this.resetPeak();
        else await this.discardRecording();
      }
    } catch {
      this.notice = 'Não foi possível abrir o armazenamento local.';
    } finally {
      this.starting = false;
      this.releaseWakeLock();
    }
    this.emit();
  }

  private async discardRecording() {
    const session = await this.recorder.stop(Date.now());
    if (session) await deleteSession(session.id);
  }

  async stopRecording() {
    this.saveCalibration();
    const done = this.recorder.stop(Date.now());
    this.releaseWakeLock();
    this.emit();
    let session = null;
    try {
      session = await done;
      this.notice = 'Sessão guardada no histórico.';
    } catch {
      this.notice = 'Falha no armazenamento ao fechar a sessão. É recuperada quando reabrires a app.';
    }
    this.emit();
    return session;
  }

  private acquireWakeLock() {
    this.lockWanted = true;
    void this.wakeLock.acquire();
  }

  /** Só liberta se nada precisar do ecrã; timers pendentes = partida em preparação. */
  private releaseWakeLock() {
    const busy = ['armed', 'running', 'braking'];
    if (this.recording || this.starting || this.timers.size) return;
    if ([this.drag, this.brake, this.stage].some((t) => busy.includes(t.state.phase))) return;
    this.lockWanted = false;
    void this.wakeLock.release();
  }

  private later(ms: number, fn: () => void) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  }

  /** Corre fn quando o carro estiver imóvel. */
  private whenStill(fn: () => void) {
    const s = this.engine.state;
    if (s.speed < 0.3 && Math.abs(s.gy) < 0.05) fn();
    else this.later(200, () => this.whenStill(fn));
  }

  /** Arma o cronómetro e corre a árvore de luzes. */
  armDrag() {
    this.synth.unlock();
    this.cancelTests();
    this.reaction = null;
    this.lastMilestoneKmh = 0;
    const start = () => {
      if (!this.drag.arm(this.engine.state.speed, this.engine.state.calibrated)) return this.emit();
      const lights: TreePhase[] = ['amber1', 'amber2', 'amber3', 'green'];
      lights.forEach((light, i) =>
        this.later((i + 1) * TREE_STEP_MS, () => {
          this.tree = light;
          if (light === 'green') {
            this.greenAt = this.engine.state.t;
            const sim = this.simulator;
            if (sim) this.later(SIM_REACTION_MS, () => sim.launch());
          }
          this.synth.countdownBeep(light === 'green');
          this.emit();
        }),
      );
      this.emit();
    };
    this.acquireWakeLock();
    if (this.simulator) {
      this.simulator.halt();
      this.drag.reset('Simulador a imobilizar o carro…');
      this.later(300, () => this.whenStill(start));
      this.emit();
    } else start();
  }

  armBrake() {
    this.synth.unlock();
    this.cancelTests();
    if (this.brake.arm(this.engine.state.speed, this.engine.state.calibrated)) {
      this.acquireWakeLock();
      this.simulator?.brakeTest();
    }
    this.emit();
  }

  /** Escolhe a sessão contra a qual se mede o delta. */
  async setStageReference(sessionId: string | null) {
    this.stage.setReference(null);
    this.stageReferenceId = null;
    if (sessionId && (await getSession(sessionId))) {
      const track = StageTimer.buildTrack(await getSamples(sessionId));
      if (track) {
        this.stage.setReference(track);
        this.stageReferenceId = sessionId;
      } else this.stage.reset('Essa sessão não tem um trajeto utilizável.');
    }
    this.emit();
  }

  armStage() {
    this.synth.unlock();
    this.cancelTests();
    this.savedStage = false;
    if (this.stage.arm()) {
      this.acquireWakeLock();
      this.simulator?.restart();
    }
    this.emit();
  }

  /** Cancela drag, travagem e troço. */
  cancelTests() {
    this.clearTimers();
    this.tree = 'off';
    this.drag.reset();
    this.brake.reset();
    this.stage.reset();
    this.savedBrake = false;
    this.simulator?.resume();
    this.releaseWakeLock();
    this.emit();
  }

  private persistResults() {
    const simulated = this.mode === 'simulator';
    const d = this.drag.state;
    if (d.phase === 'done' && !d.approximate && this.savedDrag !== d.t0) {
      this.savedDrag = d.t0;
      this.reportSave(
        putDrag({ id: d.t0.toString(36), at: d.t0, simulated, splits: d.splits, curve: d.curve, reaction: this.reaction }),
      );
    }
    const b = this.brake.state;
    if (b.phase === 'done' && !b.approximate && !this.savedBrake) {
      this.savedBrake = true;
      const at = this.engine.state.t;
      this.reportSave(putBrake({ id: at.toString(36), at, simulated, fromKmh: b.fromKmh, distance: b.distance, time: b.time }));
    }
    const st = this.stage.state;
    if (st.phase === 'done' && !this.savedStage && st.total !== null && this.stageReferenceId) {
      this.savedStage = true;
      const at = this.engine.state.t;
      this.reportSave(
        putStage({
          id: at.toString(36),
          referenceId: this.stageReferenceId,
          at,
          simulated,
          total: st.total,
          delta: st.delta ?? 0,
        }),
      );
    }
  }

  private reportSave(saving: Promise<void>) {
    void saving.then(
      () => this.emit(),
      () => {
        this.notice = 'Não foi possível guardar o resultado: falha no armazenamento local.';
        this.emit();
      },
    );
  }
}

export const controller = new Controller();
