/* Formatação pt-PT: vírgula decimal em toda a app (e no cartão PNG). Puro, sem DOM nem React. */

/** Número com casas fixas, vírgula decimal e sinal menos tipográfico (nunca "−0,00"). */
export function num(value: number, digits = 0) {
  const text = Math.abs(value).toFixed(digits);
  return `${value < 0 && Number(text) !== 0 ? '−' : ''}${text.replace('.', ',')}`;
}

/** Com sinal sempre visível: "+1,18", "−0,04". Zero leva "−" (não é mais lento). */
export function signed(value: number, digits = 2) {
  return `${value <= 0 ? '−' : '+'}${Math.abs(value).toFixed(digits).replace('.', ',')}`;
}

export const kmh = (ms: number) => Math.round(ms * 3.6);
export const km = (m: number) => `${num(m / 1000, m < 10_000 ? 2 : 1)} km`;
export const metres = (m: number, digits = 1) => `${num(m, digits)} m`;
export const gee = (g: number) => `${num(g, 2)} g`;
export const seconds = (s: number | null | undefined, digits = 2) => (s === null || s === undefined ? '—' : `${num(s, digits)} s`);
export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

export const duration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** Tempo de troço "m:ss,d". Arredonda antes de separar os minutos: nunca dá "0:60,0". */
export function stageTime(s: number) {
  const tenths = Math.max(0, Math.round(s * 10));
  return `${Math.floor(tenths / 600)}:${num((tenths % 600) / 10, 1).padStart(4, '0')}`;
}

export const dateTime = (t: number) =>
  new Date(t).toLocaleString('pt-PT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
export const timeOfDay = (t: number) => new Date(t).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

/** Cabeçalho de grupo: "Hoje", "Ontem", "18 dez" (com ano se não for o atual). */
export function dayLabel(t: number, now = Date.now()) {
  const date = new Date(t);
  const today = new Date(now);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(date)) / 86_400_000);
  if (days === 0) return 'Hoje';
  if (days === 1) return 'Ontem';
  return date.toLocaleDateString('pt-PT', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}
