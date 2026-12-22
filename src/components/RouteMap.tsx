import { divIcon, latLngBounds, type LatLngTuple } from 'leaflet';
import { memo, useEffect, useMemo, useState } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { COLORINGS, heading, segments, type Coloring } from '../export/layout';
import type { StoredSample } from '../storage/db';
import { useSettings } from './store';
import { palette } from './theme';
import { SegmentedControl } from './ui';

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

const MODES = [
  { value: 'pedals', label: 'Pedais' },
  { value: 'speed', label: 'Velocidade' },
  { value: 'force', label: 'Força G' },
] as const;

/** Forma além da cor para os dois sentidos dos pedais. */
const MARKS: Partial<Record<string, string>> = { travagem: '▼ ', aceleração: '▲ ' };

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
  // contorno na cor do fundo por baixo de todo o traçado, para se ler sobre qualquer mosaico
  const casing = useMemo(() => segments(samples, () => 'bg'), [samples]);
  const c = palette();
  const positions = (points: [number, number][]) => points.map((p): LatLngTuple => [p[0], p[1]]);
  return (
    <>
      {casing.map((l, i) => (
        <Polyline key={`casing-${theme}-${i}`} positions={positions(l.points)} pathOptions={{ color: c.bg, weight: 11 }} interactive={false} />
      ))}
      {lines.map((l, i) => (
        <Polyline
          key={`${mode}-${theme}-${i}`}
          positions={positions(l.points)}
          // a travagem é mais grossa: distingue-se sem depender da cor
          pathOptions={{ color: c[l.token], weight: l.token === 'brake' ? 9 : 6 }}
        />
      ))}
    </>
  );
});

/** O Leaflet só reage à janela: aqui também quando muda o tamanho da caixa. */
function FollowSize() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

export function RouteMap({
  samples,
  cursor,
  className = 'h-64',
}: {
  samples: StoredSample[];
  cursor: number | null;
  /** altura do mapa */
  className?: string;
}) {
  const [mode, setMode] = useState<Coloring>('pedals');
  const { theme } = useSettings();
  const points = useMemo(
    () => samples.filter((s) => s.lat !== null).map((s): LatLngTuple => [s.lat!, s.lon!]),
    [samples],
  );

  if (points.length < 2) return <p className="border-y border-line py-4 text-center text-sm text-muted">Sem posições GPS nesta viagem.</p>;

  const c = palette();
  const car = cursor === null ? null : samples[cursor];

  return (
    <section aria-label="Mapa do percurso" className="flex flex-col gap-2">
      <MapContainer
        bounds={latLngBounds(points).pad(0.1)}
        preferCanvas
        // a roda do rato percorre a página em vez de ampliar o mapa
        scrollWheelZoom={false}
        className={`z-0 w-full rounded-ui border border-line ${className}`}
      >
        {/* crossOrigin evita respostas opacas, que esgotam a quota da cache offline. */}
        <TileLayer key={theme} {...tiles(theme === 'night')} crossOrigin="anonymous" />
        <FollowSize />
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
      <ul aria-label="Legenda" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {COLORINGS[mode].legend.map(([token, text]) => (
          <li key={text} className="flex items-center gap-1">
            <span className={`w-4 rounded ${token === 'brake' ? 'h-2' : 'h-1'}`} style={{ background: `var(--color-${token})` }} />
            {MARKS[text]}
            {text}
          </li>
        ))}
      </ul>
      <SegmentedControl label="Cor do traçado" options={MODES} value={mode} onChange={setMode} />
    </section>
  );
}
