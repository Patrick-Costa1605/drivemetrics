import { FlaskConical, Radio } from 'lucide-react';
import { controller } from '../../app/controller';
import { toggleSimulator } from '../actions';
import { Button } from '../ui';
import { FailureCard } from './FailureCard';

const STEPS = [
  ['Ligar sensores', 'Autoriza o movimento e a localização'],
  ['Esperar pelo GPS', 'Funciona melhor ao ar livre'],
  ['Calibrar o suporte', 'Com o carro parado, cerca de 2 s'],
];

/** Sem sensores não há números para mostrar: só o que fazer a seguir. */
export function OffState() {
  const c = controller;
  const failure = c.engine.state.error ?? c.notice;
  const trySimulator = (
    <Button onClick={() => void toggleSimulator()}>
      <FlaskConical size={20} /> Experimentar sem carro
    </Button>
  );

  return (
    <div className="mx-auto flex h-full w-full max-w-md flex-col justify-center gap-4 short:max-w-none short:flex-row short:items-center short:gap-6 landscape:max-w-3xl landscape:flex-row landscape:items-center landscape:gap-8">
      <header className="flex flex-col items-center gap-2 text-center landscape:flex-1">
        <MountArt />
        <h1 className="text-balance text-2xl font-bold leading-tight">Prende o telemóvel ao suporte</h1>
        <p className="text-balance text-base text-muted">Firme e sem abanar. Depois são três passos.</p>
      </header>

      <div className="flex flex-col gap-3 landscape:flex-1">
        {failure ? (
          <>
            <FailureCard message={failure} />
            {trySimulator}
          </>
        ) : (
          <>
            <ol className="animate-rise border-t border-line">
              {STEPS.map(([title, detail], i) => (
                <li key={title} aria-current={i === 0 ? 'step' : undefined} className="flex items-center gap-3 border-b border-line py-2 short:py-1.5">
                  <span
                    aria-hidden
                    className={`flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-base font-bold ${i === 0 ? 'border-fill-line bg-fill text-fill-ink' : 'border-line-strong text-muted'}`}
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-base font-bold leading-tight">{title}</span>
                    <span className="block text-sm leading-snug text-muted">{detail}</span>
                  </span>
                </li>
              ))}
            </ol>
            {/* direto no onClick: o iOS só dá permissão dentro do toque */}
            <Button variant="primary" size="lg" onClick={() => void c.connectDevice()}>
              <Radio /> Ligar sensores
            </Button>
            {trySimulator}
          </>
        )}
      </div>
    </div>
  );
}

/** Telemóvel no suporte, só com tokens; desaparece quando a altura não chega. */
function MountArt() {
  return (
    <svg viewBox="0 0 120 92" aria-hidden className="mb-1 h-28 short:h-24 [@media(max-height:700px)_and_(orientation:portrait)]:hidden" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 66a48 48 0 0 1 92 0" className="stroke-line-strong" strokeWidth="2" strokeDasharray="2 7" />
      <rect x="42" y="12" width="36" height="66" rx="6" className="fill-panel stroke-accent" strokeWidth="3" />
      <path d="M60 58V34m-9 9 9-9 9 9M54 18h12" className="stroke-accent" strokeWidth="3" />
      <path d="M32 84h56M60 78v6" className="stroke-line-strong" strokeWidth="4" />
    </svg>
  );
}
