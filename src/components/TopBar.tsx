import { FlaskConical, Moon, SlidersHorizontal, Sun, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { controller } from '../app/controller';
import { updateSettings } from '../app/settings';
import { VEHICLE_PROFILES, type VehicleProfileId } from '../sensors/simulator';
import { Live } from './Live';
import { useSettings, useVersion } from './store';
import { Button, Sheet } from './ui';

export function TopBar() {
  useVersion();
  const settings = useSettings();
  const c = controller;
  const s = c.engine.state;
  const sim = c.mode === 'simulator';
  const [open, setOpen] = useState(false);
  const warning = s.error ?? c.recorder.error;
  const night = settings.theme === 'night';
  const [, setExpired] = useState(0);

  // Os avisos são passageiros; com os sensores desligados ficam, porque explicam porquê.
  useEffect(() => {
    if (!c.notice || c.mode === 'off') return;
    const id = setTimeout(() => {
      c.notice = null;
      setExpired((n) => n + 1);
    }, 6000);
    return () => clearTimeout(id);
  }, [c, c.notice, c.mode]);

  return (
    <header className="flex flex-col gap-1 short:flex-row short:items-center short:gap-3">
      <div className="flex items-center gap-1.5 short:contents">
        <div className="flex min-w-0 flex-1 flex-wrap gap-x-2 text-xs leading-tight text-muted short:order-1 short:flex-none short:flex-col">
          <Status ok={c.mode !== 'off' && s.gpsFresh}>
            <Live read={() => (c.engine.state.gpsFresh ? `GPS ±${Math.round(c.engine.state.gpsAccuracy ?? 0)} m` : 'Sem GPS')} />
          </Status>
          <Status ok={s.calibrated}>{s.calibrated ? 'Calibrado' : 'Por calibrar'}</Status>
        </div>
        <div className="flex gap-1.5 short:order-3">
          <Button
            aria-label={settings.muted ? 'Ligar som' : 'Silenciar'}
            aria-pressed={settings.muted}
            onClick={() => {
              c.synth.unlock();
              updateSettings({ muted: !settings.muted });
            }}
          >
            {settings.muted ? <VolumeX size={22} /> : <Volume2 size={22} />}
          </Button>
          <Button aria-label={night ? 'Mudar para tema de dia' : 'Mudar para tema de noite'} onClick={() => updateSettings({ theme: night ? 'day' : 'night' })}>
            {night ? <Sun size={22} /> : <Moon size={22} />}
          </Button>
          <Button aria-label="Definições" onClick={() => setOpen(true)}>
            <SlidersHorizontal size={22} />
          </Button>
          <Button aria-label="Modo Simulador" aria-pressed={sim} className={sim ? 'border-warn text-warn' : ''} onClick={() => void c.toggleSimulator()}>
            <FlaskConical size={22} />
            <span className="text-xs">SIM</span>
          </Button>
        </div>
      </div>

      <div className="flex h-12 min-w-0 items-center gap-2 short:order-2 short:flex-1">
        {sim && (
          <>
            <select
              aria-label="Perfil de veículo do simulador"
              value={settings.simProfile}
              onChange={(e) => c.setSimProfile(e.target.value as VehicleProfileId)}
              className="h-12 min-w-0 max-w-48 rounded-xl border-2 border-warn bg-panel px-1 text-sm text-ink"
            >
              {Object.entries(VEHICLE_PROFILES).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.label}
                </option>
              ))}
            </select>
            <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-line leading-none">
              <span className="text-[10px] text-muted">Mud.</span>
              <b className="text-lg tabular-nums">
                <Live read={() => String(c.simulator?.gear || (settings.simProfile === 'ev' ? 'D' : 'N'))} />
              </b>
            </span>
          </>
        )}
        <p role="status" className={`line-clamp-2 min-w-0 flex-1 text-xs ${warning ? 'text-danger' : 'text-muted'}`}>
          {warning ?? c.notice}
        </p>
      </div>

      {open && (
        <Sheet title="Definições" onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-4">
            <Threshold label="Alerta de força lateral" value={settings.lateralAlertG} onChange={(v) => updateSettings({ lateralAlertG: v })} />
            <Threshold label="Alerta de travagem" value={settings.brakeAlertG} onChange={(v) => updateSettings({ brakeAlertG: v })} />
            <p className="text-sm text-muted">O alerta sonoro sobe de intensidade acima do limite. O botão do altifalante silencia tudo.</p>
          </div>
        </Sheet>
      )}
    </header>
  );
}

function Status({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1 whitespace-nowrap">
      <span aria-hidden className={ok ? 'text-ok' : 'text-warn'}>
        {ok ? '●' : '○'}
      </span>
      {children}
    </span>
  );
}

function Threshold({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex justify-between">
        {label}
        <b className="tabular-nums">{value.toFixed(2)} g</b>
      </span>
      <input type="range" min={0.2} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-12 w-full" />
    </label>
  );
}
