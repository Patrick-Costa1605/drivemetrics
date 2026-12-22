import { FlaskConical, Unplug } from 'lucide-react';
import { controller } from '../app/controller';
import { updateSettings } from '../app/settings';
import { VEHICLE_PROFILES, type VehicleProfileId } from '../sensors/simulator';
import { disconnectSensors, toggleSimulator } from './actions';
import { gee } from './format';
import { useSettings, useVersion } from './store';
import { Button, Select, Sheet } from './ui';

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  useVersion();
  const settings = useSettings();
  const c = controller;
  const sim = c.mode === 'simulator';

  return (
    <Sheet title="Definições" onClose={onClose}>
      <div className="flex flex-col gap-5">
        <Group title="Simulador">
          <Button aria-label="Modo Simulador" aria-pressed={sim} variant={sim ? 'warn' : 'secondary'} onClick={() => void toggleSimulator()}>
            <FlaskConical size={20} /> {sim ? 'Desligar o simulador' : 'Ligar o simulador'}
          </Button>
          <Select label="Perfil de veículo do simulador" value={settings.simProfile} onChange={(e) => c.setSimProfile(e.target.value as VehicleProfileId)}>
            {Object.entries(VEHICLE_PROFILES).map(([id, p]) => (
              <option key={id} value={id}>
                {p.label}
              </option>
            ))}
          </Select>
        </Group>

        <Group title="Alertas sonoros de força G">
          <Threshold label="Força lateral" value={settings.lateralAlertG} onChange={(v) => updateSettings({ lateralAlertG: v })} />
          <Threshold label="Travagem" value={settings.brakeAlertG} onChange={(v) => updateSettings({ brakeAlertG: v })} />
          <p className="text-sm text-muted">O som sobe de intensidade acima do limite. O botão do altifalante silencia tudo.</p>
        </Group>

        {c.mode === 'device' && (
          <Button onClick={() => void disconnectSensors()}>
            <Unplug size={20} /> Desligar sensores
          </Button>
        )}

        <Group title="Ajuda">
          <ol className="list-decimal pl-5 text-base text-muted">
            <li>Prende o telemóvel num suporte firme.</li>
            <li>Com o carro parado, liga os sensores e calibra.</li>
            <li>Arranca: a frente alinha-se sozinha com o GPS. Se mexeres no suporte, calibra de novo.</li>
          </ol>
          <p className="text-sm text-muted">Não mexas no telemóvel a conduzir. O ecrã tem de ficar ligado e a app à frente.</p>
        </Group>
      </div>
    </Sheet>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="border-b border-line pb-1 text-base font-bold">{title}</h3>
      {children}
    </section>
  );
}

function Threshold({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex flex-col">
      <span className="flex justify-between">
        {label}
        <b>{gee(value)}</b>
      </span>
      <input type="range" min={0.2} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-12 w-full" />
    </label>
  );
}
