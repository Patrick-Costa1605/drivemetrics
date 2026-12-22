export const kmh = (ms: number) => Math.round(ms * 3.6);
export const km = (m: number) => `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
export const gee = (g: number) => `${g.toFixed(2)} g`;
export const duration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
};
export const dateTime = (t: number) =>
  new Date(t).toLocaleString('pt-PT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
