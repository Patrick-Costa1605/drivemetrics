import { useEffect, useRef, useState } from 'react';
import { fitCanvas } from './canvas';
import { useSettings } from './store';
import { palette, type ColorToken } from './theme';

export interface Series {
  name: string;
  color: ColorToken;
  values: number[];
}

interface Props {
  title: string;
  /** valores do eixo X, crescentes */
  x: number[];
  series: Series[];
  formatX: (x: number) => string;
  formatY: (y: number) => string;
  /** eixo Y simétrico em torno de zero */
  symmetric?: boolean;
  /** índice inspecionado, partilhado entre gráficos e mapa */
  cursor: number | null;
  onCursor: (index: number) => void;
}

const PAD = { left: 38, right: 8, top: 8, bottom: 18 };
const MAX_POINTS = 600;

/** Reduz pontos conservando os picos: de cada bloco fica o de maior magnitude. */
function peaks(values: number[], step: number) {
  if (step <= 1) return values.map((_, i) => i);
  const out: number[] = [];
  for (let i = 0; i < values.length; i += step) {
    let best = i;
    for (let j = i + 1; j < Math.min(i + step, values.length); j++) {
      if (Math.abs(values[j]) > Math.abs(values[best])) best = j;
    }
    out.push(best);
  }
  return out;
}

function niceStep(range: number) {
  const raw = range / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return mag * ([1, 2, 5, 10].find((m) => m * mag >= raw) ?? 10);
}

/** Primeiro índice mais próximo de um valor num vetor crescente. */
function nearest(x: number[], target: number) {
  let lo = 0;
  let hi = x.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x[mid] < target) lo = mid;
    else hi = mid;
  }
  return target - x[lo] < x[hi] - target ? lo : hi;
}

/** Tocar, arrastar ou usar as setas inspeciona o instante. */
export function LineChart({ title, x, series, formatX, formatY, symmetric, cursor, onCursor }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const { theme } = useSettings();
  const at = cursor !== null && cursor < x.length ? cursor : null;

  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const { ctx, width, height } = fitCanvas(ref.current!);
    if (x.length < 2) return;
    const c = palette();
    let hi = series.reduce((m, s) => s.values.reduce((n, v) => Math.max(n, symmetric ? Math.abs(v) : v), m), symmetric ? 0.2 : 1);
    const step = niceStep(symmetric ? hi * 2 : hi);
    hi = Math.ceil(hi / step) * step;
    const lo = symmetric ? -hi : 0;
    const plotW = width - PAD.left - PAD.right;
    const plotH = height - PAD.top - PAD.bottom;
    const x0 = x[0];
    const span = x[x.length - 1] - x0 || 1;
    const px = (v: number) => PAD.left + ((v - x0) / span) * plotW;
    const py = (v: number) => PAD.top + ((hi - v) / (hi - lo)) * plotH;

    ctx.font = '11px system-ui';
    ctx.fillStyle = c.muted;
    ctx.strokeStyle = c.line;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = lo; v <= hi + step / 2; v += step) {
      ctx.fillText(String(Number(v.toFixed(2))), PAD.left - 6, py(v));
      ctx.beginPath();
      ctx.moveTo(PAD.left, py(v));
      ctx.lineTo(width - PAD.right, py(v));
      ctx.stroke();
    }
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText(formatX(x0), PAD.left, height);
    ctx.textAlign = 'right';
    ctx.fillText(formatX(x[x.length - 1]), width - PAD.right, height);

    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    series.forEach((s, index) => {
      ctx.strokeStyle = c[s.color];
      // A segunda série é tracejada: a cor não é o único canal.
      ctx.setLineDash(index ? [5, 3] : []);
      ctx.beginPath();
      peaks(s.values, Math.ceil(s.values.length / MAX_POINTS)).forEach((i, n) => {
        if (n === 0) ctx.moveTo(px(x[i]), py(s.values[i]));
        else ctx.lineTo(px(x[i]), py(s.values[i]));
      });
      ctx.stroke();
    });
    ctx.setLineDash([]);

    if (at !== null) {
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px(x[at]), PAD.top);
      ctx.lineTo(px(x[at]), PAD.top + plotH);
      ctx.stroke();
      for (const s of series) {
        ctx.fillStyle = c[s.color];
        ctx.strokeStyle = c.panel;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px(x[at]), py(s.values[at]), 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }, [x, series, at, width, symmetric, formatX, theme]);

  const scrub = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (x.length < 2 || (e.type === 'pointermove' && !e.buttons && e.pointerType !== 'mouse')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const k = (e.clientX - rect.left - PAD.left) / (rect.width - PAD.left - PAD.right);
    onCursor(nearest(x, x[0] + Math.max(0, Math.min(1, k)) * (x[x.length - 1] - x[0])));
  };

  const key = (e: React.KeyboardEvent) => {
    const i = at ?? 0;
    const jump = (delta: number) => {
      const next = nearest(x, x[i] + delta);
      return next === i ? i + Math.sign(delta) : next;
    };
    const moves: Record<string, () => number> = {
      ArrowRight: () => jump(1),
      ArrowUp: () => jump(1),
      ArrowLeft: () => jump(-1),
      ArrowDown: () => jump(-1),
      PageUp: () => jump(10),
      PageDown: () => jump(-10),
      Home: () => 0,
      End: () => x.length - 1,
    };
    const next = moves[e.key]?.();
    if (next === undefined) return;
    e.preventDefault();
    onCursor(Math.max(0, Math.min(x.length - 1, next)));
  };

  const readout = at === null ? '' : `${formatX(x[at])}: ${series.map((s) => `${s.name} ${formatY(s.values[at])}`).join(', ')}`;

  return (
    <figure className="rounded-xl border border-line bg-panel p-3">
      <figcaption className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-semibold">{title}</span>
        <span className="flex flex-wrap gap-x-3 text-xs tabular-nums text-muted">
          {at !== null && <span>{formatX(x[at])}</span>}
          {series.map((s, i) => (
            <span key={s.name} className="flex items-center gap-1">
              {series.length > 1 && (
                <span className={`w-4 border-t-2 ${i ? 'border-dashed' : ''}`} style={{ borderColor: `var(--color-${s.color})` }} />
              )}
              {series.length > 1 && s.name}
              {at !== null && <b className="text-ink">{formatY(s.values[at])}</b>}
            </span>
          ))}
        </span>
      </figcaption>
      <canvas
        ref={ref}
        tabIndex={0}
        role="slider"
        aria-label={`${title}: inspecionar ponto a ponto`}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, x.length - 1)}
        aria-valuenow={at ?? 0}
        aria-valuetext={readout || 'nenhum ponto selecionado'}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          scrub(e);
        }}
        onPointerMove={scrub}
        onKeyDown={key}
        className="h-40 w-full cursor-crosshair touch-pan-y"
      />
    </figure>
  );
}
