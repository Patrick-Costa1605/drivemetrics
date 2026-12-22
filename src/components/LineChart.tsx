import { useEffect, useRef, useState } from 'react';
import { fitCanvas } from './canvas';
import { num } from './format';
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
  /** preenche a área até zero com uma cor por sinal (só a primeira série) */
  diverging?: { positive: ColorToken; negative: ColorToken };
  /** texto curto junto ao título, p. ex. o que significa cada sinal */
  hint?: string;
  /** altura do gráfico */
  className?: string;
}

const PAD = { left: 38, right: 8, top: 8, bottom: 20 };

/** ~1 ponto por píxel: de cada bloco ficam o mínimo e o máximo, por ordem, para não perder picos. */
function reduce(values: number[], buckets: number) {
  const step = Math.ceil(values.length / Math.max(1, buckets));
  if (step <= 2) return values.map((_, i) => i);
  const out: number[] = [];
  for (let i = 0; i < values.length; i += step) {
    let min = i;
    let max = i;
    for (let j = i + 1; j < Math.min(i + step, values.length); j++) {
      if (values[j] < values[min]) min = j;
      if (values[j] > values[max]) max = j;
    }
    out.push(Math.min(min, max));
    if (min !== max) out.push(Math.max(min, max));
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
export function LineChart({ title, x, series, formatX, formatY, symmetric, cursor, onCursor, diverging, hint, className = 'h-40' }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState('');
  const { theme } = useSettings();
  const at = cursor !== null && cursor < x.length ? cursor : null;

  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setSize(`${e.contentRect.width}x${e.contentRect.height}`));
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
    const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    const plotW = width - PAD.left - PAD.right;
    const plotH = height - PAD.top - PAD.bottom;
    const x0 = x[0];
    const span = x[x.length - 1] - x0 || 1;
    const px = (v: number) => PAD.left + ((v - x0) / span) * plotW;
    const py = (v: number) => PAD.top + ((hi - v) / (hi - lo)) * plotH;

    ctx.font = '12px system-ui';
    ctx.lineWidth = 1;
    ctx.fillStyle = c.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ticks = Math.round((hi - lo) / step);
    for (let i = 0; i <= ticks; i++) {
      const v = lo + i * step;
      ctx.fillText(num(v, digits), PAD.left - 6, py(v));
      // o zero é a referência; o resto da grelha recua
      ctx.strokeStyle = Math.abs(v) < step / 2 ? c['line-strong'] : c.line;
      ctx.beginPath();
      ctx.moveTo(PAD.left, py(v));
      ctx.lineTo(width - PAD.right, py(v));
      ctx.stroke();
    }
    ctx.textBaseline = 'bottom';
    for (const [value, align] of [[x0, 'left'], [x0 + span / 2, 'center'], [x0 + span, 'right']] as const) {
      ctx.textAlign = align;
      ctx.fillText(formatX(value), px(value), height);
    }

    ctx.lineJoin = 'round';
    series.forEach((s, index) => {
      const points = reduce(s.values, plotW);
      const trace = () => {
        ctx.beginPath();
        points.forEach((i, n) => {
          if (n === 0) ctx.moveTo(px(x[i]), py(s.values[i]));
          else ctx.lineTo(px(x[i]), py(s.values[i]));
        });
      };
      if (diverging && index === 0) {
        // Acima de zero e abaixo de zero: recorta cada metade e pinta com a sua cor.
        for (const [token, top, bottom] of [[diverging.positive, hi, 0], [diverging.negative, 0, lo]] as const) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(PAD.left, py(top), plotW, py(bottom) - py(top));
          ctx.clip();
          trace();
          ctx.lineTo(px(x[points[points.length - 1]]), py(0));
          ctx.lineTo(px(x[points[0]]), py(0));
          ctx.closePath();
          ctx.fillStyle = c[token];
          ctx.fill();
          ctx.strokeStyle = c[token];
          ctx.lineWidth = 1;
          trace();
          ctx.stroke();
          ctx.restore();
        }
        return;
      }
      ctx.strokeStyle = c[s.color];
      ctx.lineWidth = 2;
      // A segunda série é tracejada: a cor não é o único canal.
      ctx.setLineDash(index ? [5, 3] : []);
      trace();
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
        ctx.fillStyle = diverging ? c[s.values[at] < 0 ? diverging.negative : diverging.positive] : c[s.color];
        ctx.strokeStyle = c.bg;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px(x[at]), py(s.values[at]), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }, [x, series, at, size, symmetric, formatX, theme, diverging]);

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
    <figure className="border-t border-line pt-2">
      <figcaption className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-bold">
          {title}
          {hint && <span className="ml-2 text-xs font-normal text-muted">{hint}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
          {series.map((s, i) => (
            <span key={s.name} className="flex items-center gap-1">
              {series.length > 1 && (
                <span className={`w-4 border-t-2 ${i ? 'border-dashed' : ''}`} style={{ borderColor: `var(--color-${s.color})` }} />
              )}
              {series.length > 1 && s.name}
              {at !== null && <b className="text-sm text-ink">{formatY(s.values[at])}</b>}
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
        className={`w-full cursor-crosshair touch-pan-y ${className}`}
      />
    </figure>
  );
}
