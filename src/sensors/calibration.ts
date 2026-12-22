import type { Vec3 } from './types';
import { add, cross, dot, norm, normalize, scale, sub } from './vector';

export interface Calibration {
  /** gravidade medida parado, em coordenadas do dispositivo (aponta para cima) */
  gravity: Vec3;
  /** frente do veículo estimada só pela gravidade */
  forward0: Vec3;
  /** correção de guinada em radianos, obtida por GPS (positivo = para a direita) */
  yaw: number;
  aligned: boolean;
  /** confiança na guinada, 0–1 */
  confidence?: number;
}

/** Valida uma calibração lida do armazenamento. */
export function isCalibration(c: unknown): c is Calibration {
  const x = c as Calibration | null;
  const vec = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  return !!x && vec(x.gravity) && vec(x.forward0) && Number.isFinite(x.yaw) && norm(x.gravity) > 8;
}

/** Linhas da matriz de rotação dispositivo → veículo. */
export interface Basis {
  right: Vec3;
  forward: Vec3;
  up: Vec3;
}

/**
 * A gravidade só fixa o eixo vertical. Como frente inicial usa-se a projeção
 * horizontal das costas do telemóvel (−Z), com o ecrã virado para o condutor;
 * se o telemóvel estiver deitado, usa-se o topo (+Y).
 */
export function createCalibration(gravity: Vec3): Calibration {
  const up = normalize(gravity);
  const horizontal = (v: Vec3) => sub(v, scale(up, dot(v, up)));
  let f = horizontal([0, 0, -1]);
  if (norm(f) < 0.35) f = horizontal([0, 1, 0]);
  return { gravity, forward0: normalize(f), yaw: 0, aligned: false };
}

export function basisOf(c: Calibration): Basis {
  const up = normalize(c.gravity);
  const r0 = cross(c.forward0, up);
  const forward = add(scale(c.forward0, Math.cos(c.yaw)), scale(r0, Math.sin(c.yaw)));
  return { up, forward, right: cross(forward, up) };
}

/** Multiplica R por v. Resultado: [lateral, longitudinal, vertical]. */
export const toVehicle = (b: Basis, v: Vec3): Vec3 => [dot(b.right, v), dot(b.forward, v), dot(b.up, v)];

export type StillResult = { ok: true; gravity: Vec3 } | { ok: false; reason: string };

/** Valida que as amostras de gravidade são de um veículo parado e calcula a média. */
export function averageStillGravity(samples: Vec3[]): StillResult {
  if (samples.length < 20) return { ok: false, reason: 'Sem dados suficientes do acelerómetro.' };
  const mean = scale(samples.reduce(add, [0, 0, 0] as Vec3), 1 / samples.length);
  const rms = Math.sqrt(samples.reduce((s, v) => s + norm(sub(v, mean)) ** 2, 0) / samples.length);
  // O ralenti vibra; acima disto há movimento ou o suporte está a abanar.
  if (rms > 1.2) return { ok: false, reason: 'Demasiado movimento. Calibra com o carro parado.' };
  const m = norm(mean);
  if (m < 8.5 || m > 11) return { ok: false, reason: 'Leitura de gravidade inválida.' };
  return { ok: true, gravity: mean };
}

/** confiança a partir da qual a frente é dada como alinhada */
export const ALIGNED_CONFIDENCE = 0.5;
/** peso (≈ (m/s²)²) que leva o fator de evidência a 63 % */
const EVIDENCE_SCALE = 18;

/**
 * Alinhamento automático da guinada. Em cada intervalo de GPS, e = (v·ω, dv/dt)
 * é a aceleração esperada no carro e m a média medida nos eixos iniciais
 * (yaw = 0). A guinada é a rotação que melhor leva e a m (mínimos quadrados 2D):
 *   yaw = atan2( Σ w(m_r·e_f − m_f·e_r), Σ w(m_r·e_r + m_f·e_f) )
 * Em reta isto é a projeção das acelerações com o sinal de dv/dt (a direção
 * principal); as curvas entram com peso menor, porque v·ω é mais ruidoso.
 *
 * confiança = (1 − e^(−peso/18)) · clamp((coerência − 0,6) / 0,35)
 */
export class YawAligner {
  private sin = 0;
  private cos = 0;
  private norms = 0;

  get confidence() {
    if (this.norms < 1e-6) return 0;
    const coherence = Math.hypot(this.sin, this.cos) / this.norms;
    const consistency = Math.min(1, Math.max(0, (coherence - 0.6) / 0.35));
    return (1 - Math.exp(-this.norms / EVIDENCE_SCALE)) * consistency;
  }

  /**
   * @param measured [lateral, longitudinal] nos eixos iniciais, m/s²
   * @param expected [lateral, longitudinal] segundo o GPS, m/s²
   * @returns guinada estimada, ou null enquanto não houver confiança
   */
  push(measured: [number, number], expected: [number, number]): number | null {
    const [mr, mf] = measured;
    const [er, ef] = expected;
    const m = Math.hypot(mr, mf);
    const e = Math.hypot(er, ef);
    if (e >= 0.8 && m >= 0.6) {
      const w = 1 / (1 + (er / 1.5) ** 2);
      // Evidência antiga esbate-se: o suporte pode ter rodado.
      this.sin = this.sin * 0.99 + w * (mr * ef - mf * er);
      this.cos = this.cos * 0.99 + w * (mr * er + mf * ef);
      this.norms = this.norms * 0.99 + w * m * e;
    }
    return this.confidence >= ALIGNED_CONFIDENCE ? Math.atan2(this.sin, this.cos) : null;
  }

  /** Parte de uma calibração guardada, com peso modesto para poder ser corrigida. */
  seed(yaw: number) {
    this.norms = 15;
    this.sin = 15 * Math.sin(yaw);
    this.cos = 15 * Math.cos(yaw);
  }

  reset() {
    this.sin = this.cos = this.norms = 0;
  }
}
