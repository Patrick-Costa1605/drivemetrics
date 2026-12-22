import { RotateCcw } from 'lucide-react';
import { controller } from '../../app/controller';
import { num } from '../format';
import { GForceMeter } from '../GForceMeter';
import { Live } from '../Live';
import { IconButton } from '../ui';
import { Inclination } from './Inclination';

/** Medidor G com os quatro picos nas pontas dos eixos. */
export function GPanel() {
  return (
    <section aria-label="Forças G" className="relative h-full min-h-0 [container-type:size]">
      {/* o diâmetro segue o espaço livre, para os picos ficarem junto aos eixos */}
      <div className="grid h-full grid-cols-[3rem_min(100cqw-6rem,100cqh-3.5rem)_3rem] grid-rows-[1.75rem_min(100cqw-6rem,100cqh-3.5rem)_1.75rem] place-content-center desk:grid-cols-[5rem_min(100cqw-10rem,100cqh-5rem)_5rem] desk:grid-rows-[2.5rem_min(100cqw-10rem,100cqh-5rem)_2.5rem]">
        <Peak side="accel" label="Acel" className="col-start-2 row-start-1 flex-row items-baseline gap-1.5" />
        <Peak side="left" label="Esq" className="col-start-1 row-start-2 flex-col" />
        <div className="relative col-start-2 row-start-2">
          <GForceMeter />
        </div>
        <Peak side="right" label="Dir" className="col-start-3 row-start-2 flex-col" />
        <Peak side="brake" label="Trav" className="col-start-2 row-start-3 flex-row items-baseline gap-1.5" />
      </div>
      <Inclination />
      <IconButton label="Repor picos" variant="secondary" onClick={() => controller.resetPeak()} className="absolute bottom-0 right-0">
        <RotateCcw size={22} />
      </IconButton>
    </section>
  );
}

function Peak({ side, label, className }: { side: 'accel' | 'brake' | 'left' | 'right'; label: string; className: string }) {
  return (
    <p className={`flex items-center justify-center leading-none ${className}`}>
      <span className="text-sm text-muted desk:text-lg">
        <span className="sr-only">Pico </span>
        {label}
      </span>
      <span className="text-xl font-bold desk:text-3xl">
        {/* sem calibração o zero não é uma medição */}
        <Live read={() => (controller.engine.state.calibrated ? num(controller.peak[side], 2) : '—')} />
      </span>
    </p>
  );
}
