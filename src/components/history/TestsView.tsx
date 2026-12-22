import { Timer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { bestBrake, bestSplits } from '../../analysis/records';
import { deleteBrake, deleteDrag, listBrakes, listDrags, type BrakeRun, type DragRun } from '../../storage/db';
import { DeleteButton } from '../DeleteButton';
import { dateTime, metres, num, seconds } from '../format';
import { goTo } from '../nav';
import { useVersion } from '../store';
import { Button, EmptyState, ListRow, SegmentedControl, Stat, StatGrid } from '../ui';
import { SimTag } from './score';

type Source = 'real' | 'sim';

/** Recordes e tentativas de drag e travagem. Reais e simuladas nunca se misturam. */
export function TestsView() {
  const [runs, setRuns] = useState<{ drags: DragRun[]; brakes: BrakeRun[] } | null>(null);
  const [error, setError] = useState(false);
  const [removed, setRemoved] = useState(0);
  const [chosen, setChosen] = useState<Source | null>(null);
  const version = useVersion();

  useEffect(() => {
    let alive = true;
    void Promise.all([listDrags(), listBrakes()])
      .then(([drags, brakes]) => alive && setRuns({ drags, brakes }))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [version, removed]);

  if (error) return <p className="text-danger">Não foi possível ler o armazenamento local.</p>;
  if (!runs) return <p className="text-muted">A carregar…</p>;

  const all = [...runs.drags, ...runs.brakes];
  if (!all.length)
    return (
      <EmptyState
        icon={<Timer size={40} />}
        title="Ainda não há testes"
        action={
          <Button variant="primary" onClick={() => goTo('drag')}>
            Ir para o Drag
          </Button>
        }
      >
        Faz um arranque ou uma travagem 100–0 em circuito fechado.
      </EmptyState>
    );

  const hasReal = all.some((r) => !r.simulated);
  const hasSim = all.some((r) => r.simulated);
  const source: Source = chosen === 'sim' && hasSim ? 'sim' : chosen === 'real' && hasReal ? 'real' : hasReal ? 'real' : 'sim';
  const simulated = source === 'sim';
  const drags = runs.drags.filter((r) => r.simulated === simulated);
  const brakes = runs.brakes.filter((r) => r.simulated === simulated);
  const splits = bestSplits(runs.drags, { simulated });
  const brake = bestBrake(runs.brakes, { simulated });
  const list = [...drags, ...brakes].sort((a, b) => b.at - a.at);

  return (
    <div className="flex flex-col gap-3 desk:grid desk:grid-cols-2 desk:items-start desk:gap-6">
      <section aria-label="Recordes" className="flex flex-col gap-2">
        {hasReal && hasSim ? (
          <SegmentedControl
            label="Origem"
            options={[
              { value: 'real', label: 'Reais' },
              { value: 'sim', label: 'Simuladas' },
            ]}
            value={source}
            onChange={setChosen}
          />
        ) : null}
        <h2 className="text-sm font-bold text-muted">{simulated ? 'Recordes no simulador' : 'Recordes'}</h2>
        <StatGrid columns={4}>
          {[30, 50, 80, 100].map((target) => (
            <Stat key={target} label={`0–${target}`} value={splits[target] === undefined ? '—' : num(splits[target], 2)} unit={splits[target] === undefined ? undefined : 's'} />
          ))}
        </StatGrid>
        <StatGrid columns={2}>
          <Stat label="Travagem 100–0" value={brake ? num(brake.distance, 1) : '—'} unit={brake ? 'm' : undefined} />
          <Stat label="Tempo" value={brake ? num(brake.time, 2) : '—'} unit={brake ? 's' : undefined} />
        </StatGrid>
      </section>
      <section aria-label="Tentativas">
        <h2 className="text-sm font-bold text-muted">Tentativas</h2>
        {list.map((r) =>
          'splits' in r ? (
            <ListRow
              key={r.id}
              title={
                <>
                  {r.splits[100] !== undefined ? `0–100 em ${seconds(r.splits[100])}` : 'Arranque'}
                  {r.simulated && <SimTag />}
                </>
              }
              subtitle={
                <>
                  <span className="block">{dateTime(r.at)}</span>
                  <span className="block">
                    {Object.entries(r.splits)
                      .filter(([target]) => target !== '100')
                      .map(([target, time]) => `0–${target} ${seconds(time)}`)
                      .join(' · ')}
                  </span>
                </>
              }
              action={<DeleteButton onConfirm={() => void deleteDrag(r.id).then(() => setRemoved((n) => n + 1))} />}
            />
          ) : (
            <ListRow
              key={r.id}
              title={
                <>
                  {num(r.fromKmh)}–0 em {metres(r.distance)}
                  {r.simulated && <SimTag />}
                </>
              }
              subtitle={`${dateTime(r.at)} · ${seconds(r.time)}`}
              action={<DeleteButton onConfirm={() => void deleteBrake(r.id).then(() => setRemoved((n) => n + 1))} />}
            />
          ),
        )}
      </section>
    </div>
  );
}
