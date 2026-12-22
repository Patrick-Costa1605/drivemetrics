/** Tokens de cor (presentes e legíveis nos dois temas) e formatação pt-PT. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dayLabel, km, num, signed, stageTime } from '../src/components/format';
import { TOKENS } from '../src/components/tokens';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const block = (selector: string) => {
  const start = css.indexOf(selector);
  return Object.fromEntries([...css.slice(start, css.indexOf('\n}', start)).matchAll(/--color-([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
};
const themes = { night: block('@theme static'), day: block(":root[data-theme='day'] {") };

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('tokens de cor', () => {
  it.each(Object.entries(themes))('%s define todos os tokens do canvas', (_, colours) => {
    expect(TOKENS.filter((t) => !colours[t])).toEqual([]);
  });

  it('texto de dia com contraste >= 7:1', () => {
    const c = themes.day;
    for (const token of ['ink', 'muted', 'accent', 'ok', 'warn', 'danger', 'brake', 'accel']) {
      for (const ground of ['bg', 'panel']) expect(contrast(c[token], c[ground]), `${token} em ${ground}`).toBeGreaterThanOrEqual(7);
    }
    expect(contrast(c['fill-ink'], c.fill)).toBeGreaterThanOrEqual(7);
  });

  it.each(Object.entries(themes))('%s: contorno dos controlos >= 3:1', (_, c) => {
    for (const ground of ['bg', 'panel']) expect(contrast(c['line-strong'], c[ground])).toBeGreaterThanOrEqual(3);
  });
});

describe('formatação', () => {
  it('usa vírgula e não escreve zero negativo', () => {
    expect(num(6.923, 2)).toBe('6,92');
    expect(num(-0.001, 2)).toBe('0,00');
    expect(num(-2, 0)).toBe('−2');
    expect(signed(1.18)).toBe('+1,18');
    expect(signed(-0.04)).toBe('−0,04');
    expect(km(9300)).toBe('9,30 km');
    expect(km(14_200)).toBe('14,2 km');
  });

  it('o tempo de troço nunca mostra 60 segundos', () => {
    expect(stageTime(59.96)).toBe('1:00,0');
    expect(stageTime(119.99)).toBe('2:00,0');
    expect(stageTime(252.3)).toBe('4:12,3');
    expect(stageTime(5)).toBe('0:05,0');
  });

  it('agrupa por dia', () => {
    const now = new Date(2026, 11, 22, 10).getTime();
    expect(dayLabel(new Date(2026, 11, 22, 0, 5).getTime(), now)).toBe('Hoje');
    expect(dayLabel(new Date(2026, 11, 21, 23, 59).getTime(), now)).toBe('Ontem');
  });
});
