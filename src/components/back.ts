import { useEffect, useRef } from 'react';

let pendingBack: number | undefined;

/**
 * Faz o "voltar" do Android/browser chamar `onBack` enquanto o componente estiver montado
 * (uma vista de cada vez, sem aninhar). O botão voltar da própria vista só precisa de desmontar.
 */
export function useBackClose(onBack: () => void) {
  const ref = useRef(onBack);
  useEffect(() => {
    ref.current = onBack;
  });
  useEffect(() => {
    // o StrictMode desmonta e volta a montar: reaproveita a entrada em vez de recuar
    if (pendingBack !== undefined) {
      clearTimeout(pendingBack);
      pendingBack = undefined;
    } else history.pushState({ dmView: true }, '');
    const pop = () => ref.current();
    addEventListener('popstate', pop);
    return () => {
      removeEventListener('popstate', pop);
      if (history.state?.dmView) {
        pendingBack = window.setTimeout(() => {
          pendingBack = undefined;
          history.back();
        });
      }
    };
  }, []);
}
