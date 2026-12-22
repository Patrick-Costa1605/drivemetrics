import { ChevronRight, X } from 'lucide-react';
import { useEffect, useId, useRef, type ComponentPropsWithRef, type ReactNode, type SelectHTMLAttributes } from 'react';

const BASE =
  'flex min-h-12 min-w-12 select-none items-center justify-center gap-2 rounded-ui font-bold transition-transform duration-75 enabled:active:scale-[.98]';

const secondary = 'border border-line-strong text-ink';
const danger = 'border-2 border-danger text-danger';

export const VARIANTS = {
  primary: 'border-2 border-fill-line bg-fill text-fill-ink',
  secondary,
  danger,
  warn: 'border-2 border-warn text-warn',
  quiet: 'border border-transparent text-ink',
  /** nomes antigos */
  outline: secondary,
  stop: danger,
};

const SIZES = {
  md: 'px-3 text-base',
  lg: 'min-h-14 px-4 text-lg',
};

export type ButtonVariant = keyof typeof VARIANTS;
export type ButtonSize = keyof typeof SIZES;

export const buttonClass = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className = '') =>
  `${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`;

type ButtonProps = ComponentPropsWithRef<'button'> & { variant?: ButtonVariant; size?: ButtonSize };

/** Alvo tátil com pelo menos 48 px, resposta visual e vibração imediatas. */
export function Button({ variant, size, className, onClick, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      onClick={(e) => {
        navigator.vibrate?.(15);
        onClick?.(e);
      }}
      className={buttonClass(variant, size, className)}
    />
  );
}

/** Botão só com ícone, 48×48. O rótulo é obrigatório. */
export function IconButton({
  label,
  variant = 'quiet',
  className = '',
  ...props
}: Omit<ButtonProps, 'aria-label' | 'size'> & { label: string }) {
  return <Button aria-label={label} title={label} {...props} variant={variant} className={`size-12 shrink-0 !px-0 ${className}`} />;
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`rounded-ui border border-line bg-panel p-3 ${className}`}>{children}</div>;
}

const COLUMNS = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' };

/** Faixa de canais: réguas de 1 px em vez de caixas. Os filhos são `Stat`. */
export function StatGrid({ columns = 3, className = '', children }: { columns?: keyof typeof COLUMNS; className?: string; children: ReactNode }) {
  return <dl className={`grid gap-px border-y border-line bg-line ${COLUMNS[columns]} ${className}`}>{children}</dl>;
}

const STAT_SIZES = { sm: 'text-lg', md: 'text-2xl short:text-xl', lg: 'text-4xl short:text-3xl' };
const TONES = { ink: 'text-ink', accel: 'text-accel', brake: 'text-brake', warn: 'text-warn', muted: 'text-muted' };

/** Rótulo pequeno, número grande. `value` pode ser um `<Live />`. Só dentro de `StatGrid`. */
export function Stat({
  label,
  value,
  unit,
  size = 'md',
  tone = 'ink',
  className = '',
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: string;
  size?: keyof typeof STAT_SIZES;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  return (
    <div className={`min-w-0 bg-bg px-2 py-1.5 ${className}`}>
      <dt className="truncate text-sm text-muted">{label}</dt>
      <dd className={`whitespace-nowrap font-bold leading-tight ${STAT_SIZES[size]} ${TONES[tone]}`}>
        {value}
        {unit && <span className="ml-1 text-sm text-muted">{unit}</span>}
      </dd>
    </div>
  );
}

/** `<select>` nativo com rótulo, 48 px. */
export function Select({
  label,
  hideLabel,
  className = '',
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hideLabel?: boolean }) {
  const id = useId();
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-sm text-muted'}>
        {label}
      </label>
      <select id={id} {...props} className="h-12 w-full min-w-0 rounded-ui border border-line-strong bg-panel px-2 text-base text-ink">
        {children}
      </select>
    </div>
  );
}

/** Escolha única entre 2 a 4 opções. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`flex shrink-0 gap-px overflow-hidden rounded-ui border border-line-strong bg-line-strong ${className}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => {
            navigator.vibrate?.(15);
            onChange(o.value);
          }}
          className={`min-h-12 min-w-12 flex-1 px-2 text-sm font-bold ${o.value === value ? 'bg-fill text-fill-ink' : 'bg-bg text-muted'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Linha de lista de 72 px. `action` fica fora da zona clicável (não há botões dentro de botões). */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  action,
  onClick,
  disabled,
  selected,
  className = '',
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  action?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  selected?: boolean;
  className?: string;
}) {
  const body = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block text-base font-bold">{title}</span>
        {subtitle && <span className="block text-sm text-muted">{subtitle}</span>}
      </span>
      {trailing}
      {onClick && !trailing && <ChevronRight aria-hidden className="shrink-0 text-muted" />}
    </>
  );
  const layout = 'flex min-h-18 min-w-0 flex-1 items-center gap-3 py-2 text-left';
  return (
    <div className={`flex items-center gap-2 border-b border-line px-1 ${selected ? 'bg-panel' : ''} ${className}`}>
      {onClick ? (
        <button type="button" disabled={disabled} aria-current={selected || undefined} onClick={onClick} className={`${layout} enabled:active:scale-[.99]`}>
          {body}
        </button>
      ) : (
        <div className={layout}>{body}</div>
      )}
      {action}
    </div>
  );
}

/** Ecrã ou lista vazia: uma frase e uma ação. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
      {icon && (
        <span aria-hidden className="text-muted">
          {icon}
        </span>
      )}
      <h2 className="text-xl font-bold">{title}</h2>
      {children && <p className="max-w-sm text-base text-muted">{children}</p>}
      {action}
    </div>
  );
}

/** Barra segmentada estática de 0 a 1. O valor tem de aparecer também em texto, ao lado. */
export function SegBar({ value, segments = 20, className = 'h-2' }: { value: number; segments?: number; className?: string }) {
  return (
    <div aria-hidden className={`w-full bg-line ${className}`} style={segmentMask(segments)}>
      <div className="h-full origin-left bg-accent" style={{ transform: `scaleX(${Math.max(0, Math.min(1, value))})` }} />
    </div>
  );
}

export function segmentMask(segments: number) {
  const step = 100 / segments;
  const mask = `repeating-linear-gradient(90deg, black 0 calc(${step}% - 2px), transparent calc(${step}% - 2px) ${step}%)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/** Painel sobreposto para o que não cabe no cockpit. Em baixo no telemóvel, ao centro no resto. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // o conteúdo ocupa o diálogo todo: um clique no próprio <dialog> é no fundo
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      aria-label={title}
      className="mx-auto mb-0 mt-auto max-h-[92dvh] w-full max-w-xl animate-rise overflow-y-auto overscroll-contain rounded-t-ui border border-line-strong bg-bg p-0 text-ink backdrop:bg-black/70 short:m-auto short:w-[min(36rem,94vw)] short:rounded-ui desk:m-auto desk:rounded-ui"
    >
      <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <header className="sticky top-0 z-10 mb-2 flex items-center justify-between gap-2 bg-bg pt-2">
          <h2 className="text-lg font-bold">{title}</h2>
          <IconButton label="Fechar" onClick={() => ref.current?.close()}>
            <X />
          </IconButton>
        </header>
        {children}
      </div>
    </dialog>
  );
}
