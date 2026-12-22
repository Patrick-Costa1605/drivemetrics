import { RotateCw, TriangleAlert, Unplug } from 'lucide-react';
import { controller } from '../../app/controller';
import { disconnectSensors, retrySensors } from '../actions';
import { Button } from '../ui';

export function FailureCard({ message }: { message: string }) {
  const c = controller;
  // Durante uma gravação não se volta a ligar: perdia-se a calibração a meio da viagem.
  const canRetry = !c.recording;
  return (
    <div role="alert" className="animate-rise rounded-ui border-2 border-danger bg-panel p-3">
      <h2 className="flex items-center gap-2 text-lg font-bold text-danger">
        <TriangleAlert aria-hidden className="shrink-0" /> Falha nos sensores
      </h2>
      <p className="mt-1 text-base">{message}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {canRetry && (
          <Button variant="primary" size="lg" className="flex-auto whitespace-nowrap" onClick={retrySensors}>
            <RotateCw size={20} /> Tentar de novo
          </Button>
        )}
        <Button size="lg" className="flex-auto whitespace-nowrap" onClick={() => void disconnectSensors()}>
          <Unplug size={20} /> Desligar
        </Button>
      </div>
    </div>
  );
}
