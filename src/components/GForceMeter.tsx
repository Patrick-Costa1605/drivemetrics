import { useEffect, useRef } from 'react';
import { controller } from '../app/controller';
import { useFrame } from './loop';
import { palette, type Palette } from './theme';

/** 2,5 s de rasto a 60 fps */
const TRAIL = 150;
const RINGS = [0.25, 0.5, 0.75, 1];

/** Ponto = vetor aceleração: cima acelera, baixo trava, direita curva à direita. */
export function GForceMeter() {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useRef({
    w: 0,
    h: 0,
    dpr: 1,
    x: 0,
    y: 0,
    last: 0,
    head: 0,
    count: 0,
    trail: new Float32Array(TRAIL * 2),
    grid: null as HTMLCanvasElement | null,
    theme: null as Palette | null,
  });

  useEffect(() => {
    const canvas = ref.current!;
    const observer = new ResizeObserver(([entry]) => {
      const v = state.current;
      v.dpr = window.devicePixelRatio || 1;
      v.w = entry.contentRect.width;
      v.h = entry.contentRect.height;
      canvas.width = Math.round(v.w * v.dpr);
      canvas.height = Math.round(v.h * v.dpr);
      v.grid = null;
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useFrame((now) => {
    const v = state.current;
    const canvas = ref.current;
    if (!canvas || !v.w || !v.h) return;
    const c = palette();
    const cx = v.w / 2;
    const cy = v.h / 2;
    const R = Math.max(10, Math.min(v.w, v.h) / 2 - 16);

    // A grelha só se redesenha quando muda o tamanho ou o tema.
    if (!v.grid || v.theme !== c) {
      v.theme = c;
      v.grid = drawGrid(v.w, v.h, v.dpr, R, c);
    }

    const k = 1 - Math.exp(-(now - (v.last || now)) / 50);
    v.last = now;
    const s = controller.engine.state;
    v.x += (s.gx - v.x) * k;
    v.y += (s.gy - v.y) * k;
    v.trail[v.head * 2] = v.x;
    v.trail[v.head * 2 + 1] = v.y;
    v.head = (v.head + 1) % TRAIL;
    v.count = Math.min(TRAIL, v.count + 1);

    const px = (g: number) => cx + Math.max(-1.1, Math.min(1.1, g)) * R;
    const py = (g: number) => cy - Math.max(-1.1, Math.min(1.1, g)) * R;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(v.grid, 0, 0);
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);

    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    const first = (v.head - v.count + TRAIL) % TRAIL;
    for (let n = 1; n < v.count; n++) {
      const a = ((first + n - 1) % TRAIL) * 2;
      const b = ((first + n) % TRAIL) * 2;
      ctx.globalAlpha = (n / v.count) * 0.85;
      ctx.beginPath();
      ctx.moveTo(px(v.trail[a]), py(v.trail[a + 1]));
      ctx.lineTo(px(v.trail[b]), py(v.trail[b + 1]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Picos separados: um traço em cada meio-eixo.
    const peak = controller.peak;
    ctx.strokeStyle = c.warn;
    ctx.beginPath();
    if (peak.accel > 0.03) (ctx.moveTo(cx - 10, py(peak.accel)), ctx.lineTo(cx + 10, py(peak.accel)));
    if (peak.brake > 0.03) (ctx.moveTo(cx - 10, py(-peak.brake)), ctx.lineTo(cx + 10, py(-peak.brake)));
    if (peak.right > 0.03) (ctx.moveTo(px(peak.right), cy - 10), ctx.lineTo(px(peak.right), cy + 10));
    if (peak.left > 0.03) (ctx.moveTo(px(-peak.left), cy - 10), ctx.lineTo(px(-peak.left), cy + 10));
    ctx.stroke();

    ctx.fillStyle = c.ink;
    ctx.beginPath();
    ctx.arc(px(v.x), py(v.y), 9, 0, Math.PI * 2);
    ctx.fill();
  });

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" role="img" aria-label="Medidor de forças G" />;
}

function drawGrid(w: number, h: number, dpr: number, R: number, c: Palette) {
  const grid = document.createElement('canvas');
  grid.width = Math.round(w * dpr);
  grid.height = Math.round(h * dpr);
  const ctx = grid.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const cx = w / 2;
  const cy = h / 2;
  ctx.strokeStyle = c.line;
  for (const g of RINGS) {
    ctx.beginPath();
    ctx.arc(cx, cy, g * R, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();
  ctx.fillStyle = c.muted;
  ctx.font = '600 11px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ACEL', cx, cy - R - 8);
  ctx.fillText('TRAV', cx, cy + R + 8);
  for (const g of [0.5, 1]) ctx.fillText(`${g}g`, cx + g * R * 0.707 + 10, cy + g * R * 0.707);
  return grid;
}
