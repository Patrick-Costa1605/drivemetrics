import { useState } from 'react';
import type { StoredSample } from '../../storage/db';
import { duration, kmh, num } from '../format';

/** Vista em tabela dos gráficos, de 10 em 10 segundos. */
export function DataTable({ samples, start }: { samples: StoredSample[]; start: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="border-y border-line text-sm">
      <summary className="flex min-h-12 items-center font-bold">Ver dados em tabela</summary>
      {open && (
        <table className="mb-3 w-full text-right">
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
              <tr key={s.t} className="border-t border-line">
                <td>{duration(s.t - start)}</td>
                <td>{kmh(s.speed)}</td>
                <td>{s.cal ? num(s.gy, 2) : '—'}</td>
                <td>{s.cal ? num(s.gx, 2) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}
