import { controller } from '../../app/controller';
import { kmh } from '../format';
import { Live } from '../Live';
import { useSettings } from '../store';

export function Speed() {
  const c = controller;
  const settings = useSettings();
  return (
    <section aria-label="Velocidade" className="flex min-h-0 items-center justify-center gap-3 portrait:py-1 [@media(min-height:700px)_and_(orientation:portrait)]:flex-col [@media(min-height:700px)_and_(orientation:portrait)]:gap-1 desk:gap-5">
      <div className="text-hero">
        {/* sem GPS não se inventa um zero; travessões à escala do herói pareciam uma tarja */}
        {c.engine.state.gpsFresh ? (
          <Live key="speed" read={() => String(kmh(c.engine.state.speed))} />
        ) : (
          <span className="inline-flex h-[0.85em] items-center text-muted">
            <span aria-hidden className="text-[0.4em] tracking-normal">
              – –
            </span>
            <span className="sr-only">Sem GPS</span>
          </span>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-center gap-2 [@media(min-height:700px)_and_(orientation:portrait)]:flex-row [@media(min-height:700px)_and_(orientation:portrait)]:gap-4">
        {c.simulator && (
          <div className="flex min-w-12 flex-col items-center rounded-ui border border-line-strong px-2 py-0.5">
            <span className="text-sm text-muted desk:text-base">Mud.</span>
            <span className="text-3xl font-bold leading-none desk:text-5xl">
              <Live read={() => String(c.simulator?.gear || (settings.simProfile === 'ev' ? 'D' : 'N'))} />
            </span>
          </div>
        )}
        <span className="text-lg font-bold text-muted desk:text-2xl">km/h</span>
      </div>
    </section>
  );
}
