import type { StoredSample } from '../storage/db';

export interface Smoothness {
  /** 0–100 */
  score: number;
  /** RMS do jerk, g/s */
  jerk: number;
  /** fração do tempo em movimento acima de 0,3 g */
  intenseShare: number;
  /** episódios acima de 0,45 g */
  harshEvents: number;
}

const BIN_MS = 500;
const MIN_BINS = 60;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const jerkPenalty = (jerk: number) => 40 * clamp01((jerk - 0.07) / 0.35);
const intensePenalty = (share: number) => 35 * clamp01(share / 0.3);

/**
 * score = 100 − 40·J − 35·I − 25·E, com
 *   J = (jerkRMS − 0,07) / 0,35     (suavidade dos pedais e do volante)
 *   I = tempo acima de 0,3 g / 30 %
 *   E = episódios > 0,45 g por 10 min / 8
 * cada termo limitado a [0, 1]. Só conta tempo calibrado e em movimento.
 */
export function smoothness(samples: StoredSample[]): Smoothness | null {
  // Médias de 0,5 s: retiram vibração antes de derivar.
  const bins = new Map<number, { x: number; y: number; n: number }>();
  for (const s of samples) {
    if (!s.cal || s.speed < 1.4) continue;
    const key = Math.floor(s.t / BIN_MS);
    const b = bins.get(key) ?? { x: 0, y: 0, n: 0 };
    b.x += s.gx;
    b.y += s.gy;
    b.n++;
    bins.set(key, b);
  }
  if (bins.size < MIN_BINS) return null;

  let jerkSq = 0;
  let jerkN = 0;
  let intense = 0;
  let harshEvents = 0;
  let inHarsh = false;
  let prev: { key: number; x: number; y: number } | null = null;

  for (const [key, b] of [...bins].sort((a, c) => a[0] - c[0])) {
    const x = b.x / b.n;
    const y = b.y / b.n;
    const g = Math.hypot(x, y);
    if (g > 0.3) intense++;
    // Histerese para um só episódio não contar várias vezes.
    if (!inHarsh && g > 0.45) {
      harshEvents++;
      inHarsh = true;
    } else if (g < 0.3) inHarsh = false;
    if (prev && key === prev.key + 1) {
      jerkSq += (Math.hypot(x - prev.x, y - prev.y) / (BIN_MS / 1000)) ** 2;
      jerkN++;
    }
    prev = { key, x, y };
  }

  const jerk = jerkN ? Math.sqrt(jerkSq / jerkN) : 0;
  const intenseShare = intense / bins.size;
  const minutes = (bins.size * BIN_MS) / 60_000;
  // Mínimo de 10 min para um único susto numa viagem curta não pesar demasiado.
  const per10min = (harshEvents / Math.max(10, minutes)) * 10;
  const score = Math.round(100 - jerkPenalty(jerk) - intensePenalty(intenseShare) - 25 * clamp01(per10min / 8));
  return { score, jerk, intenseShare, harshEvents };
}

/**
 * Pontos que cada termo tirou, inteiros que somam exatamente 100 − score.
 * A duração em movimento não fica guardada, por isso o termo das manobras
 * bruscas é o que sobra dos outros dois (serve também para sessões antigas).
 */
export function scoreBreakdown(s: Smoothness): { label: string; penalty: number }[] {
  // Sessões guardadas podem não ter todos os campos.
  if (![s.score, s.jerk, s.intenseShare, s.harshEvents].every(Number.isFinite)) return [];
  const total = 100 - s.score;
  const jerk = jerkPenalty(s.jerk);
  const intense = intensePenalty(s.intenseShare);
  const harsh = s.harshEvents > 0 ? Math.min(25, Math.max(0, total - jerk - intense)) : 0;
  const raw = [jerk, intense, harsh];
  const sum = jerk + intense + harsh;
  // O score foi arredondado: reparte o total pelos maiores restos.
  const exact = raw.map((x) => (sum ? (x * total) / sum : 0));
  const points = exact.map(Math.floor);
  const order = [0, 1, 2].sort((a, b) => exact[b] - points[b] - (exact[a] - points[a]));
  for (let left = sum ? total - points[0] - points[1] - points[2] : 0, i = 0; left > 0; left--, i++) points[order[i % 3]]++;
  if (points[0] + points[1] + points[2] !== total) return [];
  return ['Solavancos', 'Tempo acima de 0,3 g', 'Manobras bruscas'].map((label, i) => ({ label, penalty: points[i] }));
}
