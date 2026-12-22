import { ArrowLeft, Share } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { renderTelemetryCard, shareOrDownload } from '../export/telemetryCard';
import { deleteSession, getSamples, listBrakes, listDrags, type Session, type StoredSample } from '../storage/db';
import { useBackClose } from './back';
import { DeleteButton } from './DeleteButton';
import { dayLabel, duration, km, kmh, num, percent, timeOfDay } from './format';
import { DataTable } from './history/DataTable';
import { SimTag } from './history/score';
import { Verdict } from './history/Verdict';
import { LineChart } from './LineChart';
import { RouteMap } from './RouteMap';
import { palette } from './theme';
import { Button, IconButton, Stat, StatGrid } from './ui';

const clock = (s: number) => duration(s * 1000);
const speedText = (v: number) => `${Math.round(v)} km/h`;
const signedG = (v: number) => `${num(v, 2)} g`;
const PEDALS = { positive: 'accel', negative: 'brake' } as const;

/** O "voltar" do Android/browser; no master-detail não há nada para fechar. */
function BackClose({ onBack }: { onBack: () => void }) {
  useBackClose(onBack);
  return null;
}

export function SessionDetail({ session, onBack, embedded }: { session: Session; onBack: () => void; embedded?: boolean }) {
  const [samples, setSamples] = useState<StoredSample[] | null>(null);
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [card, setCard] = useState<'idle' | 'busy' | 'downloaded' | 'error'>('idle');

  useEffect(() => {
    if (!embedded) document.getElementById('main')!.scrollTop = 0;
  }, [embedded]);

  useEffect(() => {
    let alive = true;
    void getSamples(session.id)
      .then((s) => alive && setSamples(s))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [session.id]);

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

  const charts = useMemo(() => {
    if (!samples) return null;
    return {
      x: samples.map((s) => (s.t - session.startedAt) / 1000),
      speed: [{ name: 'Velocidade', color: 'accent' as const, values: samples.map((s) => s.speed * 3.6) }],
      long: [{ name: 'Longitudinal', color: 'accent' as const, values: samples.map((s) => (s.cal ? s.gy : 0)) }],
      lat: [{ name: 'Lateral', color: 'accent' as const, values: samples.map((s) => (s.cal ? s.gx : 0)) }],
      calibrated: samples.some((s) => s.cal),
    };
  }, [samples, session.startedAt]);

  const { stats } = session;
  const length = (session.endedAt ?? session.startedAt) - session.startedAt;
  // sem uma única amostra calibrada, "0,00 g" seria uma medição que não existiu
  const peak = (g: number) => (charts && !charts.calibrated ? '—' : num(g, 2));
  const share = session.smoothness?.intenseShare;
  const sample = cursor === null ? null : samples?.[cursor];

  return (
    <article className="flex flex-col gap-4 pb-2">
      {!embedded && <BackClose onBack={onBack} />}
      <header className="flex items-center gap-2">
        {!embedded && (
          <IconButton label="Voltar" onClick={onBack}>
            <ArrowLeft />
          </IconButton>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold leading-tight desk:text-2xl">
            {dayLabel(session.startedAt)}, {timeOfDay(session.startedAt)}
            {session.simulated && <SimTag />}
          </h1>
          <p className="truncate text-sm text-muted">
            {km(stats.distance)} · {duration(length)}
          </p>
        </div>
        <DeleteButton onConfirm={() => void deleteSession(session.id).then(onBack)} />
      </header>

      <div className="grid gap-4 short:grid-cols-2 short:items-start xl:desk:grid-cols-2 xl:desk:items-start">
        <Verdict smoothness={session.smoothness} />
        {/* no telemóvel os números vêm depois dos gráficos; com largura, ao lado do veredicto */}
        <StatGrid columns={2} className="order-last short:order-none xl:desk:order-none">
          <Stat label="Distância" value={num(stats.distance / 1000, stats.distance < 10_000 ? 2 : 1)} unit="km" />
          <Stat label="Duração" value={duration(length)} />
          <Stat label="Vel. média" value={length > 0 ? kmh(stats.distance / (length / 1000)) : '—'} unit="km/h" />
          <Stat label="Vel. máx." value={kmh(stats.maxSpeed)} unit="km/h" />
          <Stat label="▲ Acel. máx." value={peak(stats.maxAccelG)} unit="g" tone="accel" />
          <Stat label="▼ Trav. máx." value={peak(stats.maxBrakeG)} unit="g" tone="brake" />
          <Stat label="Lateral máx." value={peak(stats.maxLateralG)} unit="g" />
          <Stat label="Tempo > 0,3 g" value={share === undefined ? '—' : percent(share)} />
        </StatGrid>

        {error ? (
          <p className="text-danger short:col-span-2 xl:desk:col-span-2">Não foi possível ler a telemetria.</p>
        ) : !samples || !charts ? (
          <p className="text-muted short:col-span-2 xl:desk:col-span-2">A carregar telemetria…</p>
        ) : (
          <>
            <div className="min-w-0 short:sticky short:top-0 xl:desk:sticky xl:desk:top-0">
              <Readout sample={sample} start={session.startedAt} className="mb-1 hidden short:flex" />
              <RouteMap samples={samples} cursor={cursor} className="h-60 short:h-40 desk:h-96 [@media(max-height:700px)_and_(orientation:portrait)]:h-44" />
            </div>
            <section aria-label="Gráficos" className="flex min-w-0 flex-col gap-3">
              {/* preso só dentro dos gráficos: nunca tapa o mapa que vem antes; deitado vai para junto do mapa */}
              <Readout sample={sample} start={session.startedAt} className="sticky top-0 z-10 short:hidden" />
              <LineChart title="Velocidade" hint="km/h" x={charts.x} series={charts.speed} formatX={clock} formatY={speedText} cursor={cursor} onCursor={setCursor} className="h-32" />
              {charts.calibrated ? (
                <>
                  <LineChart title="Pedais" hint="▲ acelera  ▼ trava (g)" x={charts.x} series={charts.long} formatX={clock} formatY={signedG} cursor={cursor} onCursor={setCursor} diverging={PEDALS} symmetric className="h-32" />
                  <LineChart title="Curva" hint="▲ direita  ▼ esquerda (g)" x={charts.x} series={charts.lat} formatX={clock} formatY={signedG} cursor={cursor} onCursor={setCursor} symmetric className="h-28" />
                </>
              ) : (
                <p className="text-sm text-muted">Sem forças G: o suporte não estava calibrado nesta viagem.</p>
              )}
            </section>
          </>
        )}
      </div>

      {samples && (
        <>
          <Button className="w-full desk:max-w-sm desk:self-center" disabled={card === 'busy'} onClick={() => void exportCard()}>
            <Share size={20} /> {card === 'busy' ? 'A desenhar…' : 'Exportar cartão (PNG)'}
          </Button>
          <p role="status" className={card === 'idle' || card === 'busy' ? 'sr-only' : 'text-center text-sm text-muted'}>
            {card === 'downloaded' && 'Cartão descarregado.'}
            {card === 'error' && 'Não foi possível gerar o cartão.'}
          </p>
          <DataTable samples={samples} start={session.startedAt} />
        </>
      )}
    </article>
  );
}

/** O instante escolhido nos gráficos, por extenso. */
function Readout({ sample, start, className }: { sample: StoredSample | null | undefined; start: number; className: string }) {
  return (
    <p className={`flex min-h-12 flex-wrap items-center justify-center gap-x-3 rounded-ui border border-line-strong bg-bg px-2 py-1 text-center text-sm ${className}`}>
      {sample ? (
        <>
          <b>{duration(sample.t - start)}</b>
          <span>{kmh(sample.speed)} km/h</span>
          <span>
            {sample.gy < -0.05 ? '▼' : sample.gy > 0.05 ? '▲' : '·'} {sample.cal ? signedG(sample.gy) : '—'}
          </span>
          <span>lat. {sample.cal ? signedG(sample.gx) : '—'}</span>
        </>
      ) : (
        <span className="text-muted">Toca num gráfico para ver o carro no mapa.</span>
      )}
    </p>
  );
}
