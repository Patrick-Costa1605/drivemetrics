/** Geometria e seleção de dados do mapa e do cartão: funções puras, testáveis em Node. */
import type { ColorToken } from '../components/theme';
import type { BrakeRun, DragRun, Session, StoredSample } from '../storage/db';

export type Coloring = 'pedals' | 'speed' | 'force';

const bucket = (v: number, limits: number[], tokens: ColorToken[]) => tokens[limits.filter((l) => v >= l).length];

/** Divergente (travagem ↔ aceleração) para os pedais; rampas de um só tom para magnitudes. */
export const COLORINGS: Record<
  Coloring,
  { label: string; token: (s: StoredSample) => ColorToken; legend: [ColorToken, string][] }
> = {
  pedals: {
    label: 'Aceleração / travagem',
    token: (s) => (s.cal ? bucket(s.gy, [-0.1, 0.1], ['brake', 'neutral', 'accel']) : 'neutral'),
    legend: [['brake', 'travagem'], ['neutral', 'neutro'], ['accel', 'aceleração']],
  },
  speed: {
    label: 'Velocidade',
    token: (s) => bucket(s.speed * 3.6, [30, 60, 90], ['s1', 's2', 's3', 's4']),
    legend: [['s1', '< 30'], ['s2', '30–60'], ['s3', '60–90'], ['s4', '> 90 km/h']],
  },
  force: {
    label: 'Força G',
    token: (s) => bucket(Math.hypot(s.gx, s.gy), [0.15, 0.3, 0.45], ['f1', 'f2', 'f3', 'f4']),
    legend: [['f1', '< 0,15'], ['f2', '0,15–0,30'], ['f3', '0,30–0,45'], ['f4', '> 0,45 g']],
  },
};

export interface Segment {
  token: ColorToken;
  /** [lat, lon] */
  points: [number, number][];
}

/** Junta pontos consecutivos da mesma cor num único traço; quebra quando falta GPS. */
export function segments(samples: StoredSample[], token: (s: StoredSample) => ColorToken): Segment[] {
  const out: Segment[] = [];
  let current = null as Segment | null;
  for (const s of samples) {
    if (s.lat === null || s.lon === null) {
      current = null;
      continue;
    }
    const point: [number, number] = [s.lat, s.lon];
    const t = token(s);
    const last: [number, number] | undefined = current?.points.at(-1);
    if (current && current.token === t) {
      if (last![0] !== point[0] || last![1] !== point[1]) current.points.push(point);
    } else {
      current = { token: t, points: last ? [last, point] : [point] };
      out.push(current);
    }
  }
  return out;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Projeção equirretangular local que encaixa o traçado na caixa, centrado e sem
 * o distorcer. Devolve null sem pelo menos dois pontos distintos.
 */
export function fitTrack(samples: StoredSample[], box: Box): ((lat: number, lon: number) => [number, number]) | null {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const s of samples) {
    if (s.lat === null || s.lon === null) continue;
    minLat = Math.min(minLat, s.lat);
    maxLat = Math.max(maxLat, s.lat);
    minLon = Math.min(minLon, s.lon);
    maxLon = Math.max(maxLon, s.lon);
  }
  // 1° de longitude encolhe com a latitude.
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = (maxLon - minLon) * k;
  const spanY = maxLat - minLat;
  if (!(spanX > 0 || spanY > 0)) return null;
  const scale = Math.min(box.w / (spanX || spanY), box.h / (spanY || spanX));
  const left = box.x + (box.w - spanX * scale) / 2;
  const top = box.y + (box.h - spanY * scale) / 2;
  return (lat, lon) => [left + (lon - minLon) * k * scale, top + (maxLat - lat) * scale];
}

/** Rumo (graus) na amostra i, a partir de posições vizinhas suficientemente afastadas. */
export function heading(samples: StoredSample[], i: number): number {
  const here = samples[i];
  if (!here || here.lat === null) return 0;
  const k = Math.cos((here.lat * Math.PI) / 180);
  for (let d = 1; d <= 50; d++) {
    const a = samples[i - d]?.lat != null ? samples[i - d] : here;
    const b = samples[i + d]?.lat != null ? samples[i + d] : here;
    const north = b.lat! - a.lat!;
    const east = (b.lon! - a.lon!) * k;
    if (Math.hypot(north, east) > 0.00005) return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
  }
  return 0;
}

export interface GPeaks {
  accel: number;
  brake: number;
  left: number;
  right: number;
}

export function gPeaks(samples: StoredSample[]): GPeaks {
  const p = { accel: 0, brake: 0, left: 0, right: 0 };
  for (const s of samples) {
    if (!s.cal) continue;
    p.accel = Math.max(p.accel, s.gy);
    p.brake = Math.max(p.brake, -s.gy);
    p.right = Math.max(p.right, s.gx);
    p.left = Math.max(p.left, -s.gx);
  }
  return p;
}

/** Tentativas feitas durante a sessão (com 2 s de folga), do mesmo tipo de fonte. */
export function runsInSession<R extends DragRun | BrakeRun>(runs: R[], session: Session, samples: StoredSample[]): R[] {
  const from = Math.min(session.startedAt, samples[0]?.t ?? session.startedAt) - 2000;
  const to = Math.max(session.endedAt ?? session.startedAt, samples.at(-1)?.t ?? 0) + 2000;
  return runs.filter((r) => r.simulated === session.simulated && r.at >= from && r.at <= to).sort((a, b) => a.at - b.at);
}

/** Melhor tempo de cada parcial entre várias tentativas. */
export function bestSplits(runs: DragRun[]): [target: number, seconds: number][] {
  const best = new Map<number, number>();
  for (const r of runs) {
    for (const [target, time] of Object.entries(r.splits) as [string, number][]) {
      best.set(Number(target), Math.min(best.get(Number(target)) ?? Infinity, time));
    }
  }
  return [...best].sort((a, b) => a[0] - b[0]);
}
