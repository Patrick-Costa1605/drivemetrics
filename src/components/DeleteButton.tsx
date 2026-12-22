import { Trash2 } from 'lucide-react';
import { useState } from 'react';

/** Dois toques para apagar: o primeiro pede confirmação. */
export function DeleteButton({ onConfirm }: { onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      onClick={() => (asking ? onConfirm() : setAsking(true))}
      onBlur={() => setAsking(false)}
      aria-label={asking ? 'Confirmar eliminação' : 'Apagar'}
      className={`flex shrink-0 items-center gap-1 min-h-12 min-w-12 justify-center rounded-lg text-sm ${asking ? 'text-danger' : 'text-muted'}`}
    >
      <Trash2 size={18} /> {asking && 'Apagar?'}
    </button>
  );
}
