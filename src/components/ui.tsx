import { X } from 'lucide-react';
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

const VARIANTS = {
  primary: 'bg-accent text-onaccent',
  danger: 'bg-danger text-onaccent',
  outline: 'border-2 border-line bg-panel text-ink',
  stop: 'border-2 border-danger text-danger',
};

/** Alvo tátil com pelo menos 48 px, resposta visual e vibração imediatas. */
export function Button({
  variant = 'outline',
  className = '',
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS }) {
  return (
    <button
      type="button"
      {...props}
      onClick={(e) => {
        navigator.vibrate?.(15);
        onClick?.(e);
      }}
      className={`flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-2xl px-3 font-semibold transition-transform active:scale-95 ${VARIANTS[variant]} ${className}`}
    />
  );
}

/** Painel sobreposto para o que não cabe no cockpit (histórico de tentativas, definições). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="m-auto max-h-[92dvh] w-[min(36rem,94vw)] overflow-y-auto rounded-2xl border-2 border-line bg-bg p-4 text-ink backdrop:bg-black/70"
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Button aria-label="Fechar" onClick={() => ref.current?.close()}>
          <X />
        </Button>
      </header>
      {children}
    </dialog>
  );
}
