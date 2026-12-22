import { ArrowLeft, Image } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { renderTelemetryCard, shareOrDownload } from '../export/telemetryCard';
import { deleteSession, getSamples, listBrakes, listDrags, type Session, type StoredSample } from '../storage/db';
import { DeleteButton } from './DeleteButton';
import { dateTime, duration, gee, km, kmh } from './format';
import { LineChart } from './LineChart';
import { RouteMap } from './RouteMap';
import { palette } from './theme';
import { Button } from './ui';

const clock = (s: number) => duration(s * 1000);

export function SessionDetail({ session, onBack }: { session: Session; onBack: () => void }) {
  const [samples, setSamples] = useState<StoredSample[] | null>(null);

  const [cursor, setCursor] = useState<number | null>(null);
  const [card, setCard] = useState<'idle' | 'busy' | 'downloaded' | 'error'>('idle');

  const exportCard = async () => {
    if (!samples) return;
    setCard('busy');
    try {
      const [drags, brakes] = await Promise.all([listDrags(), listBrakes()]);
      const blob = await renderTelemetryCard({ session, samples, drags, brakes }, palette());
      const stamp = new Date(session.startedAt).toISOString().slice(0, 16).replace(/[T:]/g, '-');
      const result = await shareOrDownload(blob, `drivemetrics-${stamp}.png`);
      setCard(result === 'downloaded' ? 'downloaded' : 'idle');
    } catch {
      setCard('error');
    }
  };

  useEffect(() => {
    void getSamples(session.id).then(setSamples);
  }, [session.id]);

  const charts = useMemo(() => {
    if (!samples) return null;
    return {
      x: samples.map((s) => (s.t - session.startedAt) / 1000),
      speed: [{ name: 'Velocidade', color: 'accent' as const, values: samples.map((s) => s.speed * 3.6) }],
      force: [
        { name: 'Longitudinal', color: 'accent' as const, values: samples.map((s) => s.gy) },
        { name: 'Lateral', color: 'ok' as const, values: samples.map((s) => s.gx) },
      ],
    };
  }, [samples, session.startedAt]);

  const { stats, smoothness: sm } = session;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-center gap-2">
        <button onClick={onBack} aria-label="Voltar" className="flex size-12 items-center justify-center">
          <ArrowLeft />
        </button>
        <h1 className="flex-1 text-lg font-semibold">{dateTime(session.startedAt)}</h1>
        <DeleteButton onConfirm={() => void deleteSession(session.id).then(onBack)} />
      </header>

      <section className="rounded-xl border border-line bg-panel p-4 text-center">
        <div className="text-sm text-muted">Score de Suavidade</div>
        <div className="text-6xl font-bold tabular-nums">{sm ? sm.score : '—'}</div>
        <div className="text-xs text-muted">
          {sm
            ? `${sm.harshEvents} manobras bruscas · ${(sm.intenseShare * 100).toFixed(0)}% do tempo acima de 0,3 g · jerk ${sm.jerk.toFixed(2)} g/s`
            : 'Precisa de pelo menos 30 s em movimento com o suporte calibrado.'}
        </div>
      </section>

      <dl className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Duração', duration((session.endedAt ?? session.startedAt) - session.startedAt)],
          ['Distância', km(stats.distance)],
          ['Vel. máx.', `${kmh(stats.maxSpeed)} km/h`],
          ['Acel. máx.', gee(stats.maxAccelG)],
          ['Trav. máx.', gee(stats.maxBrakeG)],
          ['Lateral máx.', gee(stats.maxLateralG)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-line bg-panel py-2">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {samples && charts ? (
        <>
          <Button variant="primary" className="text-sm" disabled={card === 'busy'} onClick={() => void exportCard()}>
            <Image size={20} /> {card === 'busy' ? 'A desenhar…' : 'Exportar Cartão de Telemetria (PNG)'}
          </Button>
          <p role="status" className={card === 'idle' || card === 'busy' ? 'sr-only' : 'text-center text-xs text-muted'}>
            {card === 'downloaded' && 'Cartão descarregado.'}
            {card === 'error' && 'Não foi possível gerar o cartão.'}
          </p>
          <Instant sample={cursor === null ? null : samples[cursor]} start={session.startedAt} />
          <RouteMap samples={samples} cursor={cursor} />
          <LineChart title="Velocidade (km/h)" x={charts.x} series={charts.speed} formatX={clock} formatY={(v) => `${v.toFixed(0)} km/h`} cursor={cursor} onCursor={setCursor} />
          <LineChart title="Força G" x={charts.x} series={charts.force} formatX={clock} formatY={gee} cursor={cursor} onCursor={setCursor} symmetric />
          <DataTable samples={samples} start={session.startedAt} />
        </>
      ) : (
        <p className="text-muted">A carregar telemetria…</p>
      )}
    </div>
  );
}

/** Valores no instante escolhido nos gráficos; fica à vista enquanto se percorre. */
function Instant({ sample, start }: { sample: StoredSample | null; start: number }) {
  return (
    <p className="sticky top-0 z-[500] rounded-xl border border-line bg-panel px-3 py-2 text-center text-sm tabular-nums">
      {sample
        ? `${duration(sample.t - start)} · ${kmh(sample.speed)} km/h · long. ${sample.gy.toFixed(2)} g · lat. ${sample.gx.toFixed(2)} g`
        : 'Toca ou arrasta num gráfico para ver o carro no mapa.'}
    </p>
  );
}

/** Vista em tabela dos gráficos, de 10 em 10 segundos. */
function DataTable({ samples, start }: { samples: StoredSample[]; start: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-xl border border-line bg-panel px-3 text-sm">
      <summary className="cursor-pointer py-3.5">Ver dados em tabela</summary>
      {open && (
        <table className="mb-3 w-full text-right tabular-nums">
          <thead className="text-muted">
            <tr>
              <th>Tempo</th>
              <th>km/h</th>
              <th>Long. (g)</th>
              <th>Lat. (g)</th>
            </tr>
          </thead>
          <tbody>
            {samples.filter((_, i) => i % 100 === 0).map((s) => (
              <tr key={s.t}>
                <td>{duration(s.t - start)}</td>
                <td>{kmh(s.speed)}</td>
                <td>{s.gy.toFixed(2)}</td>
                <td>{s.gx.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}
