import { controller } from '../../app/controller';
import type { Session } from '../../storage/db';
import { dayLabel, duration, km, kmh, timeOfDay } from '../format';
import { RouteThumb } from './RouteThumb';
import { ScoreBadge, SimTag } from './score';

/** Viagens agrupadas por dia. */
export function TripList({
  sessions,
  selected,
  onOpen,
  className = '',
}: {
  sessions: Session[];
  selected?: string;
  onOpen: (s: Session) => void;
  className?: string;
}) {
  const days: [string, Session[]][] = [];
  for (const s of sessions) {
    const label = dayLabel(s.startedAt);
    if (days.at(-1)?.[0] === label) days.at(-1)![1].push(s);
    else days.push([label, [s]]);
  }

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {days.map(([label, trips]) => (
        <section key={label} aria-label={label}>
          <h2 className="mb-1 text-sm font-bold text-muted">{label}</h2>
          <ul className="grid gap-2 short:grid-cols-2">
            {trips.map((s) => (
              <li key={s.id} className="min-w-0">
                <Trip session={s} selected={s.id === selected} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Trip({ session: s, selected, onOpen }: { session: Session; selected: boolean; onOpen: (s: Session) => void }) {
  const open = s.endedAt !== null;
  return (
    <button
      type="button"
      data-trip={s.id}
      disabled={!open}
      aria-current={selected || undefined}
      onClick={() => onOpen(s)}
      className={`flex min-h-20 w-full items-center gap-2 rounded-ui border p-2 text-left enabled:active:scale-[.99] ${selected ? 'border-accent bg-panel shadow-[inset_4px_0_0_var(--color-accent)]' : 'border-line'}`}
    >
      <RouteThumb id={open ? s.id : null} />
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-bold leading-tight">
          {timeOfDay(s.startedAt)}
          {s.simulated && <SimTag />}
        </span>
        {s.endedAt === null ? (
          <span className="block text-sm text-muted">{s.id === controller.recorder.session?.id ? 'A gravar…' : 'Por fechar: reabre a app'}</span>
        ) : (
          <>
            <span className="block truncate text-sm">
              {km(s.stats.distance)} · {duration(s.endedAt - s.startedAt)}
            </span>
            <span className="block truncate text-sm text-muted">máx. {kmh(s.stats.maxSpeed)} km/h</span>
          </>
        )}
      </span>
      <ScoreBadge score={s.smoothness?.score ?? null} />
    </button>
  );
}
