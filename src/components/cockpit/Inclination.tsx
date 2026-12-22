import { useRef } from 'react';
import { controller } from '../../app/controller';
import { signed } from '../format';
import { Live } from '../Live';
import { useFrame } from '../loop';

const angle = (key: 'pitch' | 'roll') => {
  const s = controller.engine.state;
  if (!s.calibrated) return '—';
  const deg = Math.round(s[key]);
  return deg ? `${signed(deg, 0)}°` : '0°';
};

/** Horizonte artificial: a linha roda com o rolamento e desloca-se com o declive. */
export function Inclination() {
  const horizon = useRef<SVGLineElement>(null);
  const last = useRef('');
  useFrame(() => {
    const { pitch, roll } = controller.engine.state;
    const offset = Math.max(-16, Math.min(16, pitch * 1.5));
    const transform = `rotate(${(-roll).toFixed(1)}) translate(0 ${offset.toFixed(1)})`;
    if (transform !== last.current) horizon.current?.setAttribute('transform', (last.current = transform));
  });
  return (
    <div className="pointer-events-none absolute bottom-0 left-0 flex items-center gap-1.5 text-sm leading-tight">
      <svg viewBox="-24 -24 48 48" className="size-11 shrink-0 [@container(max-width:22rem)]:hidden" aria-hidden>
        <circle r="23" fill="none" className="stroke-line-strong" />
        <line ref={horizon} x1="-18" x2="18" y1="0" y2="0" className="stroke-accent" strokeWidth="3" strokeLinecap="round" />
        <path d="M-8 0h5l3 4 3-4h5" fill="none" className="stroke-ink" strokeWidth="1.5" />
      </svg>
      <dl>
        {(['pitch', 'roll'] as const).map((key) => (
          <div key={key} className="flex gap-1">
            <dt className="text-muted">{key === 'pitch' ? 'Decl' : 'Rol'}</dt>
            <dd className="font-bold">
              <Live read={() => angle(key)} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
