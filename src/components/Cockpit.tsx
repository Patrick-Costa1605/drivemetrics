import { Circle, Crosshair, Radio, RotateCcw, Square } from 'lucide-react';
import { useRef } from 'react';
import { controller } from '../app/controller';
import { duration, km, kmh } from './format';
import { GForceMeter } from './GForceMeter';
import { Live, LiveBar } from './Live';
import { useFrame } from './loop';
import { useVersion } from './store';
import { Button } from './ui';

const PEAKS = [
  ['brake', 'Trav'],
  ['accel', 'Acel'],
  ['left', 'Esq'],
  ['right', 'Dir'],
] as const;

export function Cockpit() {
  useVersion();
  const c = controller;
  const s = () => c.engine.state;
  const off = c.mode === 'off';
  const recording = c.recording;

  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto_auto] gap-2 landscape:grid-cols-2 landscape:grid-rows-[minmax(0,1fr)_auto_auto] landscape:gap-x-4">
      <section aria-label="Velocidade" className="flex min-h-0 flex-col items-center justify-center text-center">
        <div className="text-[16vh] font-bold leading-[0.9] tabular-nums short:text-[26vh]">
          <Live read={() => String(kmh(s().speed))} />
        </div>
        <div className="text-sm text-muted">km/h</div>
      </section>

      <section aria-label="Forças G" className="relative min-h-0 landscape:col-start-2 landscape:row-span-3 landscape:row-start-1">
        <GForceMeter />
        <Inclination />
        <button
          type="button"
          onClick={() => c.resetPeak()}
          aria-label="Repor picos"
          className="absolute bottom-0 right-0 flex size-12 items-center justify-center rounded-full text-muted active:scale-95"
        >
          <RotateCcw size={20} />
        </button>
      </section>

      <section aria-label="Picos e alinhamento" className="flex flex-col gap-2 landscape:col-start-1">
        <dl className="grid grid-cols-4 gap-1.5">
          {PEAKS.map(([key, label]) => (
            <div key={key} className="rounded-lg border border-line bg-panel py-1 text-center">
              <dt className="text-xs text-muted">Pico {label}</dt>
              <dd className="text-lg font-bold tabular-nums">
                <Live read={() => c.peak[key].toFixed(2)} />
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className="shrink-0">Alinhamento</span>
          <LiveBar label="Confiança no alinhamento da frente" read={() => s().alignment} />
          <span className="w-10 shrink-0 text-right font-bold tabular-nums text-ink">
            <Live read={() => `${Math.round(s().alignment * 100)}%`} />
          </span>
        </div>
      </section>

      <section className="flex flex-col gap-1 landscape:col-start-1">
        <p className="h-5 text-center text-sm tabular-nums text-danger">
          {recording && (
            <Live
              read={() => {
                const session = c.recorder.session;
                return session ? `● A gravar · ${duration(Date.now() - session.startedAt)} · ${km(session.stats.distance)}` : '';
              }}
            />
          )}
        </p>
        {off ? (
          <Button variant="primary" className="h-16 text-lg short:h-14" onClick={() => void c.connectDevice()}>
            <Radio /> Ligar sensores
          </Button>
        ) : (
          <div className="grid grid-cols-[auto_1fr] gap-3">
            <Button className="text-sm" onClick={() => c.calibrate()}>
              <Crosshair size={20} /> Calibrar
            </Button>
            <Button
              variant={recording ? 'stop' : 'danger'}
              className="h-16 text-lg short:h-14"
              onClick={() => void (recording ? c.stopRecording() : c.startRecording())}
            >
              {recording ? <Square fill="currentColor" size={20} /> : <Circle fill="currentColor" size={20} />}
              {recording ? 'Parar' : 'Iniciar gravação'}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

/** Horizonte artificial: a linha roda com o rolamento e desloca-se com o declive. */
function Inclination() {
  const line = useRef<SVGLineElement>(null);
  const last = useRef('');
  useFrame(() => {
    const { pitch, roll } = controller.engine.state;
    const offset = Math.max(-16, Math.min(16, pitch * 1.5));
    const transform = `rotate(${(-roll).toFixed(1)}) translate(0 ${offset.toFixed(1)})`;
    if (transform !== last.current) line.current?.setAttribute('transform', (last.current = transform));
  });
  return (
    <div className="pointer-events-none absolute bottom-0 left-0 flex items-end gap-1 text-[11px] leading-tight tabular-nums text-muted">
      <svg viewBox="-24 -24 48 48" className="size-11" aria-hidden>
        <circle r="23" fill="none" className="stroke-line" />
        <line ref={line} x1="-18" x2="18" y1="0" y2="0" className="stroke-accent" strokeWidth="3" strokeLinecap="round" />
        <path d="M-8 0h5l3 4 3-4h5" fill="none" className="stroke-ink" strokeWidth="1.5" />
      </svg>
      <div>
        <Live read={() => `Decl ${Math.round(controller.engine.state.pitch) || 0}°`} className="block" />
        <Live read={() => `Rol ${Math.round(controller.engine.state.roll) || 0}°`} className="block" />
      </div>
    </div>
  );
}
