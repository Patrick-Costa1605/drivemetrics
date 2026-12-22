import { ChevronRight } from 'lucide-react';
import { scoreBreakdown } from '../../analysis/smoothness';
import type { Session } from '../../storage/db';
import { num, percent } from '../format';
import { grade, ScoreBadge } from './score';

/** Penalização máxima de um termo do score: escala comum das barras. */
const MAX_PENALTY = 40;

/** Como correu (score e palavra) e porquê (as três penalizações). */
export function Verdict({ smoothness: sm }: { smoothness: Session['smoothness'] }) {
  if (!sm)
    return (
      <section aria-label="Suavidade" className="flex items-center gap-3">
        <ScoreBadge score={null} large />
        <p className="text-sm text-muted">Sem score: são precisos pelo menos 30 s em movimento com o suporte calibrado.</p>
      </section>
    );

  const parts = scoreBreakdown(sm).map((p) => ({ ...p, penalty: Math.abs(p.penalty) }));
  const worst = parts.reduce((a, b) => (b.penalty > a.penalty ? b : a), parts[0]);

  return (
    <section aria-label="Suavidade" className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <ScoreBadge score={sm.score} large />
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-snug">Condução {grade(sm.score).toLowerCase()}</h2>
          {worst && (
            <p className="text-sm text-muted">
              {worst.penalty > 0 ? `O que mais pesou: ${worst.label.toLowerCase()}.` : 'Sem penalizações.'}
            </p>
          )}
        </div>
      </div>
      <details className="group">
        <summary className="flex min-h-12 items-center gap-1 text-sm font-bold">
          <ChevronRight aria-hidden size={18} className="group-open:rotate-90" /> Detalhes do score
        </summary>
        <dl aria-label="Penalizações" className="flex flex-col gap-1">
          {parts.map((p) => (
            <div key={p.label} className="flex items-center gap-2 text-sm">
              <dt className="min-w-0 flex-1 truncate">{p.label}</dt>
              <dd aria-hidden className="h-2 w-24 shrink-0 bg-line">
                <div className="h-full rounded-r bg-accent" style={{ width: `${Math.min(100, (p.penalty / MAX_PENALTY) * 100)}%` }} />
              </dd>
              <dd className="w-8 shrink-0 text-right font-bold">{Math.round(p.penalty) ? `−${Math.round(p.penalty)}` : '0'}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 text-xs text-muted">
          {sm.harshEvents} {sm.harshEvents === 1 ? 'manobra brusca' : 'manobras bruscas'} · {percent(sm.intenseShare)} acima de 0,3 g · jerk {num(sm.jerk, 2)} g/s
        </p>
      </details>
    </section>
  );
}
