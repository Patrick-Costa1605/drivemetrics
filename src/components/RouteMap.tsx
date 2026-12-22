import { divIcon, latLngBounds, type LatLngTuple } from 'leaflet';
import { memo, useMemo, useState } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip } from 'react-leaflet';
import { COLORINGS, heading, segments, type Coloring } from '../export/layout';
import type { StoredSample } from '../storage/db';
import { useSettings } from './store';
import { palette } from './theme';

// A CARTO exige uma chave nas tiles raster. Sem ela usa-se OpenStreetMap.
const CARTO_KEY = import.meta.env.VITE_CARTO_KEY as string | undefined;
const OSM_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const tiles = (night: boolean) =>
  CARTO_KEY
    ? {
        url: `https://{s}.basemaps.cartocdn.com/rastertiles/${night ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_KEY)}`,
        attribution: `${OSM_CREDIT} &copy; <a href="https://carto.com/attributions">CARTO</a>`,
        className: 'tiles-carto',
      }
    : { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: OSM_CREDIT, className: 'tiles-osm' };

const carIcon = (degrees: number) =>
  divIcon({
    className: 'car-marker',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<svg viewBox="-14 -14 28 28" width="28" height="28" style="transform:rotate(${degrees}deg)"><path d="M0-12 9 10 0 5-9 10Z" fill="currentColor" style="stroke:var(--color-bg)" stroke-width="2"/></svg>`,
  });

/** Os traços não mudam ao percorrer o tempo, só o carro. */
const Track = memo(function Track({ samples, mode, theme }: { samples: StoredSample[]; mode: Coloring; theme: string }) {
  const lines = useMemo(() => segments(samples, COLORINGS[mode].token), [samples, mode]);
  const c = palette();
  return lines.map((l, i) => (
    <Polyline
      key={`${mode}-${theme}-${i}`}
      positions={l.points.map((p): LatLngTuple => [p[0], p[1]])}
      pathOptions={{ color: c[l.token], weight: 5 }}
    />
  ));
});

export function RouteMap({ samples, cursor }: { samples: StoredSample[]; cursor: number | null }) {
  const [mode, setMode] = useState<Coloring>('pedals');
  const { theme } = useSettings();
  const points = useMemo(
    () => samples.filter((s) => s.lat !== null).map((s): LatLngTuple => [s.lat!, s.lon!]),
    [samples],
  );

  if (points.length < 2) return <p className="text-sm text-muted">Sem posições GPS nesta sessão.</p>;

  const c = palette();
  const car = cursor === null ? null : samples[cursor];

  return (
    <section className="rounded-xl border border-line bg-panel p-3">
      <div className="mb-2 flex flex-wrap gap-1.5">
        {(Object.keys(COLORINGS) as Coloring[]).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            aria-pressed={m === mode}
            className={`min-h-12 rounded-full border-2 px-2 text-xs active:scale-95 ${m === mode ? 'border-accent font-bold text-ink' : 'border-line text-muted'}`}
          >
            {COLORINGS[m].label}
          </button>
        ))}
      </div>
      <MapContainer bounds={latLngBounds(points).pad(0.1)} preferCanvas className="z-0 h-80 w-full rounded-lg">
        {/* crossOrigin evita respostas opacas, que esgotam a quota da cache offline. */}
        <TileLayer key={theme} {...tiles(theme === 'night')} crossOrigin="anonymous" />
        <Track samples={samples} mode={mode} theme={theme} />
        <CircleMarker center={points[0]} radius={6} pathOptions={{ color: c.ink, fillColor: c.bg, fillOpacity: 1 }}>
          <Tooltip>Início</Tooltip>
        </CircleMarker>
        <CircleMarker center={points[points.length - 1]} radius={6} pathOptions={{ color: c.bg, fillColor: c.ink, fillOpacity: 1 }}>
          <Tooltip>Fim</Tooltip>
        </CircleMarker>
        {car && car.lat !== null && (
          <Marker position={[car.lat, car.lon!]} icon={carIcon(Math.round(heading(samples, cursor!)))} keyboard={false} interactive={false} />
        )}
      </MapContainer>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {COLORINGS[mode].legend.map(([token, text]) => (
          <li key={text} className="flex items-center gap-1">
            <span className="h-1.5 w-4 rounded" style={{ background: `var(--color-${token})` }} />
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}
