/** Tokens de cor que o canvas e o Leaflet podem ler. Cada um existe nos dois temas em index.css (há teste). */
export const TOKENS = [
  'bg', 'panel', 'line', 'line-strong', 'ink', 'muted', 'accent', 'onaccent', 'fill', 'fill-ink', 'fill-line',
  'ok', 'warn', 'danger', 'brake', 'accel', 'neutral', 's1', 's2', 's3', 's4', 'f1', 'f2', 'f3', 'f4',
] as const;

export type ColorToken = (typeof TOKENS)[number];
