import { useSyncExternalStore } from 'react';

export type Tab = 'cockpit' | 'drag' | 'stage' | 'history';

let current: Tab = 'cockpit';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Muda de separador a partir de qualquer ecrã (p. ex. a ação de um estado vazio). */
export function goTo(tab: Tab) {
  current = tab;
  listeners.forEach((fn) => fn());
}

export const useTab = () => useSyncExternalStore(subscribe, () => current);
