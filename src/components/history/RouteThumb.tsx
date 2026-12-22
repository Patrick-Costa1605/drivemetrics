import { useEffect, useRef, useState } from 'react';
import { routePath } from '../../analysis/thumbnail';
import { getSamples } from '../../storage/db';

const W = 64;
const H = 48;
/** Em memória, por viagem: as amostras só são lidas uma vez. */
const cache = new Map<string, string>();

/** Desenho do traçado, calculado quando a linha fica à vista. */
export function RouteThumb({ id }: { id: string | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [path, setPath] = useState(() => (id ? cache.get(id) : undefined));

  useEffect(() => {
    if (!id || cache.has(id)) return;
    let alive = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void getSamples(id)
        .then((samples) => {
          const d = routePath(samples, W, H);
          cache.set(id, d);
          if (alive) setPath(d);
        })
        .catch(() => {});
    });
    observer.observe(ref.current!);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [id]);

  return (
    <span ref={ref} aria-hidden className="flex h-14 w-18 shrink-0 items-center justify-center rounded-ui bg-panel text-accent">
      <svg viewBox={`-3 -3 ${W + 6} ${H + 6}`} width={W} height={H} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
        {path && <path d={path} />}
      </svg>
    </span>
  );
}
