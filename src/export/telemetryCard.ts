/** Poster PNG de uma sessão. Sem tiles de mapa, para o canvas nunca ficar "tainted". */
import { num } from '../components/format';
import type { Palette } from '../components/theme';
import { VEHICLE_PROFILES, type VehicleProfileId } from '../sensors/simulator';
import type { BrakeRun, DragRun, Session, StoredSample } from '../storage/db';
import { bestSplits, COLORINGS, fitTrack, gPeaks, runsInSession, segments, type Box } from './layout';

export const CARD = { width: 1600, height: 2400, margin: 80 };

export interface CardData {
  session: Session;
  samples: StoredSample[];
  drags: DragRun[];
  brakes: BrakeRun[];
}

const duration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function drawCard(ctx: CanvasRenderingContext2D, { session, samples, drags, brakes }: CardData, c: Palette) {
  const { width, height, margin: m } = CARD;
  const inner = width - 2 * m;
  const text = (value: string, x: number, y: number, size: number, color = c.ink, weight = 400, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(value, x, y);
  };
  const panel = ({ x, y, w, h }: Box) => {
    ctx.fillStyle = c.panel;
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 24);
    ctx.fill();
    ctx.stroke();
  };

  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, width, height);

  text('DriveMetrics', m, 150, 84, c.accent, 800);
  const when = new Date(session.startedAt).toLocaleString('pt-PT', { dateStyle: 'long', timeStyle: 'short' });
  text(when, m, 210, 36, c.muted);
  const source = session.simulated ? `Simulador${session.vehicle ? ` · ${VEHICLE_PROFILES[session.vehicle as VehicleProfileId]?.label ?? session.vehicle}` : ''}` : 'Sensores do telemóvel';
  text(source, m, 258, 32, c.muted);

  text('Score de Suavidade', width - m, 100, 32, c.muted, 600, 'right');
  text(session.smoothness ? String(session.smoothness.score) : '—', width - m, 250, 170, c.ink, 800, 'right');

  // Arranques e travagens medidos durante a sessão; sem nenhum, o mapa fica com o espaço.
  const splits = bestSplits(runsInSession(drags, session, samples));
  const braking = runsInSession(brakes, session, samples).sort((a, b) => a.distance - b.distance)[0];
  const results: [string, string][] = splits.map(([target, s]) => [`0–${target} km/h`, `${num(s, 2)} s`]);
  if (braking) results.push([`${braking.fromKmh}–0 km/h`, `${num(braking.distance, 1)} m`]);
  const extra = results.length ? 0 : 250;

  // Traçado colorido por aceleração/travagem.
  const map = { x: m, y: 300, w: inner, h: 900 + extra };
  panel(map);
  const project = fitTrack(samples, { x: map.x + 60, y: map.y + 60, w: map.w - 120, h: map.h - 150 });
  if (project) {
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const segment of segments(samples, COLORINGS.pedals.token)) {
      ctx.strokeStyle = c[segment.token];
      ctx.beginPath();
      segment.points.forEach(([lat, lon], i) => ctx[i ? 'lineTo' : 'moveTo'](...project(lat, lon)));
      ctx.stroke();
    }
    const fixes = samples.filter((s) => s.lat !== null);
    for (const [s, label] of [[fixes[0], 'Início'], [fixes[fixes.length - 1], 'Fim']] as const) {
      const [x, y] = project(s.lat!, s.lon!);
      ctx.fillStyle = c.ink;
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.fill();
      // perto da borda direita o rótulo passa para a esquerda do ponto
      ctx.font = '600 28px system-ui, sans-serif';
      const flip = x + 24 + ctx.measureText(label).width > map.x + map.w - 16;
      text(label, flip ? x - 24 : x + 24, y - 16, 28, c.ink, 600, flip ? 'right' : 'left');
    }
  } else text('Sem traçado GPS', width / 2, map.y + map.h / 2, 40, c.muted, 400, 'center');
  let legendX = map.x + 40;
  for (const [token, label] of COLORINGS.pedals.legend) {
    ctx.fillStyle = c[token];
    ctx.fillRect(legendX, map.y + map.h - 46, 44, 12);
    text(label, legendX + 56, map.y + map.h - 32, 28, c.muted);
    legendX += 80 + ctx.measureText(label).width;
  }

  // Resumo da viagem.
  const km = `${num(session.stats.distance / 1000, 2)} km`;
  const stats: [string, string][] = [
    ['Duração', duration((session.endedAt ?? session.startedAt) - session.startedAt)],
    ['Distância', km],
    ['Vel. máxima', `${Math.round(session.stats.maxSpeed * 3.6)} km/h`],
    ['Manobras bruscas', session.smoothness ? String(session.smoothness.harshEvents) : '—'],
  ];
  const cell = inner / stats.length;
  stats.forEach(([label, value], i) => {
    const x = m + cell * i + cell / 2;
    text(label, x, 1270 + extra, 30, c.muted, 400, 'center');
    text(value, x, 1335 + extra, 56, c.ink, 700, 'center');
  });

  // Picos e diagrama G-G.
  const peaks = gPeaks(samples);
  const left = { x: m, y: 1390 + extra, w: 640, h: 640 };
  panel(left);
  text('Picos de força G', left.x + 40, left.y + 66, 36, c.ink, 700);
  ([['Travagem', peaks.brake], ['Aceleração', peaks.accel], ['Curva à esquerda', peaks.left], ['Curva à direita', peaks.right]] as const).forEach(
    ([label, value], i) => {
      const y = left.y + 180 + i * 130;
      text(label, left.x + 40, y, 32, c.muted);
      text(`${num(value, 2)} g`, left.x + left.w - 40, y + 8, 64, c.ink, 700, 'right');
    },
  );

  const gg = { x: m + 680, y: 1390 + extra, w: inner - 680, h: 640 };
  panel(gg);
  text('Diagrama G-G', gg.x + 40, gg.y + 66, 36, c.ink, 700);
  const cx = gg.x + gg.w / 2;
  const cy = gg.y + gg.h / 2 + 30;
  const R = Math.min(gg.w, gg.h - 100) / 2 - 30;
  const limit = Math.max(0.5, Math.ceil(Math.max(peaks.accel, peaks.brake, peaks.left, peaks.right) * 4) / 4);
  ctx.strokeStyle = c['line-strong'];
  ctx.lineWidth = 2;
  for (const k of [0.5, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * k, 0, Math.PI * 2);
    ctx.stroke();
    text(`${num(limit * k, 2)} g`, cx + 8, cy - R * k - 6, 24, c.muted);
  }
  ctx.beginPath();
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();
  ctx.fillStyle = c.accent;
  ctx.globalAlpha = 0.35;
  for (const s of samples) {
    if (!s.cal) continue;
    const r = Math.min(1, limit / (Math.hypot(s.gx, s.gy) || 1));
    ctx.fillRect(cx + ((s.gx * r) / limit) * R - 3, cy - ((s.gy * r) / limit) * R - 3, 6, 6);
  }
  ctx.globalAlpha = 1;

  if (results.length) {
    const runs = { x: m, y: 2070, w: inner, h: 220 };
    panel(runs);
    const col = runs.w / results.length;
    results.forEach(([label, value], i) => {
      const x = runs.x + col * i + col / 2;
      text(label, x, runs.y + 80, 30, c.muted, 400, 'center');
      text(value, x, runs.y + 160, 58, c.ink, 700, 'center');
    });
  }

  text('Medido com sensores de telemóvel: valores indicativos.', m, height - 40, 26, c.muted);
}

export async function renderTelemetryCard(data: CardData, colors: Palette): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width;
  canvas.height = CARD.height;
  drawCard(canvas.getContext('2d')!, data, colors);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob falhou'))), 'image/png'),
  );
}

/** Partilha o ficheiro se o sistema o permitir; caso contrário descarrega-o. */
export async function shareOrDownload(blob: Blob, filename: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'DriveMetrics' });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      // p. ex. o gesto expirou enquanto se desenhava: descarrega
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
