import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

const EXPIRES_MS = 3000;

/** Dois toques para apagar: o primeiro pede confirmação, que caduca ao fim de 3 s. */
export function DeleteButton({ onConfirm }: { onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), EXPIRES_MS);
    return () => clearTimeout(timer);
  }, [asking]);

  return (
    <button
      type="button"
      onClick={() => {
        navigator.vibrate?.(15);
        if (asking) onConfirm();
        setAsking(!asking);
      }}
      onBlur={() => setAsking(false)}
      aria-label={asking ? 'Confirmar eliminação' : 'Apagar'}
      className={`flex min-h-12 min-w-12 shrink-0 items-center justify-center gap-1 rounded-ui border-2 text-sm font-bold active:scale-[.98] ${asking ? 'border-danger px-3 text-danger' : 'border-transparent text-muted'}`}
    >
      <Trash2 aria-hidden size={20} /> {asking && 'Apagar?'}
    </button>
  );
}
