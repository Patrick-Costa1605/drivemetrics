import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Button } from './ui';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** a ação destrói ou perde dados */
  danger?: boolean;
}

let pending: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof pending) => {
  pending = next;
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Pergunta antes de agir; resolve `false` se o utilizador cancelar, fechar ou surgir outra pergunta. */
export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => set({ ...options, resolve }));
}

/** Montado uma vez, na App. */
export function ConfirmHost() {
  const request = useSyncExternalStore(subscribe, () => pending);
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!request) return;
    if (!ref.current?.open) ref.current?.showModal();
    // o `autoFocus` do React corre antes do showModal e não tem efeito
    cancel.current?.focus();
  }, [request]);
  if (!request) return null;
  const answer = (ok: boolean) => {
    set(null);
    request.resolve(ok);
  };
  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-label={request.title}
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
      onClose={() => answer(false)}
      className="m-auto max-h-[92dvh] w-[min(24rem,92vw)] animate-rise overflow-y-auto rounded-ui border border-line-strong bg-bg p-4 text-ink backdrop:bg-black/70"
    >
      <h2 className="text-lg font-bold">{request.title}</h2>
      {request.message && <p className="mt-2 text-base text-muted">{request.message}</p>}
      <div className="mt-4 flex flex-col gap-2">
        <Button size="lg" variant={request.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
          {request.confirmLabel}
        </Button>
        {/* foco inicial no cancelar: um Enter distraído não apaga nada */}
        <Button ref={cancel} size="lg" onClick={() => answer(false)}>
          {request.cancelLabel ?? 'Cancelar'}
        </Button>
      </div>
    </dialog>
  );
}
