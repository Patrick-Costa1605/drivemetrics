import { SensorEngine } from '../src/sensors/engine';
import { Simulator, type VehicleProfileId } from '../src/sensors/simulator';

/** Corre o simulador ligado ao motor, sem relógio real. */
export function rig(start = 1_700_000_000_000, profile: VehicleProfileId = 'hothatch') {
  const engine = new SensorEngine();
  const sim = new Simulator();
  sim.setProfile(profile);
  sim.start(engine, false, start);
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 50; i++) {
      sim.step(0.02);
      each?.();
    }
  };
  return { engine, sim, run };
}
