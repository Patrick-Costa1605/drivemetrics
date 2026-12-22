import { controller } from '../app/controller';
import { Actions } from './cockpit/Actions';
import { FailureCard } from './cockpit/FailureCard';
import { GPanel } from './cockpit/GPanel';
import { OffState } from './cockpit/OffState';
import { Speed } from './cockpit/Speed';
import { StatusStrip, TRANSIENT_GPS_ERROR } from './cockpit/StatusStrip';
import { useVersion } from './store';

export function Cockpit() {
  useVersion();
  const c = controller;
  if (c.mode === 'off') return <OffState />;

  const { error } = c.engine.state;
  const failure = error && error !== TRANSIENT_GPS_ERROR ? error : null;

  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto_auto] gap-2 landscape:grid-cols-2 landscape:grid-rows-[minmax(0,1fr)_auto_auto] landscape:gap-x-4 desk:gap-x-8">
      <Speed />
      <div className="min-h-0 landscape:col-start-2 landscape:row-span-3 landscape:row-start-1 desk:row-span-1">
        {failure ? (
          <div className="flex h-full flex-col justify-center">
            <FailureCard message={failure} />
          </div>
        ) : (
          <GPanel />
        )}
      </div>
      <StatusStrip />
      <Actions />
    </div>
  );
}
