export type Vec3 = [number, number, number];

/** Leitura crua de DeviceMotion, em coordenadas do dispositivo (m/s²). */
export interface RawMotion {
  /** epoch ms */
  t: number;
  /** aceleração sem gravidade; null se o dispositivo não a fornecer */
  acceleration: Vec3 | null;
  accelerationIncludingGravity: Vec3;
  /** velocidade angular em rad/s em torno dos eixos X, Y, Z do DISPOSITIVO; null sem giroscópio */
  angularVelocity?: Vec3 | null;
}

/** Ângulos de DeviceOrientation, em graus. */
export interface RawOrientation {
  t: number;
  beta: number;
  gamma: number;
}

export interface RawPosition {
  /** instante da MEDIÇÃO; o evento pode ser entregue com atraso */
  t: number;
  /** metros; null se indisponível */
  altitude?: number | null;
  lat: number;
  lon: number;
  /** m/s; null quando o GPS não a calcula */
  speed: number | null;
  /** graus a partir do norte; null parado ou indisponível */
  heading: number | null;
  /** metros */
  accuracy: number;
}

export interface SensorListener {
  motion(m: RawMotion): void;
  orientation(o: RawOrientation): void;
  position(p: RawPosition): void;
  error(message: string): void;
}

export interface SensorSource {
  readonly simulated: boolean;
  start(listener: SensorListener): void;
  stop(): void;
}

/** Amostra processada, no referencial do veículo. */
export interface TelemetrySample {
  t: number;
  lat: number | null;
  lon: number | null;
  /** m/s */
  speed: number;
  /** força G lateral; positivo = curva à direita */
  gx: number;
  /** força G longitudinal; positivo = aceleração, negativo = travagem */
  gy: number;
  /** graus; positivo = frente levantada */
  pitch: number;
  /** graus; positivo = lado direito em baixo */
  roll: number;
  /** metros percorridos desde que a fonte foi ligada (fundido, monótono) */
  distance?: number;
  /** metros de altitude */
  alt?: number | null;
}

export interface LiveState extends TelemetrySample {
  distance: number;
  alt: number | null;
  /** confiança no alinhamento da frente, 0–1 */
  alignment: number;
  /** desvio-padrão da velocidade fundida, m/s */
  speedSigma: number;
  /**
   * Aceleração horizontal filtrada [lateral, longitudinal], g, nos eixos da
   * calibração: não roda quando a frente é alinhada a meio de uma manobra.
   */
  horizontal: [number, number];
  /** guinada filtrada, rad/s, positiva à direita; 0 sem giroscópio */
  yawRate: number;
  /** veículo parado, confirmado pelos sensores */
  stationary: boolean;
  calibrated: boolean;
  /** true depois de a direção da frente ser confirmada pelo GPS */
  headingAligned: boolean;
  gpsAccuracy: number | null;
  gpsFresh: boolean;
  motionFresh: boolean;
  error: string | null;
}
