/** Recordes pessoais. Resultados aproximados nunca chegam ao armazenamento, por isso não há o que filtrar aqui. */
import type { BrakeRun, DragRun } from '../storage/db';

export interface RecordOptions {
  /** o simulador e o carro a sério nunca se misturam */
  simulated: boolean;
  /** tentativa a ignorar, para comparar uma passagem com as restantes */
  excludeId?: string;
}

const eligible = <R extends DragRun | BrakeRun>(runs: R[], { simulated, excludeId }: RecordOptions) =>
  runs.filter((r) => r.simulated === simulated && r.id !== excludeId);

/** Melhor tempo (s) de cada parcial, indexado pelo alvo em km/h. */
export function bestSplits(runs: DragRun[], opts: RecordOptions): Record<number, number> {
  const best: Record<number, number> = {};
  for (const r of eligible(runs, opts)) {
    for (const [target, time] of Object.entries(r.splits)) {
      best[Number(target)] = Math.min(best[Number(target)] ?? Infinity, time);
    }
  }
  return best;
}

/** A travagem 100–0 em menos metros; em empate, a mais rápida. */
export function bestBrake(runs: BrakeRun[], opts: RecordOptions): BrakeRun | null {
  return eligible(runs, opts).sort((a, b) => a.distance - b.distance || a.time - b.time)[0] ?? null;
}
