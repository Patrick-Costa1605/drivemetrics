import { Check, TriangleAlert } from 'lucide-react';
import { controller } from '../../app/controller';
import { percent } from '../format';
import { Live, LiveBar } from '../Live';

/** Passa sozinho com o fix seguinte (device.ts): não merece tapar o medidor. */
export const TRANSIENT_GPS_ERROR = 'Sem sinal de GPS.';

/** Uma linha de altura fixa: o que falta para as medições serem de fiar. */
export function StatusStrip() {
  const s = controller.engine.state;
  const alignment = () => controller.engine.state.alignment;

  let content;
  if (s.error === TRANSIENT_GPS_ERROR) {
    content = (
      <p role="alert" className="flex items-center gap-2 text-sm font-bold text-warn">
        <TriangleAlert aria-hidden size={18} /> {s.error}
      </p>
    );
  } else if (!s.calibrated) {
    content = <p className="text-center text-sm font-bold">Com o carro parado, toca em Calibrar.</p>;
  } else if (s.headingAligned) {
    content = (
      <p className="flex animate-rise items-center gap-1.5 rounded-ui border border-line-strong px-3 py-1 text-sm font-bold text-ok">
        <Check aria-hidden size={18} strokeWidth={3} /> Frente alinhada
      </p>
    );
  } else {
    content = (
      <div className="flex w-full items-center gap-2 text-sm">
        <span className="shrink-0 text-muted">A alinhar a frente</span>
        <LiveBar label="Confiança no alinhamento da frente" read={alignment} segments={16} className="h-3" />
        <span className="w-10 shrink-0 text-right font-bold">
          <Live read={() => percent(alignment())} />
        </span>
      </div>
    );
  }
  return <div className="flex h-8 items-center justify-center landscape:col-start-1 desk:col-span-2 desk:w-full desk:max-w-md desk:justify-self-center">{content}</div>;
}
