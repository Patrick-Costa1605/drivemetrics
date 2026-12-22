import { Moon, SlidersHorizontal, Sun, TriangleAlert, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { controller } from '../app/controller';
import { updateSettings } from '../app/settings';
import { retrySensors } from './actions';
import { TRANSIENT_GPS_ERROR } from './cockpit/StatusStrip';
import { useTab } from './nav';
import { SettingsSheet } from './SettingsSheet';
import { StatusPill } from './StatusPill';
import { useSettings, useVersion } from './store';
import { Toast } from './Toast';
import { Button, IconButton } from './ui';

/** Confirmações do que correu bem: passam depressa. */
const SUCCESS = new Set(['Suporte calibrado.', 'Sessão guardada no histórico.']);

export function TopBar() {
  useVersion();
  const settings = useSettings();
  const tab = useTab();
  const c = controller;
  const sim = c.mode === 'simulator';
  const [open, setOpen] = useState(false);
  const night = settings.theme === 'night';
  const [, setExpired] = useState(0);

  // Dois canais: o erro fica enquanto durar; o aviso passa. Um nunca esconde o outro.
  // Com os sensores desligados, o aviso é a razão de não terem ligado: é um erro.
  // No Cockpit, a falha de sensores tem o seu próprio cartão.
  const failure = c.mode === 'off' && !!c.notice;
  const sensorError = tab === 'cockpit' ? null : (c.engine.state.error ?? (failure ? c.notice : null));
  const errors = [sensorError, c.recorder.error].filter((e): e is string => !!e);
  // Desligado, quem tenta de novo é o botão principal do ecrã; aqui só com os sensores ligados.
  const canRetry = (error: string) => c.mode === 'device' && !c.recording && error === c.engine.state.error && error !== TRANSIENT_GPS_ERROR;
  const notice = tab === 'cockpit' && c.mode === 'off' ? null : c.notice;
  const dismiss = () => {
    c.notice = null;
    setExpired((n) => n + 1);
  };

  // Os avisos são passageiros; com os sensores desligados ficam, porque explicam porquê.
  useEffect(() => {
    if (!c.notice || c.mode === 'off') return;
    const id = setTimeout(dismiss, SUCCESS.has(c.notice) ? 2500 : 6000);
    return () => clearTimeout(id);
  }, [c, c.notice, c.mode]);

  return (
    <header className="relative shrink-0">
      <div className="flex h-12 items-center gap-0.5">
        <div className="min-w-0 flex-1">
          <StatusPill />
        </div>
        {sim && (
          <button
            type="button"
            aria-label="Simulador ligado: abrir definições"
            onClick={() => setOpen(true)}
            className="flex size-12 shrink-0 items-center justify-center"
          >
            <span className="rounded-ui border-2 border-warn px-1.5 py-0.5 text-sm font-bold text-warn">SIM</span>
          </button>
        )}
        <IconButton
          label={settings.muted ? 'Ligar som' : 'Silenciar'}
          aria-pressed={settings.muted}
          onClick={() => {
            c.synth.unlock();
            updateSettings({ muted: !settings.muted });
          }}
        >
          {settings.muted ? <VolumeX size={22} /> : <Volume2 size={22} />}
        </IconButton>
        <IconButton label={night ? 'Mudar para tema de dia' : 'Mudar para tema de noite'} onClick={() => updateSettings({ theme: night ? 'day' : 'night' })}>
          {night ? <Sun size={22} /> : <Moon size={22} />}
        </IconButton>
        <IconButton label="Definições" onClick={() => setOpen(true)}>
          <SlidersHorizontal size={22} />
        </IconButton>
      </div>

      {errors.map((error) => (
        <div key={error} role="alert" className="mb-1 flex items-center gap-2 rounded-ui border-2 border-danger bg-panel py-1 pl-2 pr-1 text-danger">
          <TriangleAlert aria-hidden size={18} className="shrink-0" />
          <p className="line-clamp-2 min-w-0 flex-1 text-sm font-bold">{error}</p>
          {canRetry(error) && (
            <Button variant="danger" className="shrink-0 whitespace-nowrap !text-sm" onClick={retrySensors}>
              Tentar de novo
            </Button>
          )}
        </div>
      ))}

      <Toast message={failure ? null : notice} onDismiss={dismiss} />

      {open && <SettingsSheet onClose={() => setOpen(false)} />}
    </header>
  );
}
