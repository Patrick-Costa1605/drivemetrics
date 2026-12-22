import { Circle, Crosshair, Square } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { controller } from '../../app/controller';
import { askConfirm } from '../confirm';
import { HoldButton } from '../HoldButton';
import { Button } from '../ui';

async function startRecording() {
  const c = controller;
  if (!c.engine.state.calibrated) {
    const ok = await askConfirm({
      title: 'Gravar sem calibrar?',
      message: 'Sem calibração não há forças G fiáveis nem score de suavidade.',
      confirmLabel: 'Gravar na mesma',
    });
    if (!ok) return;
  }
  await c.startRecording();
}

export function Actions() {
  const c = controller;
  const { calibrated } = c.engine.state;
  const recording = c.recording;
  const start = useRef<HTMLButtonElement>(null);
  /** parou por teclado ou leitor de ecrã: o foco passa para o botão que substitui o de parar */
  const refocus = useRef(false);
  useEffect(() => {
    if (recording || !refocus.current) return;
    refocus.current = false;
    start.current?.focus();
  }, [recording]);
  return (
    <div data-actions className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 landscape:col-start-1 desk:col-span-2 desk:w-full desk:max-w-md desk:justify-self-center">
      {/* um só primário: o passo que falta */}
      <Button size="lg" variant={!calibrated && !recording ? 'primary' : 'secondary'} className="!text-base" onClick={() => c.calibrate()}>
        <Crosshair size={20} /> Calibrar
      </Button>
      {recording ? (
        <HoldButton confirmTitle="Parar a gravação?" onConfirm={(assisted) => {
            refocus.current = assisted;
            void c.stopRecording();
          }} className="whitespace-nowrap !px-2 !text-base">
          <Square fill="currentColor" size={20} /> Manter para parar
        </HoldButton>
      ) : (
        <Button
          ref={start}
          // um Enter que ficou premido não recomeça a gravação
          onKeyDown={(e) => e.repeat && e.preventDefault()}
          size="lg" variant={calibrated ? 'primary' : 'secondary'} className="whitespace-nowrap !px-2 !text-base" onClick={() => void startRecording()}>
          <Circle fill="currentColor" size={18} /> Iniciar gravação
        </Button>
      )}
    </div>
  );
}
