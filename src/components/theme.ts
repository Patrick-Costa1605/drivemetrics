import { subscribeSettings } from '../app/settings';

const TOKENS = [
  'bg', 'panel', 'line', 'ink', 'muted', 'accent', 'onaccent', 'ok', 'warn', 'danger', 'brake', 'accel', 'neutral',
  's1', 's2', 's3', 's4', 'f1', 'f2', 'f3', 'f4',
] as const;

export type ColorToken = (typeof TOKENS)[number];
export type Palette = Record<ColorToken, string>;

let cache: Palette | null = null;

/** Cores do tema atual para canvas e Leaflet, lidas das variáveis CSS (em cache até mudar o tema). */
export function palette(): Palette {
  if (cache) return cache;
  const style = getComputedStyle(document.documentElement);
  return (cache = Object.fromEntries(TOKENS.map((t) => [t, style.getPropertyValue(`--color-${t}`).trim()])) as Palette);
}

const syncBrowserChrome = () =>
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palette().bg);

subscribeSettings(() => {
  cache = null;
  syncBrowserChrome();
});
syncBrowserChrome();
