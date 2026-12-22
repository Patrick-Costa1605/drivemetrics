import { VEHICLE_PROFILES, type VehicleProfileId } from '../sensors/simulator';

export interface Settings {
  theme: 'day' | 'night';
  muted: boolean;
  /** limite do alerta sonoro de força lateral, g */
  lateralAlertG: number;
  /** limite do alerta sonoro de travagem, g */
  brakeAlertG: number;
  simProfile: VehicleProfileId;
}

const KEY = 'drivemetrics.settings';
const DEFAULTS: Settings = { theme: 'night', muted: false, lateralAlertG: 0.45, brakeAlertG: 0.5, simProfile: 'hothatch' };

const threshold = (v: unknown) => typeof v === 'number' && v >= 0.2 && v <= 1;

/** o que é aceite de cada campo guardado; o resto volta ao valor de origem */
const VALID: { [K in keyof Settings]: (v: unknown) => boolean } = {
  theme: (v) => v === 'day' || v === 'night',
  muted: (v) => typeof v === 'boolean',
  lateralAlertG: threshold,
  brakeAlertG: threshold,
  simProfile: (v) => typeof v === 'string' && Object.hasOwn(VEHICLE_PROFILES, v),
};

function load(): Settings {
  try {
    const saved = Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {});
    const valid = saved.filter(([k, v]) => Object.hasOwn(VALID, k) && VALID[k as keyof Settings](v));
    return { ...DEFAULTS, ...Object.fromEntries(valid) };
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const listeners = new Set<() => void>();
const apply = () => {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = current.theme;
};
apply();

/** Devolve sempre o mesmo objeto até haver alterações (serve para useSyncExternalStore). */
export const getSettings = () => current;

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // modo privado: fica só em memória
  }
  apply();
  listeners.forEach((fn) => fn());
}

export function subscribeSettings(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
