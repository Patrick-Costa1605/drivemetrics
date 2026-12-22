import { useRef, useState, type ReactNode, type Ref } from 'react';
import { askConfirm } from './confirm';
import { useFrame } from './loop';
import { buttonClass, type ButtonSize, type ButtonVariant } from './ui';

/** O toque que acabou a ação não pode ativar o que entretanto ocupou o lugar do botão. */
function swallowNextClick() {
  const off = () => {
    clearTimeout(timer);
    removeEventListener('click', stop, true);
    removeEventListener('pointerdown', off, true);
    removeEventListener('keydown', off, true);
  };
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    off();
  };
  const timer = setTimeout(off, 500);
  addEventListener('click', stop, true);
  // um novo gesto é intencional: deixa de se engolir
  addEventListener('pointerdown', off, true);
  addEventListener('keydown', off, true);
}

/**
 * Atua ao largar, depois de premido `holdMs` (toque, rato, Enter ou Espaço), com o progresso à vista.
 * Qualquer ativação mais curta (incluindo a de um leitor de ecrã) abre uma confirmação.
 * Deslizar para fora aborta.
 */
export function HoldButton({
  onConfirm,
  children,
  confirmTitle,
  holdMs = 1000,
  variant = 'danger',
  size = 'lg',
  className = '',
  disabled,
  ref,
}: {
  /** `assisted`: veio do teclado ou de um leitor de ecrã, o foco deve seguir a ação */
  onConfirm: (assisted: boolean) => void;
  children: ReactNode;
  /** pergunta para quem ativa sem manter premido, p. ex. "Parar a gravação?" */
  confirmTitle: string;
  holdMs?: number;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const fill = useRef<HTMLSpanElement>(null);
  const since = useRef<number | null>(null);
  const [ready, setReady] = useState(false);

  const paint = (value: number) => {
    if (fill.current) fill.current.style.transform = `scaleX(${value})`;
  };
  const start = () => {
    if (disabled || since.current !== null) return;
    since.current = performance.now();
    navigator.vibrate?.(15);
  };
  const cancel = () => {
    since.current = null;
    setReady(false);
    paint(0);
  };
  const ask = (assisted: boolean) =>
    void askConfirm({ title: confirmTitle, confirmLabel: 'Confirmar', danger: true }).then((ok) => ok && onConfirm(assisted));
  /** true se o botão ficou premido o suficiente */
  const release = () => {
    const done = since.current !== null && performance.now() - since.current >= holdMs;
    cancel();
    return done;
  };
  const outside = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  useFrame(() => {
    if (since.current === null) return;
    const value = Math.min(1, (performance.now() - since.current) / holdMs);
    paint(value);
    if (value < 1 || ready) return;
    setReady(true);
    navigator.vibrate?.(60);
  });

  const hold = (key: string) => key === 'Enter' || key === ' ';

  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      title="Mantém premido e larga"
      onPointerDown={(e) => e.button === 0 && start()}
      // no toque o ponteiro fica capturado e não há `pointerleave`: mede-se a posição
      onPointerMove={(e) => since.current !== null && outside(e) && cancel()}
      onPointerUp={(e) => {
        if (outside(e)) return cancel();
        if (!release()) return; // o `click` que se segue pergunta
        swallowNextClick();
        onConfirm(false);
      }}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onBlur={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!hold(e.key)) return;
        e.preventDefault();
        if (!e.repeat) start();
      }}
      onKeyUp={(e) => {
        if (!hold(e.key)) return;
        e.preventDefault();
        if (since.current === null) return;
        if (release()) onConfirm(true);
        else ask(true);
      }}
      onClick={(e) => ask(e.detail === 0)}
      className={buttonClass(variant, size, `relative touch-none overflow-hidden [-webkit-touch-callout:none] ${className}`)}
    >
      <span ref={fill} aria-hidden className="absolute inset-0 origin-left bg-current opacity-25" style={{ transform: 'scaleX(0)' }} />
      <span className="relative flex items-center gap-2">{ready ? 'Larga para parar' : children}</span>
    </button>
  );
}
