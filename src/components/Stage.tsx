import { ChevronRight, Flag, FlaskConical, History, Radio, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { StageState, StageTrack } from '../analysis/stage';
import { controller } from '../app/controller';
import { listSessions, listStages, type Session, type StageRun } from '../storage/db';
import { retrySensors, toggleSimulator } from './actions';
import { dateTime, duration, km, kmh, metres, signed, stageTime } from './format';
import { Live, LiveBar } from './Live';
import { useFrame } from './loop';
import { goTo } from './nav';
import { useVersion } from './store';
import { Button, EmptyState, IconButton, ListRow, Sheet, Stat, StatGrid } from './ui';

/** comprimento mínimo de um trajeto de referência (ver StageTimer.buildTrack) */
const MIN_REFERENCE_M = 200;
/** raio da linha de partida (ver StageTimer) */
const GATE_M = 30;

const summary = (s: Session) => `${km(s.stats.distance)} · ${duration(s.endedAt! - s.startedAt)}`;

const deltaText = (delta: number) => signed(delta, Math.abs(delta) < 10 ? 2 : 1);
/* Os heróis desta caixa são curtos ("+1,18") ou longos ("12:40,2"): cada um com a largura que tem. */
const SHORT_HERO = 'whitespace-nowrap text-hero-delta portrait:text-[min(15vh,28vw)] short:text-[min(28vh,13vw)] desk:text-[min(20vh,9vw,10rem)]';
const LONG_HERO = 'whitespace-nowrap text-hero-delta portrait:text-[min(12vh,22vw)] short:text-[min(22vh,11vw)] desk:text-[min(16vh,7vw,8rem)]';

const distanceText = (m: number) => (m < 1000 ? metres(m, 0) : km(m));

export function Stage() {
  const version = useVersion();
  const c = controller;
  const st = c.stage.state;
  const off = c.mode === 'off';
  const busy = st.phase === 'armed' || st.phase === 'running';
  const reference = c.stage.reference;
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [runs, setRuns] = useState<StageRun[]>([]);
  const [sheet, setSheet] = useState<'reference' | 'runs' | null>(null);

  useEffect(() => {
    void c.ready
      .then(listSessions)
      .then((all) => setSessions(all.filter((s) => s.endedAt !== null && s.stats.distance >= MIN_REFERENCE_M)))
      .catch(() => setSessions([]));
    void c.ready.then(listStages).then(setRuns).catch(() => {});
  }, [c, version]);

  if (!sessions) return null;

  const connect = (
    <Button variant="primary" size="lg" onClick={retrySensors}>
      <Radio className="shrink-0" /> {c.notice ? 'Tentar de novo' : 'Ligar sensores'}
    </Button>
  );
  const trySimulator = (
    <Button className="min-h-14 min-w-0 flex-1 whitespace-nowrap !px-2" onClick={() => void toggleSimulator()}>
      <FlaskConical size={20} className="shrink-0" /> Experimentar sem carro
    </Button>
  );

  if (!sessions.length && !reference)
    return (
      <EmptyState
        icon={<Flag size={40} />}
        title="Ainda não há um trajeto"
        action={
          off ? (
            <div className="flex w-full max-w-sm flex-col gap-2">
              {connect}
              {trySimulator}
            </div>
          ) : (
            <Button variant="primary" size="lg" onClick={() => goTo('cockpit')}>
              Ir para o Cockpit
            </Button>
          )
        }
      >
        Grava no Cockpit uma viagem com pelo menos {MIN_REFERENCE_M} m para correres contra ela.
      </EmptyState>
    );

  const referenceSheet = sheet === 'reference' && (
    <Sheet title="Escolher referência" onClose={() => setSheet(null)}>
      {sessions.map((s) => (
        <ListRow
          key={s.id}
          title={dateTime(s.startedAt)}
          subtitle={`${summary(s)} · máx. ${kmh(s.stats.maxSpeed)} km/h${s.simulated ? ' · sim' : ''}`}
          selected={s.id === c.stageReferenceId}
          onClick={() => {
            setSheet(null);
            void c.setStageReference(s.id);
          }}
        />
      ))}
    </Sheet>
  );

  const runsSheet = sheet === 'runs' && (
    <Sheet title="Passagens anteriores" onClose={() => setSheet(null)}>
      {!runs.length && <p className="text-muted">Ainda não há passagens.</p>}
      <ul>
        {[...runs]
          .sort((a, b) => b.at - a.at)
          .map((r) => (
            <li key={r.id} className="flex min-h-14 items-center justify-between gap-2 border-b border-line">
              <span className="text-sm text-muted">
                {dateTime(r.at)}
                {r.simulated && ' · simulada'}
              </span>
              <b className="ml-auto text-xl">{stageTime(r.total)}</b>
              <b className={`w-24 text-right ${r.delta <= 0 ? 'text-accel' : 'text-brake'}`}>
                {r.delta <= 0 ? '▲' : '▼'} {signed(r.delta)}
              </b>
            </li>
          ))}
      </ul>
    </Sheet>
  );

  // sem referência não há progresso nem tempos: só a escolha
  if (!reference && !c.stageReferenceId)
    return (
      <>
        <EmptyState
          // deitado, com a falha de sensores por cima, o ícone não cabe
          icon={<Flag size={40} className="short:hidden" />}
          title="Escolhe o trajeto"
          action={
            <div data-actions className="flex w-full max-w-sm flex-col gap-2 short:max-w-lg">
              <div className="flex gap-2">
                <Button variant="primary" size="lg" className="min-w-0 flex-1" onClick={() => setSheet('reference')}>
                  Escolher viagem
                </Button>
                {runs.length > 0 && (
                  <IconButton variant="secondary" className="!size-14" label="Passagens anteriores" onClick={() => setSheet('runs')}>
                    <History />
                  </IconButton>
                )}
              </div>
              {off && (
                <div className="flex flex-col gap-2 short:flex-row">
                  <Button size="lg" className="whitespace-nowrap short:flex-1 short:!px-2 short:!text-base" onClick={retrySensors}>
                    <Radio className="shrink-0" /> {c.notice ? 'Tentar de novo' : 'Ligar sensores'}
                  </Button>
                  <div className="flex short:flex-1">{trySimulator}</div>
                </div>
              )}
            </div>
          }
        >
          A viagem de referência é aquela contra a qual vais correr.
        </EmptyState>
        {referenceSheet}
        {runsSheet}
      </>
    );

  const chosen = sessions.find((s) => s.id === c.stageReferenceId);
  const best = runs
    .filter((r) => r.referenceId === c.stageReferenceId && r.simulated === (c.mode === 'simulator'))
    .reduce<StageRun | null>((a, r) => (a && a.total <= r.total ? a : r), null);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 short:grid short:grid-cols-2 short:grid-rows-[minmax(0,1fr)_auto] short:gap-x-4 desk:grid desk:grid-cols-2 desk:grid-rows-[minmax(0,1fr)_auto] desk:gap-x-8">
      <div className="flex min-h-0 flex-1 flex-col gap-2 short:col-start-1 short:row-span-2 short:row-start-1 desk:col-start-1 desk:row-start-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => setSheet('reference')}
          className="flex min-h-14 shrink-0 items-center gap-2 rounded-ui border border-line-strong px-3 text-left enabled:active:scale-[.98] disabled:!opacity-100 short:min-h-12"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm leading-tight text-muted">Referência{chosen?.simulated && ' · simulada'}</span>
            <span className="block truncate text-base font-bold leading-tight">
              {chosen ? `${dateTime(chosen.startedAt)} · ${summary(chosen)}` : 'Escolher viagem'}
            </span>
          </span>
          {!busy && <ChevronRight aria-hidden className="shrink-0 text-muted" />}
        </button>
        <Board state={st} reference={reference} best={best} off={off} />
        {reference?.lateStart && (
          <p className="shrink-0 text-center text-sm font-bold text-warn">≈ Referência sem calibração: o delta pode errar cerca de 1 s.</p>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-2 short:col-start-2 short:row-start-1 short:justify-center desk:col-start-2 desk:row-start-1 desk:justify-center">
        <Progress reference={reference} />
        <StatGrid columns={3}>
          <Stat
            label={st.phase === 'done' ? 'Final' : 'Tempo'}
            value={<Live read={() => (c.stage.state.phase === 'idle' || c.stage.state.phase === 'armed' ? '—' : stageTime(c.stage.state.total ?? c.stage.state.elapsed))} />}
          />
          <Stat label="km/h" value={off ? '—' : <Live read={() => String(kmh(c.engine.state.speed))} />} />
          <Stat
            label="Previsto"
            value={
              <Live
                read={() => {
                  const { delta, phase } = c.stage.state;
                  const ref = c.stage.reference;
                  return ref && delta !== null && phase === 'running' ? stageTime(ref.total + delta) : '—';
                }}
              />
            }
          />
        </StatGrid>
      </div>

      <div
        data-actions
        className="flex shrink-0 flex-col gap-2 short:col-start-2 short:row-start-2 desk:col-span-2 desk:row-start-2 desk:w-full desk:max-w-md desk:justify-self-center"
      >
        {busy ? (
          <Button variant="warn" size="lg" onClick={() => c.cancelTests()}>
            <X /> Cancelar troço
          </Button>
        ) : (
          <>
            {off && connect}
            <div className="flex gap-2">
              {off ? (
                trySimulator
              ) : (
                <Button variant="primary" size="lg" className="flex-1" disabled={!c.stageReferenceId} onClick={() => c.armStage()}>
                  <Flag /> {st.phase === 'done' ? 'Nova passagem' : 'Armar troço'}
                </Button>
              )}
              <IconButton variant="secondary" className="!size-14" label="Passagens anteriores" onClick={() => setSheet('runs')}>
                <History />
              </IconButton>
            </div>
          </>
        )}
      </div>

      {referenceSheet}
      {runsSheet}
    </div>
  );
}

function Progress({ reference }: { reference: StageTrack | null }) {
  const c = controller;
  return (
    <div className="flex flex-col gap-1">
      <LiveBar label="Progresso no troço" read={() => c.stage.state.progress} className="h-4" />
      <div className="flex justify-between gap-2 text-sm text-muted">
        <Live read={() => (reference ? km(c.stage.state.progress * reference.length) : '—')} />
        <b className="text-ink">
          <Live read={() => `${Math.round(c.stage.state.progress * 100)}%`} />
        </b>
        <Live read={() => (reference ? `faltam ${km((1 - c.stage.state.progress) * reference.length)}` : '—')} />
      </div>
    </div>
  );
}

/** A caixa flexível: conforme a fase, referência, distância à partida ou delta. */
function Board({ state: st, reference, best, off }: { state: StageState; reference: StageTrack | null; best: StageRun | null; off: boolean }) {
  if (st.phase === 'running' || st.phase === 'done') return <Delta done={st.phase === 'done'} late={!!reference?.lateStart} />;
  if (st.phase === 'armed') return <ToStart />;
  return (
    <Box>
      {st.message && (
        <p role="status" className="text-base font-bold text-warn">
          {st.message}
        </p>
      )}
      {reference ? (
        <>
          <div className="text-sm text-muted">Tempo de referência</div>
          <div className={LONG_HERO}>{stageTime(reference.total)}</div>
          <div className="text-sm text-muted">{km(reference.length)}</div>
          {best && (
            <div className="text-base">
              Melhor passagem <b>{stageTime(best.total)}</b>
            </div>
          )}
          {!off && <StartDistance />}
        </>
      ) : (
        <p className="max-w-xs text-base text-muted">
          {off ? 'Liga os sensores e escolhe a viagem de referência.' : 'Escolhe a viagem contra a qual queres correr.'}
        </p>
      )}
    </Box>
  );
}

function Box({ children }: { children: ReactNode }) {
  return <section className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 overflow-hidden text-center">{children}</section>;
}

function StartDistance() {
  return (
    <div className="text-base text-muted">
      <Live
        read={() => {
          const m = controller.distanceToStageStart;
          return m === null ? '' : m <= GATE_M ? '● Na linha de partida' : `Partida a ${distanceText(m)}`;
        }}
      />
    </div>
  );
}

/** Armado: o que interessa é quanto falta até à linha. */
function ToStart() {
  return (
    <Box>
      <div className="text-lg font-bold">Armado</div>
      <div className={SHORT_HERO}>
        <Live
          read={() => {
            const m = controller.distanceToStageStart;
            return m === null ? '—' : distanceText(m);
          }}
        />
      </div>
      <p role="status" className="max-w-xs text-base text-muted">
        <Live
          read={() => {
            const m = controller.distanceToStageStart;
            return m !== null && m <= GATE_M
              ? 'Na linha de partida. O relógio conta quando arrancares.'
              : 'até à partida. Segue para o início do trajeto.';
          }}
        />
      </p>
    </Box>
  );
}

/** O sinal, a seta e a palavra dizem o mesmo que a cor. */
function Delta({ done, late }: { done: boolean; late: boolean }) {
  const box = useRef<HTMLElement>(null);
  const value = useRef<HTMLDivElement>(null);
  const word = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);

  useFrame(() => {
    const delta = controller.stage.state.delta;
    const text = delta === null ? '—' : deltaText(delta);
    if (!box.current || text === last.current) return;
    last.current = text;
    value.current!.textContent = text;
    word.current!.textContent = delta === null ? 'delta' : delta <= 0 ? '▲ MAIS RÁPIDO' : '▼ MAIS LENTO';
    box.current.dataset.trend = delta === null ? 'none' : delta <= 0 ? 'faster' : 'slower';
  });

  return (
    <section
      ref={box}
      aria-label="Delta contra a referência"
      className="group flex min-h-0 flex-1 flex-col items-center justify-center gap-1 overflow-hidden rounded-ui border-4 border-line-strong data-[trend=faster]:border-accel data-[trend=slower]:border-brake"
    >
      {done && (
        <div role="status" className="text-lg font-bold">
          ⚑ Troço concluído
        </div>
      )}
      <div ref={value} className={`${SHORT_HERO} group-data-[trend=faster]:text-accel group-data-[trend=slower]:text-brake`} />
      <div className="flex items-baseline gap-1 text-xl font-bold group-data-[trend=faster]:text-accel group-data-[trend=slower]:text-brake">
        {late && <span className="text-warn">≈</span>}
        <div ref={word} />
      </div>
      {done && (
        <div className="text-base text-muted">
          Tempo final <b className="text-2xl text-ink">{stageTime(controller.stage.state.total ?? 0)}</b>
        </div>
      )}
    </section>
  );
}
