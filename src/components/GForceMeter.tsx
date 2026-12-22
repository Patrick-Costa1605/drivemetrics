import { useEffect, useRef } from 'react';
import { controller } from '../app/controller';
import { useFrame } from './loop';
import { palette, type Palette } from './theme';

/** 2,5 s de rasto a 60 fps */
const TRAIL = 150;
const RINGS = [0.25, 0.5, 0.75, 1];
const DOT = 9;
/** meio comprimento dos traços de pico */
const MARK = 12;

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
    const R = Math.max(10, Math.min(v.w, v.h) / 2 - 2);

    // A grelha só se redesenha quando muda o tamanho ou o tema.
    if (!v.grid || v.theme !== c) {
      v.theme = c;
      v.grid = drawGrid(v.w, v.h, v.dpr, R, c);
    }

    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(v.grid, 0, 0);

    // Sem calibração não há vetor de forças: um ponto ao centro pareceria uma medição.
    const s = controller.engine.state;
    if (!s.calibrated) {
      v.x = v.y = v.count = v.last = 0;
      return;
    }
    const k = 1 - Math.exp(-(now - (v.last || now)) / 50);
    v.last = now;
    v.x += (s.gx - v.x) * k;
    v.y += (s.gy - v.y) * k;
    v.trail[v.head * 2] = v.x;
    v.trail[v.head * 2 + 1] = v.y;
    v.head = (v.head + 1) % TRAIL;
    v.count = Math.min(TRAIL, v.count + 1);

    // o ponto nunca sai do canvas
    const limit = (R - DOT) / R;
    const px = (g: number) => cx + Math.max(-limit, Math.min(limit, g)) * R;
    const py = (g: number) => cy - Math.max(-limit, Math.min(limit, g)) * R;
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);

    ctx.strokeStyle = c.accent;
    ctx.lineCap = 'round';
    const first = (v.head - v.count + TRAIL) % TRAIL;
    for (let n = 1; n < v.count; n++) {
      const a = ((first + n - 1) % TRAIL) * 2;
      const b = ((first + n) % TRAIL) * 2;
      const age = n / v.count;
      ctx.globalAlpha = age * 0.85;
      ctx.lineWidth = 1 + 4 * age;
      ctx.beginPath();
      ctx.moveTo(px(v.trail[a]), py(v.trail[a + 1]));
      ctx.lineTo(px(v.trail[b]), py(v.trail[b + 1]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Picos separados: um traço em cada meio-eixo.
    const peak = controller.peak;
    ctx.strokeStyle = c.warn;
    ctx.lineWidth = 4;
    ctx.beginPath();
    if (peak.accel > 0.03) (ctx.moveTo(cx - MARK, py(peak.accel)), ctx.lineTo(cx + MARK, py(peak.accel)));
    if (peak.brake > 0.03) (ctx.moveTo(cx - MARK, py(-peak.brake)), ctx.lineTo(cx + MARK, py(-peak.brake)));
    if (peak.right > 0.03) (ctx.moveTo(px(peak.right), cy - MARK), ctx.lineTo(px(peak.right), cy + MARK));
    if (peak.left > 0.03) (ctx.moveTo(px(-peak.left), cy - MARK), ctx.lineTo(px(-peak.left), cy + MARK));
    ctx.stroke();

    // aro na cor do fundo para o ponto se destacar do rasto e dos eixos
    ctx.fillStyle = c.ink;
    ctx.strokeStyle = c.bg;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px(v.x), py(v.y), DOT, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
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
  const circle = (r: number) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  };

  ctx.fillStyle = c.panel;
  circle(R);
  ctx.fill();

  // aros interiores e eixos mais leves que o aro de 1 g, marcas a cada 6° (fortes a 30°)
  ctx.strokeStyle = c['line-strong'];
  ctx.globalAlpha = 0.6;
  for (const g of RINGS.slice(0, -1)) {
    circle(g * R);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (let deg = 0; deg < 360; deg += 6) {
    const a = (deg * Math.PI) / 180;
    const inner = R - (deg % 30 ? 4 : 9);
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
  }
  ctx.stroke();
  ctx.lineWidth = 2;
  circle(R - 1);
  ctx.stroke();

  ctx.fillStyle = c.muted;
  const size = R > 180 ? 18 : 15;
  ctx.font = `600 ${size}px system-ui`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [g, label] of [[0.5, '0,5'], [1, '1 g']] as const) {
    const at = (g * R - size - 2) * Math.SQRT1_2;
    ctx.fillText(label, cx + at, cy + at);
  }
  return grid;
}
