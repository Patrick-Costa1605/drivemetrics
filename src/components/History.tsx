import { Route } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { controller } from '../app/controller';
import { listSessions, type Session } from '../storage/db';
import { TestsView } from './history/TestsView';
import { TripList } from './history/TripList';
import { useDesk } from './history/useDesk';
import { goTo } from './nav';
import { SessionDetail } from './SessionDetail';
import { Button, EmptyState, SegmentedControl } from './ui';

type View = 'trips' | 'tests';

/** Sobrevive à troca de separador. */
let lastView: View = 'trips';

export function History() {
  const [view, setViewState] = useState<View>(lastView);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [open, setOpen] = useState<Session | null>(null);
  const [error, setError] = useState(false);
  const [removed, setRemoved] = useState(0);
  const desk = useDesk();
  /** posição da lista, para voltar ao mesmo sítio */
  const scroll = useRef(0);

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
  }, [removed]);

  useLayoutEffect(() => {
    if (!open && !desk) document.getElementById('main')!.scrollTop = scroll.current;
  }, [open, desk]);

  const setView = (next: View) => {
    lastView = next;
    setViewState(next);
  };
  const show = (s: Session) => {
    if (!desk) scroll.current = document.getElementById('main')!.scrollTop;
    setOpen(s);
  };
  const close = () => {
    setOpen(null);
    setRemoved((n) => n + 1);
  };

  // no desktop há sempre um detalhe: o escolhido ou a viagem mais recente
  const current = sessions?.find((s) => s.id === open?.id) ?? (desk ? sessions?.find((s) => s.endedAt !== null) : undefined);

  if (!desk && open) return <SessionDetail key={open.id} session={open} onBack={close} />;

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-bold short:sr-only desk:text-2xl">Histórico</h1>
      <SegmentedControl
        label="Vista"
        className={`short:w-full ${desk && view === 'trips' ? 'w-full' : 'w-52'}`}
        options={[
          { value: 'trips', label: 'Viagens' },
          { value: 'tests', label: 'Testes' },
        ]}
        value={view}
        onChange={setView}
      />
    </header>
  );

  const status = error ? (
    <p className="text-danger">Não foi possível ler o armazenamento local.</p>
  ) : !sessions ? (
    <p className="text-muted">A carregar…</p>
  ) : !sessions.length ? (
    <EmptyState
      icon={<Route size={40} />}
      title="Ainda não há viagens"
      action={
        <Button variant="primary" onClick={() => goTo('cockpit')}>
          Ir para o Cockpit
        </Button>
      }
    >
      Grava a primeira no Cockpit.
    </EmptyState>
  ) : null;

  if (desk && view === 'trips' && !status)
    return (
      <div className="flex h-full gap-4">
        <div className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto pr-1">
          {header}
          <TripList sessions={sessions!} selected={current?.id} onOpen={show} />
        </div>
        <div key={current?.id} className="min-w-0 flex-1 overflow-y-auto pr-1">
          {current && <SessionDetail session={current} onBack={close} embedded />}
        </div>
      </div>
    );

  return (
    <div className="flex min-h-full flex-col gap-3">
      {header}
      {view === 'tests' ? <TestsView /> : (status ?? <TripList sessions={sessions!} onOpen={show} />)}
    </div>
  );
}
