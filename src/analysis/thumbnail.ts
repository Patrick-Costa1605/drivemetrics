/** Miniatura do trajeto de uma sessão, como atributo `d` de um <path> SVG. */
import { fitTrack, segments } from '../export/layout';
import type { StoredSample } from '../storage/db';

/** folga para a espessura do traço não ser cortada */
const PAD = 2;
/** desvio máximo, em unidades do SVG, entre o traçado simplificado e o original */
const TOLERANCE = 0.5;

type Point = [number, number];

/** Douglas–Peucker, sem recursão (há sessões com dezenas de milhares de pontos). */
function simplify(points: Point[]): Point[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const [ax, ay] = points[from];
    const dx = points[to][0] - ax;
    const dy = points[to][1] - ay;
    let worst = TOLERANCE;
    let index = 0;
    for (let i = from + 1; i < to; i++) {
      const [px, py] = points[i];
      // Distância ao segmento e não à reta: um percurso de ida e volta não pode colapsar.
      const k = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(px - ax - k * dx, py - ay - k * dy);
      if (d > worst) [worst, index] = [d, i];
    }
    if (!index) continue;
    keep[index] = 1;
    stack.push([from, index], [index, to]);
  }
  return points.filter((_, i) => keep[i]);
}

/** '' sem pelo menos dois pontos distintos. Uma falha de GPS abre um novo subtraçado. */
export function routePath(samples: StoredSample[], width: number, height: number): string {
  const project = fitTrack(samples, { x: PAD, y: PAD, w: width - 2 * PAD, h: height - 2 * PAD });
  if (!project) return '';
  return segments(samples, () => 's1')
    .filter((s) => s.points.length > 1)
    .map((s) =>
      simplify(s.points.map(([lat, lon]) => project(lat, lon)))
        .map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`)
        .join(''),
    )
    .join('');
}
