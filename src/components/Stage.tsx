import { Flag, History, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { controller } from '../app/controller';
import { listSessions, listStages, type Session, type StageRun } from '../storage/db';
import { dateTime, duration, km, kmh } from './format';
import { Live, LiveBar } from './Live';
import { useFrame } from './loop';
import { useVersion } from './store';
import { Button, Sheet } from './ui';

const signed = (s: number) => `${s <= 0 ? '−' : '+'}${Math.abs(s).toFixed(2)}`;
const stageTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const HINTS = {
  idle: 'Escolhe uma viagem de referência e arma.',
  armed: 'Segue para o ponto de partida do trajeto.',
  running: 'Em troço.',
  done: 'Troço concluído.',
};

export function Stage() {
  const version = useVersion();
  const c = controller;
  const st = c.stage.state;
  const off = c.mode === 'off';
  const busy = st.phase === 'armed' || st.phase === 'running';
  const [sessions, setSessions] = useState<Session[]>([]);
  const [runs, setRuns] = useState<StageRun[] | null>(null);

  useEffect(() => {
    void c.ready
      .then(listSessions)
      .then((all) => setSessions(all.filter((s) => s.endedAt !== null && s.stats.distance > 100)))
      .catch(() => {});
  }, [c, version]);

  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto_auto] gap-2 landscape:grid-cols-2 landscape:grid-rows-[auto_minmax(0,1fr)_auto] landscape:gap-x-4">
      <label className="flex flex-col gap-1 text-sm text-muted landscape:col-start-1">
        Referência
        <select
          value={c.stageReferenceId ?? ''}
          disabled={busy}
          onChange={(e) => void c.setStageReference(e.target.value || null)}
          className="h-12 rounded-xl border-2 border-line bg-panel px-2 text-base text-ink"
        >
          <option value="">{sessions.length ? 'Escolher viagem…' : 'Grava primeiro uma viagem'}</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {dateTime(s.startedAt)} · {km(s.stats.distance)} · {duration(s.endedAt! - s.startedAt)}
              {s.simulated ? ' · sim' : ''}
            </option>
          ))}
        </select>
      </label>

      <Delta />

      <section className="flex flex-col justify-center gap-2 landscape:col-start-2 landscape:row-span-2 landscape:row-start-1">
        <dl className="grid grid-cols-2 gap-1.5 text-center">
          <div className="rounded-lg border border-line bg-panel py-2">
            <dt className="text-xs text-muted">Tempo</dt>
            <dd className="text-3xl font-bold tabular-nums">
              <Live read={() => stageTime(c.stage.state.total ?? c.stage.state.elapsed)} />
            </dd>
          </div>
          <div className="rounded-lg border border-line bg-panel py-2">
            <dt className="text-xs text-muted">km/h</dt>
            <dd className="text-3xl font-bold tabular-nums">
              <Live read={() => String(kmh(c.engine.state.speed))} />
            </dd>
          </div>
        </dl>
        <div className="flex items-center gap-2 text-xs text-muted">
          <LiveBar label="Progresso no troço" read={() => c.stage.state.progress} />
          <span className="w-10 text-right font-bold tabular-nums text-ink">
            <Live read={() => `${Math.round(c.stage.state.progress * 100)}%`} />
          </span>
        </div>
        <p role="status" className="text-center text-sm">
          {st.message ?? (st.phase === 'idle' && c.stageReferenceId ? 'Arma o troço para começar.' : HINTS[st.phase])}
        </p>
        {c.stage.reference?.lateStart && (
          <p className="text-center text-xs text-warn">Referência gravada sem calibração: o delta pode errar cerca de 1 s.</p>
        )}
      </section>

      <section className="grid grid-cols-[1fr_auto] gap-2 landscape:col-span-2">
        {busy ? (
          <Button className="h-16 border-warn text-lg text-warn short:h-14" onClick={() => c.cancelTests()}>
            <X /> Cancelar
          </Button>
        ) : (
          <Button variant="primary" className="h-16 text-lg short:h-14" disabled={off || !c.stageReferenceId} onClick={() => c.armStage()}>
            <Flag /> {off ? 'Liga os sensores' : 'Armar troço'}
          </Button>
        )}
        <Button className="h-16 short:h-14" aria-label="Passagens anteriores" onClick={() => void listStages().then(setRuns)}>
          <History />
        </Button>
      </section>

      {runs && (
        <Sheet title="Passagens anteriores" onClose={() => setRuns(null)}>
          {!runs.length && <p className="text-muted">Ainda não há passagens.</p>}
          <ul className="flex flex-col gap-2">
            {runs.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-panel p-3 text-sm tabular-nums">
                <span className="text-muted">
                  {dateTime(r.at)}
                  {r.simulated && ' · simulada'}
                </span>
                <b>{stageTime(r.total)}</b>
                <b className={r.delta <= 0 ? 'text-accel' : 'text-brake'}>{signed(r.delta)} s</b>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </div>
  );
}

/** O sinal e a palavra dizem o mesmo que a cor. */
function Delta() {
  const box = useRef<HTMLElement>(null);
  const value = useRef<HTMLDivElement>(null);
  const word = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);

  useFrame(() => {
    const delta = controller.stage.state.delta;
    const text = delta === null ? '±0.00' : signed(delta);
    if (!box.current || text === last.current) return;
    last.current = text;
    value.current!.textContent = delta === null ? '—' : text;
    word.current!.textContent = delta === null ? 'delta' : delta <= 0 ? '▲ mais rápido' : '▼ mais lento';
    box.current.dataset.trend = delta === null ? 'none' : delta <= 0 ? 'faster' : 'slower';
  });

  return (
    <section
      ref={box}
      aria-label="Delta contra a referência"
      className="group flex min-h-0 flex-col items-center justify-center rounded-2xl border-2 border-line landscape:col-start-1 data-[trend=faster]:border-accel data-[trend=slower]:border-brake"
    >
      <div ref={value} className="text-[min(15vh,17vw)] font-bold leading-none tabular-nums short:text-[20vh] group-data-[trend=faster]:text-accel group-data-[trend=slower]:text-brake" />
      <div ref={word} className="text-sm font-semibold text-muted" />
    </section>
  );
}
