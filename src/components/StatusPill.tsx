import { controller } from '../app/controller';
import { duration, km } from './format';
import { Live } from './Live';
import { useVersion } from './store';

/** O estado em palavras; a forma do marcador acompanha a cor. */
export function StatusPill() {
  useVersion();
  const c = controller;
  const s = c.engine.state;
  const state = c.mode === 'off' ? 'off' : c.recording ? 'rec' : !s.gpsFresh ? 'nogps' : !s.calibrated ? 'uncal' : 'ready';
  const MARK = {
    off: 'border-2 border-muted',
    nogps: 'border-2 border-warn',
    uncal: 'border-2 border-warn bg-[linear-gradient(90deg,var(--color-warn)_50%,transparent_50%)]',
    ready: 'bg-ok',
    rec: 'bg-danger',
  };

  /** O estado e o pormenor são peças separadas: onde não cabem lado a lado, o pormenor passa para baixo. */
  const head = () => {
    if (state === 'off') return 'Desligado';
    if (state === 'nogps') return 'Sem GPS';
    if (state === 'uncal') return 'Por calibrar';
    if (state === 'ready') return 'Pronto';
    const session = c.recorder.session;
    return session ? `REC ${duration(Date.now() - session.startedAt)}` : 'REC';
  };
  const detail = () => {
    const { gpsFresh, gpsAccuracy } = c.engine.state;
    if (state === 'ready') return `GPS\u00a0±${Math.round(gpsAccuracy ?? 0)}\u00a0m`;
    const session = c.recorder.session;
    if (state !== 'rec' || !session) return '';
    return gpsFresh ? km(session.stats.distance) : 'sem GPS';
  };

  return (
    <div className={`@container flex min-w-0 items-center text-sm font-bold leading-tight ${state === 'rec' ? 'text-danger' : 'text-ink'}`}>
      <span aria-hidden className={`mr-1.5 size-3 shrink-0 rounded-full ${MARK[state]}`} />
      {/* a key força o texto novo quando o estado muda */}
      <div key={state} className="flex min-w-0 flex-col whitespace-nowrap @min-[13rem]:flex-row">
        <Live read={head} />
        <Live read={detail} className="@min-[13rem]:not-empty:before:whitespace-pre @min-[13rem]:not-empty:before:content-['_·_']" />
      </div>
    </div>
  );
}
