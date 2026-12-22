import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { controller } from '../app/controller';
import { listSessions, type Session } from '../storage/db';
import { dateTime, duration, km, kmh } from './format';
import { SessionDetail } from './SessionDetail';

export function History() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [open, setOpen] = useState<Session | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      controller.ready
        .then(listSessions)
        .then((s) => alive && setSessions(s))
        .catch(() => alive && setError(true));
    void load();
    const unsubscribe = controller.subscribe(() => void load());
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [open]);

  if (open) return <SessionDetail session={open} onBack={() => setOpen(null)} />;
  if (error) return <p className="text-danger">Não foi possível ler o armazenamento local.</p>;
  if (!sessions) return <p className="text-muted">A carregar…</p>;

  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-xl font-semibold">Histórico</h1>
      {!sessions.length && <p className="text-muted">Ainda não há viagens. Inicia uma gravação no Cockpit.</p>}
      {sessions.map((s) => (
        <button
          key={s.id}
          disabled={s.endedAt === null}
          onClick={() => setOpen(s)}
          className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left"
        >
          <span className="w-12 text-center text-2xl font-bold tabular-nums">{s.smoothness?.score ?? '—'}</span>
          <span className="flex-1">
            <span className="block font-medium">
              {dateTime(s.startedAt)}
              {s.simulated && <span className="ml-2 text-xs text-warn">simulada</span>}
            </span>
            <span className="text-sm tabular-nums text-muted">
              {s.endedAt === null ? (s.id === controller.recorder.session?.id ? 'A gravar…' : 'Por fechar: reabre a app') : `${duration(s.endedAt - s.startedAt)} · ${km(s.stats.distance)} · máx.\u00a0${kmh(s.stats.maxSpeed)}\u00a0km/h`}
            </span>
          </span>
          <ChevronRight className="text-muted" />
        </button>
      ))}
    </div>
  );
}
