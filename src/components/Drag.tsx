import { Crosshair, History, Octagon, Timer, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DRAG_TARGETS } from '../analysis/drag';
import { controller, type TreePhase } from '../app/controller';
import { deleteDrag, listBrakes, listDrags, type BrakeRun, type DragRun } from '../storage/db';
import { DeleteButton } from './DeleteButton';
import { dateTime, kmh } from './format';
import { LineChart } from './LineChart';
import { Live } from './Live';
import { useVersion } from './store';
import { Button, Sheet } from './ui';

const seconds = (s: number | undefined | null) => (s === undefined || s === null ? '—' : `${s.toFixed(2)} s`);

const HINTS = {
  idle: 'Para o carro e arma a partida.',
  armed: 'Arranca no verde.',
  running: 'A cronometrar…',
  done: 'Concluído.',
};

export function Drag() {
  useVersion();
  const c = controller;
  const d = c.drag.state;
  const b = c.brake.state;
  const off = c.mode === 'off';
  const calibrated = c.engine.state.calibrated;
  const dragBusy = d.phase === 'armed' || d.phase === 'running' || (c.tree !== 'off' && c.tree !== 'red' && d.phase !== 'done');
  const brakeBusy = b.phase === 'armed' || b.phase === 'braking';
  // No simulador há um compasso de espera antes de armar, em que só há mensagem.
  const staging = c.mode === 'simulator' && d.phase === 'idle' && c.tree === 'off' && !!d.message?.startsWith('Simulador');
  const busy = dragBusy || brakeBusy || staging;
  const [runs, setRuns] = useState(false);

  const status = off ? 'Liga os sensores ou o simulador.' : (b.message ?? d.message ?? (brakeBusy ? 'Acelera acima de 100 km/h e trava a fundo.' : HINTS[d.phase]));

  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto_auto] gap-2 landscape:grid-cols-2 landscape:grid-rows-[auto_minmax(0,1fr)_auto] landscape:gap-x-4">
      <section className="flex items-center justify-center gap-4 landscape:col-start-1">
        <Tree phase={c.tree} />
        <div className="text-sm">
          <div className="text-muted">Reação</div>
          <div className="text-xl font-bold tabular-nums">{seconds(c.reaction)}</div>
        </div>
      </section>

      <section aria-label="Cronómetro" className="flex min-h-0 flex-col items-center justify-center text-center landscape:col-start-1">
        <div className="text-[15vh] font-bold leading-none tabular-nums short:text-[20vh]">
          <Live read={() => c.drag.state.elapsed.toFixed(2)} />
        </div>
        <div className="text-muted">
          s · <Live read={() => String(kmh(c.engine.state.speed))} /> km/h
        </div>
        <p role="status" className="mt-1 line-clamp-2 text-sm">
          {status}
        </p>
      </section>

      <section className="flex flex-col justify-center gap-2 landscape:col-start-2 landscape:row-span-2 landscape:row-start-1">
        <dl className="grid grid-cols-4 gap-1.5 landscape:grid-cols-2">
          {DRAG_TARGETS.map((target) => (
            <div key={target} className="rounded-lg border border-line bg-panel py-1.5 text-center">
              <dt className="text-xs text-muted">
                {/* o ≈ vai no rótulo: junto ao tempo não cabe num ecrã estreito */}
                {d.approximate && d.splits[target] !== undefined && '≈ '}0–{target}
              </dt>
              <dd className="text-lg font-bold tabular-nums landscape:text-2xl">{seconds(d.splits[target])}</dd>
            </div>
          ))}
        </dl>
        <dl className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg border border-line bg-panel px-3 py-1.5">
          <dt className="text-sm text-muted">
            {b.approximate && '≈ '}Travagem {b.fromKmh}–0
          </dt>
          <dd className="flex gap-4 whitespace-nowrap text-xl font-bold tabular-nums">
            <Live read={() => (c.brake.state.distance > 0 ? `${c.brake.state.distance.toFixed(1)} m` : '— m')} />
            <Live read={() => (c.brake.state.time > 0 ? `${c.brake.state.time.toFixed(2)} s` : '— s')} />
          </dd>
        </dl>
      </section>

      <section className="flex flex-col gap-2 landscape:col-span-2">
        {busy ? (
          <Button className="h-16 border-warn text-lg text-warn short:h-14" onClick={() => c.cancelTests()}>
            <X /> Cancelar
          </Button>
        ) : (
          <div className="grid grid-cols-[1fr_auto_auto] gap-2">
            <Button variant="primary" className="h-16 whitespace-nowrap text-base short:h-14" disabled={off} onClick={() => c.armDrag()}>
              <Timer className="shrink-0" /> {d.phase === 'done' || c.tree === 'red' ? 'Nova partida' : 'Armar partida'}
            </Button>
            <Button className="h-16 text-sm short:h-14" disabled={off} onClick={() => c.armBrake()}>
              <Octagon size={20} /> 100–0
            </Button>
            <Button className="h-16 short:h-14" aria-label="Tentativas anteriores" onClick={() => setRuns(true)}>
              <History />
            </Button>
          </div>
        )}
        {!off && !calibrated && (
          <Button onClick={() => c.calibrate()}>
            <Crosshair size={20} /> Calibrar suporte
          </Button>
        )}
        <p className="text-center text-xs text-muted">Só em circuito fechado. Tempos indicativos.</p>
      </section>

      {runs && <PastRuns onClose={() => setRuns(false)} />}
    </div>
  );
}

const AMBERS: TreePhase[] = ['amber1', 'amber2', 'amber3'];

/** Árvore de partida. A posição e o texto distinguem as luzes, não só a cor. */
function Tree({ phase }: { phase: TreePhase }) {
  const lit = AMBERS.indexOf(phase);
  const label = phase === 'red' ? 'FALSA PARTIDA' : phase === 'green' ? 'ARRANCA' : phase === 'off' ? 'PRONTO' : `${3 - lit}…`;
  const lamp = (on: boolean, color: string) => `size-8 rounded-full border-2 short:size-7 ${on ? color : 'border-line bg-panel'}`;
  return (
    <div role="status" aria-label={`Árvore de partida: ${label}`} className="flex flex-col items-center gap-1">
      <div className="flex gap-1.5">
        {AMBERS.map((a, i) => (
          <span key={a} className={lamp(phase !== 'red' && (lit >= i || phase === 'green'), 'border-warn bg-warn')} />
        ))}
        <span className={lamp(phase === 'green', 'border-ok bg-ok')} />
        <span className={lamp(phase === 'red', 'border-danger bg-danger')} />
      </div>
      <span className="text-sm font-bold tracking-widest">{label}</span>
    </div>
  );
}

function PastRuns({ onClose }: { onClose: () => void }) {
  const version = useVersion();
  const [drags, setDrags] = useState<DragRun[]>([]);
  const [brakes, setBrakes] = useState<BrakeRun[]>([]);
  const [removed, setRemoved] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);

  useEffect(() => {
    void listDrags().then(setDrags).catch(() => {});
    void listBrakes().then(setBrakes).catch(() => {});
  }, [version, removed]);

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

  return (
    <Sheet title="Tentativas anteriores" onClose={onClose}>
      <div className="flex flex-col gap-2">
        {!drags.length && !brakes.length && <p className="text-muted">Ainda não há tentativas.</p>}
        {data && data.x.length > 1 && (
          <>
            <LineChart title="Última partida (km/h)" x={data.x} series={data.speed} formatX={(s) => `${s.toFixed(1)} s`} formatY={(v) => `${v.toFixed(0)} km/h`} cursor={cursor} onCursor={setCursor} />
            <LineChart title="Aceleração (g)" x={data.x} series={data.g} formatX={(s) => `${s.toFixed(1)} s`} formatY={(v) => `${v.toFixed(2)} g`} cursor={cursor} onCursor={setCursor} symmetric />
          </>
        )}
        {drags.map((r) => (
          <div key={r.id} className="flex items-center gap-2 rounded-xl border border-line bg-panel p-3">
            <div className="flex-1 text-sm tabular-nums">
              <div className="text-muted">
                {dateTime(r.at)}
                {r.simulated && ' · simulada'}
                {r.reaction != null && ` · reação ${seconds(r.reaction)}`}
              </div>
              {DRAG_TARGETS.filter((t) => r.splits[t] !== undefined).map((t) => (
                <span key={t} className="mr-3 inline-block">
                  0–{t}: <b>{seconds(r.splits[t])}</b>
                </span>
              ))}
            </div>
            <DeleteButton onConfirm={() => void deleteDrag(r.id).then(() => setRemoved((n) => n + 1))} />
          </div>
        ))}
        {brakes.map((r) => (
          <div key={r.id} className="rounded-xl border border-line bg-panel p-3 text-sm tabular-nums">
            <div className="text-muted">
              {dateTime(r.at)}
              {r.simulated && ' · simulada'}
            </div>
            Travagem {r.fromKmh}–0: <b>{r.distance.toFixed(1)} m</b> em <b>{seconds(r.time)}</b>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
