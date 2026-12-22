import { Crosshair, FlaskConical, History, Radio, Timer, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DRAG_TARGETS, type DragPoint, type DragState } from '../analysis/drag';
import type { BrakeState } from '../analysis/braking';
import { bestBrake, bestSplits } from '../analysis/records';
import { controller, type TreePhase } from '../app/controller';
import { deleteDrag, listBrakes, listDrags, type BrakeRun, type DragRun } from '../storage/db';
import { retrySensors, toggleSimulator } from './actions';
import { DeleteButton } from './DeleteButton';
import { dateTime, kmh, metres, num, seconds, signed } from './format';
import { LineChart } from './LineChart';
import { Live } from './Live';
import { useVersion } from './store';
import { Button, IconButton, Sheet, Stat, StatGrid } from './ui';

type Best = Record<number, number>;

/** Um ecrã, uma fase: o que se mostra decide-se aqui. */
type View = 'off' | 'ready' | 'countdown' | 'running' | 'result' | 'false' | 'brake';

export function Drag() {
  const version = useVersion();
  const c = controller;
  const d = c.drag.state;
  const b = c.brake.state;
  const [sheet, setSheet] = useState(false);
  const [removed, setRemoved] = useState(0);
  const [drags, setDrags] = useState<DragRun[]>([]);
  const [brakes, setBrakes] = useState<BrakeRun[]>([]);

  useEffect(() => {
    void c.ready.then(listDrags).then(setDrags).catch(() => {});
    void c.ready.then(listBrakes).then(setBrakes).catch(() => {});
  }, [c, version, removed]);

  // No simulador há um compasso de espera antes de armar, em que só há mensagem.
  const staging = c.mode === 'simulator' && d.phase === 'idle' && c.tree === 'off' && !!d.message?.startsWith('Simulador');
  const view: View =
    c.mode === 'off'
      ? 'off'
      : c.tree === 'red'
        ? 'false'
        : b.phase !== 'idle' || b.message
          ? 'brake'
          : d.phase === 'done'
            ? 'result'
            : d.phase === 'running'
              ? 'running'
              : d.phase === 'armed' || staging || c.tree !== 'off'
                ? 'countdown'
                : 'ready';

  // a tentativa que está no ecrã não conta para a "melhor marca" com que se compara
  const simulated = c.mode === 'simulator';
  const best = bestSplits(drags, { simulated, excludeId: d.phase === 'done' ? d.t0.toString(36) : undefined });
  const brakeBest = bestBrake(
    brakes.filter((r) => !(b.phase === 'done' && r.distance === b.distance && r.time === b.time)),
    { simulated },
  );

  const left = (
    <>
      <Header view={view} />
      {view === 'brake' ? <BrakeHero state={b} best={brakeBest} /> : <Hero view={view} state={d} best={best} />}
    </>
  );

  const detail =
    view === 'brake' ? (
      <BrakeDetail state={b} best={brakeBest} />
    ) : view === 'countdown' || view === 'false' ? (
      <Tree phase={c.tree} />
    ) : (
      <>
        <Splits view={view} state={d} best={best} />
        {view === 'result' && !d.approximate && <Trace curve={d.curve} />}
        <dl className="flex shrink-0 items-baseline justify-between gap-2 border-y border-line py-1.5">
          <dt className="text-sm text-muted">Melhor 100–0</dt>
          <dd className="text-lg font-bold">{brakeBest ? `${metres(brakeBest.distance)} · ${seconds(brakeBest.time)}` : '—'}</dd>
        </dl>
      </>
    );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 short:grid short:grid-cols-2 short:grid-rows-[minmax(0,1fr)_auto] short:gap-x-4 desk:grid desk:grid-cols-2 desk:grid-rows-[minmax(0,1fr)_auto] desk:gap-x-8">
      <section aria-label="Cronómetro" className="flex shrink-0 flex-col short:col-start-1 short:row-start-1 short:min-h-0 desk:col-start-1 desk:row-start-1 desk:justify-center">
        {left}
      </section>
      <section className="flex min-h-0 flex-1 flex-col justify-center gap-2 short:col-start-2 short:row-span-2 short:row-start-1 desk:col-start-2 desk:row-start-1">
        {detail}
      </section>
      <section
        data-actions
        className="flex shrink-0 flex-col gap-1.5 short:col-start-1 short:row-start-2 desk:col-span-2 desk:row-start-2 desk:w-full desk:max-w-md desk:justify-self-center"
      >
        <Actions view={view} onHistory={() => setSheet(true)} />
      </section>

      {sheet && <PastRuns drags={drags} brakes={brakes} onRemoved={() => setRemoved((n) => n + 1)} onClose={() => setSheet(false)} />}
    </div>
  );
}

const TITLES: Record<View, string> = {
  off: 'Arranque',
  ready: 'Pronto a armar',
  countdown: 'Armado',
  running: 'Em curso',
  result: 'Resultado',
  false: 'Falsa partida',
  brake: 'Travagem 100–0',
};

function Header({ view }: { view: View }) {
  const c = controller;
  return (
    <div className="flex min-h-6 items-baseline justify-between gap-2">
      <h2 className="text-lg font-bold">{TITLES[view]}</h2>
      {c.reaction !== null && view !== 'brake' && (
        <span className="text-sm text-muted">
          Reação <b className="text-lg text-ink">{seconds(c.reaction)}</b>
        </span>
      )}
    </div>
  );
}

function Status({ children, tone = 'text-ink' }: { children: ReactNode; tone?: string }) {
  return (
    <p role="status" className={`line-clamp-2 min-h-5 text-center text-sm font-bold ${tone}`}>
      {children}
    </p>
  );
}

/** O número grande é o único herói do ecrã. */
function HeroNumber({ children, unit, label, idle }: { children: ReactNode; unit: string; label: ReactNode; idle?: boolean }) {
  return (
    <div className="flex flex-col items-center">
      {/* parado não há número para mostrar: não ocupa a altura de um */}
      <div className={`whitespace-nowrap ${idle ? 'text-6xl font-bold' : 'text-hero-time portrait:text-[min(16vh,29vw)]'}`}>
        {children}
        <span className="ml-1 text-[.3em] tracking-normal text-muted">{unit}</span>
      </div>
      <div className="mt-1 text-sm text-muted">{label}</div>
    </div>
  );
}

function Hero({ view, state: d, best }: { view: View; state: DragState; best: Best }) {
  const c = controller;
  const reached = DRAG_TARGETS.filter((t) => d.splits[t] !== undefined).at(-1);

  if (view === 'false')
    return (
      <div role="alert" className="flex flex-col items-center gap-1 py-2 text-center">
        <div className="text-[min(9vh,12vw)] font-bold leading-none text-danger short:text-[13vh]">✕ FALSA</div>
        <div className="text-[min(9vh,12vw)] font-bold leading-none text-danger short:text-[13vh]">PARTIDA</div>
        <Status>{d.message ?? 'O carro mexeu antes do verde.'}</Status>
      </div>
    );

  if (view === 'result') {
    const diff = reached !== undefined && best[reached] !== undefined ? d.splits[reached]! - best[reached] : null;
    return (
      <>
        <HeroNumber unit="s" label={`0–${reached} km/h`}>
          {d.approximate && <span className="text-[.45em] text-warn">≈</span>}
          {num(reached !== undefined ? d.splits[reached]! : d.elapsed, 2)}
        </HeroNumber>
        {d.approximate ? (
          <Status tone="text-warn">{d.message}</Status>
        ) : (
          <Status tone={diff === null ? 'text-muted' : diff <= 0 ? 'text-accel' : 'text-brake'}>
            {diff === null
              ? '★ Primeira marca guardada'
              : diff <= 0
                ? `▲ Melhor marca · ${signed(diff)} s`
                : `▼ ${signed(diff)} s da melhor marca`}
          </Status>
        )}
      </>
    );
  }

  return (
    <>
      <HeroNumber
        idle={view === 'off'}
        unit="s"
        label={
          view === 'off' ? (
            'cronómetro de 0–100 km/h'
          ) : (
            <b className="text-xl text-ink">
              <Live read={() => String(kmh(c.engine.state.speed))} /> km/h
            </b>
          )
        }
      >
        {view === 'off' ? (
          // um travessão à escala do herói parece uma tarja
          <span className="text-muted">– –</span>
        ) : (
          <Live read={() => num(c.drag.state.elapsed, 2)} />
        )}
      </HeroNumber>
      <Status>
        {view === 'off'
          ? 'Liga os sensores para cronometrar.'
          : (d.message ??
            (view === 'running'
              ? c.tree === 'green'
                ? '▲ ARRANCA'
                : 'A cronometrar…'
              : view === 'countdown'
                ? 'Arranca no verde.'
                : c.engine.state.calibrated
                  ? 'Para o carro e arma a partida.'
                  : 'Calibra o suporte, parado, antes de armar.'))}
      </Status>
    </>
  );
}

/** Parciais com barra proporcional ao tempo e diferença para a melhor marca. */
function Splits({ view, state: d, best }: { view: View; state: DragState; best: Best }) {
  const live = view === 'running' || view === 'result';
  const longest = Math.max(1, ...DRAG_TARGETS.map((t) => (live ? d.splits[t] : best[t]) ?? 0));
  return (
    <table className="w-full shrink-0 border-collapse">
      <thead>
        <tr className="border-b border-line-strong text-sm text-muted">
          <th scope="col" className="py-0.5 text-left font-normal">
            km/h
          </th>
          <th aria-hidden className="w-full" />
          <th scope="col" className="whitespace-nowrap text-right font-normal">
            {live ? 'Tempo' : 'Melhor marca'}
          </th>
          {live && (
            <th scope="col" className="whitespace-nowrap pl-3 text-right font-normal">
              vs. melhor
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {DRAG_TARGETS.map((target) => {
          const value = live ? d.splits[target] : best[target];
          const diff = live && !d.approximate && value !== undefined && best[target] !== undefined ? value - best[target] : null;
          return (
            <tr key={target} className="h-9 border-b border-line desk:h-14 [@media(max-height:700px)]:h-8">
              <th scope="row" className="whitespace-nowrap pr-3 text-left text-base font-bold">
                0–{target}
              </th>
              <td aria-hidden>
                <div
                  className={`h-1.5 origin-left ${live ? 'bg-accent' : 'bg-line-strong'}`}
                  style={{ transform: `scaleX(${(value ?? 0) / longest})` }}
                />
              </td>
              <td className={`whitespace-nowrap pl-3 text-right text-2xl font-bold desk:text-3xl ${live ? '' : 'text-muted'}`}>
                {value === undefined ? '—' : `${d.approximate && live ? '≈' : ''}${num(value, 2)}`}
              </td>
              {live && (
                <td className={`whitespace-nowrap pl-3 text-right text-sm font-bold ${diff === null ? 'text-muted' : diff <= 0 ? 'text-accel' : 'text-brake'}`}>
                  {diff === null ? '—' : `${diff <= 0 ? '▲' : '▼'} ${signed(diff)}`}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Velocidade ao longo da partida; só aparece quando sobra altura. */
function Trace({ curve }: { curve: DragPoint[] }) {
  if (curve.length < 2) return null;
  const end = curve[curve.length - 1].t || 1;
  const top = Math.max(100, ...curve.map((p) => p.kmh));
  const points = curve.map((p) => `${((p.t / end) * 100).toFixed(2)},${(40 - (p.kmh / top) * 40).toFixed(2)}`).join(' ');
  return (
    <figure className="flex max-h-48 min-h-0 flex-1 flex-col short:hidden [@media(max-height:700px)]:hidden">
      <figcaption className="flex justify-between text-xs text-muted">
        <span>{num(top)} km/h</span>
        <span>velocidade · {num(end, 1)} s</span>
      </figcaption>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden className="min-h-0 w-full flex-1 border-b border-line-strong">
        <line x1="0" x2="100" y1="20" y2="20" className="stroke-line" vectorEffect="non-scaling-stroke" />
        <polyline points={points} fill="none" className="stroke-accent" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}

const LAMPS = ['amber1', 'amber2', 'amber3', 'green'] as const;

/** Árvore de partida. A posição, o número e o texto distinguem as luzes, não só a cor. */
function Tree({ phase }: { phase: TreePhase }) {
  const lit = LAMPS.indexOf(phase as (typeof LAMPS)[number]);
  const label = phase === 'red' ? 'PARA' : phase === 'green' ? 'ARRANCA' : phase === 'off' ? 'AGUARDA' : `${3 - lit}…`;
  const lamp =
    'flex size-[min(5rem,11vh)] items-center justify-center rounded-full border-4 text-2xl font-bold short:size-16 short:max-w-full desk:size-20 desk:text-3xl';
  const off = 'border-line-strong bg-panel text-muted';
  // em retrato são duas filas (3 âmbar; VAI e FALSA), deitado e no desktop uma só
  const wide = 'col-span-3 short:col-span-1 desk:col-span-1';
  const narrow = 'col-span-2 short:col-span-1 desk:col-span-1';
  const slot = 'flex min-w-0 flex-col items-center gap-0.5';
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-3 short:gap-1">
      <span className="sr-only">Árvore de partida: {label}</span>
      <div aria-hidden className="grid w-full max-w-sm grid-cols-6 gap-x-2 gap-y-1 short:grid-cols-5 desk:max-w-xl desk:grid-cols-5">
        {LAMPS.map((name, i) => {
          const on = phase !== 'red' && lit >= i;
          const color = name === 'green' ? 'border-ok bg-ok text-bg' : 'border-warn bg-warn text-bg';
          return (
            <span key={name} className={`${slot} ${name === 'green' ? wide : narrow}`}>
              <span className={`${lamp} ${on ? color : off}`}>{name === 'green' ? '▲' : 3 - i}</span>
              {name === 'green' && <b className={`text-base ${on ? 'text-ok' : 'text-muted'}`}>VAI</b>}
            </span>
          );
        })}
        <span className={`${slot} ${wide}`}>
          <span className={`${lamp} ${phase === 'red' ? 'border-danger bg-danger text-bg' : off}`}>✕</span>
          <b className={`text-base ${phase === 'red' ? 'text-danger' : 'text-muted'}`}>FALSA</b>
        </span>
      </div>
      <span
        aria-hidden
        className={`text-[min(8vh,13vw)] font-bold leading-none short:text-[14vh] ${phase === 'green' ? 'text-ok' : phase === 'red' ? 'text-danger' : ''}`}
      >
        {label}
      </span>
    </div>
  );
}

function BrakeHero({ state: b, best }: { state: BrakeState; best: BrakeRun | null }) {
  const c = controller;
  if (b.phase === 'done') {
    const diff = best ? b.distance - best.distance : null;
    return (
      <>
        <HeroNumber unit="m" label={`${b.fromKmh}–0 km/h`}>
          {b.approximate && <span className="text-[.45em] text-warn">≈</span>}
          {num(b.distance, 1)}
        </HeroNumber>
        {b.approximate ? (
          <Status tone="text-warn">{b.message}</Status>
        ) : (
          <Status tone={diff === null ? 'text-muted' : diff <= 0 ? 'text-accel' : 'text-brake'}>
            {diff === null ? '★ Primeira marca guardada' : diff <= 0 ? `▲ Melhor marca · ${signed(diff, 1)} m` : `▼ ${signed(diff, 1)} m da melhor marca`}
          </Status>
        )}
      </>
    );
  }
  return (
    <>
      <HeroNumber unit="km/h" label={b.phase === 'braking' ? <b className="text-xl text-brake">■ A travar</b> : 'velocidade'}>
        <Live read={() => String(kmh(c.engine.state.speed))} />
      </HeroNumber>
      <Status>{b.message ?? (b.phase === 'braking' ? 'Trava a fundo até parar.' : 'Acelera acima de 100 km/h e trava a fundo.')}</Status>
    </>
  );
}

function BrakeDetail({ state: b, best }: { state: BrakeState; best: BrakeRun | null }) {
  const c = controller;
  return (
    <StatGrid columns={2}>
      <Stat
        size="lg"
        label={b.approximate ? '≈ Tempo' : 'Tempo'}
        value={<Live read={() => (c.brake.state.time > 0 ? num(c.brake.state.time, 2) : '—')} />}
        unit="s"
      />
      <Stat
        size="lg"
        label={b.approximate ? '≈ Distância' : 'Distância'}
        value={<Live read={() => (c.brake.state.distance > 0 ? num(c.brake.state.distance, 1) : '—')} />}
        unit="m"
      />
      <Stat label="Melhor distância" value={best ? num(best.distance, 1) : '—'} unit="m" tone="muted" />
      <Stat label="Tempo dessa marca" value={best ? num(best.time, 2) : '—'} unit="s" tone="muted" />
    </StatGrid>
  );
}

function Actions({ view, onHistory }: { view: View; onHistory: () => void }) {
  const c = controller;
  const d = c.drag.state;
  const b = c.brake.state;
  const busy = view === 'countdown' || view === 'running' || (view === 'brake' && (b.phase === 'armed' || b.phase === 'braking'));
  const calibrated = c.engine.state.calibrated;
  const again = d.phase === 'done' || b.phase === 'done' || view === 'false';
  const history = (
    <IconButton variant="secondary" className="!size-14" label="Tentativas anteriores" onClick={onHistory}>
      <History />
    </IconButton>
  );

  return (
    <>
      {busy ? (
        <Button variant="warn" size="lg" onClick={() => c.cancelTests()}>
          <X /> Cancelar
        </Button>
      ) : view === 'off' ? (
        <>
          <Button variant="primary" size="lg" onClick={retrySensors}>
            <Radio className="shrink-0" /> {c.notice ? 'Tentar de novo' : 'Ligar sensores'}
          </Button>
          <div className="flex gap-2">
            <Button className="min-h-14 min-w-0 flex-1 whitespace-nowrap !px-2" onClick={() => void toggleSimulator()}>
              <FlaskConical size={20} className="shrink-0" /> Experimentar sem carro
            </Button>
            {history}
          </div>
        </>
      ) : (
        <div className="flex gap-2">
          {calibrated ? (
            <Button variant="primary" size="lg" className="min-w-0 flex-1 whitespace-nowrap !px-2" onClick={() => c.armDrag()}>
              <Timer className="shrink-0" /> {again ? 'Nova partida' : 'Armar partida'}
            </Button>
          ) : (
            <Button variant="primary" size="lg" className="min-w-0 flex-1 whitespace-nowrap !px-2" onClick={() => c.calibrate()}>
              <Crosshair className="shrink-0" /> Calibrar
            </Button>
          )}
          <Button size="lg" className="whitespace-nowrap" disabled={!calibrated} onClick={() => c.armBrake()}>
            100–0
          </Button>
          {history}
        </div>
      )}
      <p className="text-center text-xs text-muted">Só em circuito fechado. Tempos indicativos.</p>
    </>
  );
}

/** Tempos primeiro, gráficos depois. */
function PastRuns({ drags, brakes, onRemoved, onClose }: { drags: DragRun[]; brakes: BrakeRun[]; onRemoved: () => void; onClose: () => void }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const latest = drags[0];
  const data = useMemo(
    () =>
      latest && {
        x: latest.curve.map((p) => p.t),
        speed: [{ name: 'Velocidade', color: 'accent' as const, values: latest.curve.map((p) => p.kmh) }],
        g: [{ name: 'Aceleração', color: 'accent' as const, values: latest.curve.map((p) => p.g) }],
      },
    [latest],
  );
  const byDate = <T extends { at: number }>(runs: T[]) => [...runs].sort((a, b) => b.at - a.at);

  return (
    <Sheet title="Tentativas anteriores" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {!drags.length && !brakes.length && <p className="text-muted">Ainda não há tentativas.</p>}
        <ul>
          {byDate(drags).map((r) => (
            <li key={r.id} className="flex items-center gap-2 border-b border-line py-2">
              <div className="min-w-0 flex-1">
                <div className="text-sm text-muted">
                  {dateTime(r.at)}
                  {r.simulated && ' · simulada'}
                  {r.reaction != null && ` · reação ${seconds(r.reaction)}`}
                </div>
                <div className="flex flex-wrap gap-x-4">
                  {DRAG_TARGETS.filter((t) => r.splits[t] !== undefined).map((t) => (
                    <span key={t} className="whitespace-nowrap text-sm text-muted">
                      0–{t} <b className="text-lg text-ink">{seconds(r.splits[t])}</b>
                    </span>
                  ))}
                </div>
              </div>
              <DeleteButton onConfirm={() => void deleteDrag(r.id).then(onRemoved)} />
            </li>
          ))}
          {byDate(brakes).map((r) => (
            <li key={r.id} className="border-b border-line py-2">
              <div className="text-sm text-muted">
                {dateTime(r.at)}
                {r.simulated && ' · simulada'}
              </div>
              <span className="text-sm text-muted">Travagem {r.fromKmh}–0 </span>
              <b className="text-lg">
                {metres(r.distance)} · {seconds(r.time)}
              </b>
            </li>
          ))}
        </ul>
        {data && data.x.length > 1 && (
          <>
            <LineChart title="Última partida (km/h)" x={data.x} series={data.speed} formatX={(s) => `${num(s, 1)} s`} formatY={(v) => `${num(v)} km/h`} cursor={cursor} onCursor={setCursor} />
            <LineChart title="Aceleração (g)" x={data.x} series={data.g} formatX={(s) => `${num(s, 1)} s`} formatY={(v) => `${num(v, 2)} g`} cursor={cursor} onCursor={setCursor} symmetric />
          </>
        )}
      </div>
    </Sheet>
  );
}
