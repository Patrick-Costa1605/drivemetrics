import { useLayoutEffect, useState } from 'react';
import { useTab } from './nav';

/** Folga entre o aviso e as ações do ecrã. */
const GAP = 14;

/**
 * Aviso passageiro, à largura do texto, por cima das ações do ecrã (`data-actions`) para nunca
 * as tapar, nem ao estado e ao SIM da barra de topo.
 */
export function Toast({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  const tab = useTab();
  const [box, setBox] = useState<{ left: number; width: number; bottom: number } | null>(null);

  useLayoutEffect(() => {
    if (!message) return;
    const place = () => {
      const actions = document.querySelector('main [data-actions]')?.getBoundingClientRect();
      const area = actions ?? document.getElementById('main')!.getBoundingClientRect();
      setBox({ left: area.left, width: area.width, bottom: innerHeight - (actions ? area.top : area.bottom) + GAP });
    };
    place();
    addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, [message, tab]);

  return (
    <div role="status" className="pointer-events-none fixed z-[1000] flex justify-center" style={box ?? undefined}>
      {message && box && (
        <button
          type="button"
          aria-label={`${message} Fechar aviso`}
          onClick={onDismiss}
          className="pointer-events-auto min-h-12 max-w-full animate-rise rounded-ui border border-line-strong bg-panel px-4 py-2 text-center text-sm font-bold text-ink"
        >
          {message}
        </button>
      )}
    </div>
  );
}
