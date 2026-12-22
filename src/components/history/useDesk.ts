import { useSyncExternalStore } from 'react';

/** O mesmo critério da variante CSS `desk:`: há largura para lista e detalhe lado a lado. */
const QUERY = '(min-width: 1024px) and (min-height: 501px)';

const subscribe = (fn: () => void) => {
  const media = matchMedia(QUERY);
  media.addEventListener('change', fn);
  return () => media.removeEventListener('change', fn);
};

export const useDesk = () => useSyncExternalStore(subscribe, () => matchMedia(QUERY).matches);
