import { useRef } from 'react';
import { useFrame } from './loop';
import { segmentMask } from './ui';

/** Texto de alta frequência: escreve no DOM sem passar pelo React, e só quando muda. */
export function Live({ read, className }: { read: () => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef<string | null>(null);
  useFrame(() => {
    const text = read();
    if (text !== last.current && ref.current) ref.current.textContent = last.current = text;
  });
  return <span ref={ref} className={className} />;
}

/** Barra de 0 a 1 animada por transform, sem re-render nem reflow. */
export function LiveBar({
  read,
  label,
  segments = 20,
  className = 'h-2',
}: {
  read: () => number;
  label: string;
  segments?: number;
  /** altura */
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(-1);
  useFrame(() => {
    const value = Math.round(Math.max(0, Math.min(1, read())) * 200) / 200;
    const el = ref.current;
    if (!el || value === last.current) return;
    last.current = value;
    el.style.transform = `scaleX(${value})`;
    el.parentElement!.setAttribute('aria-valuenow', String(Math.round(value * 100)));
  });
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} className={`w-full overflow-hidden bg-line ${className}`} style={segmentMask(segments)}>
      <div ref={ref} className="h-full origin-left bg-accent" />
    </div>
  );
}
