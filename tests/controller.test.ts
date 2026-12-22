/** Integração: controlador + simulador + motor + cronómetros + IndexedDB, com relógio simulado. */
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { controller as c } from '../src/app/controller';
import { listBrakes, listDrags, listSessions, listStages } from '../src/storage/db';

const tick = async (seconds: number) => {
  await vi.advanceTimersByTimeAsync(seconds * 1000);
};

/** Avança o relógio até a condição ser verdadeira. */
async function until(condition: () => boolean, limit: number, label: string) {
  for (let t = 0; t < limit * 10; t++) {
    if (condition()) return t / 10;
    await tick(0.1);
  }
  throw new Error(`timeout: ${label} (${JSON.stringify({ drag: c.drag.state.message, brake: c.brake.state, stage: c.stage.state })})`);
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  await c.toggleSimulator();
  await tick(3);
});

describe('percurso completo no simulador', () => {
  it('calibra sozinho e alinha a frente', async () => {
    expect(c.engine.state.calibrated).toBe(true);
    const seconds = await until(() => c.engine.state.headingAligned, 120, 'alinhamento');
    console.log(`alinhado ${seconds.toFixed(0)} s depois de calibrar, confiança ${c.engine.state.alignment.toFixed(2)}`);
  });

  it('drag: árvore de luzes, reação, parciais e registo', async () => {
    c.armDrag();
    await until(() => c.tree === 'green', 40, 'verde');
    await until(() => c.drag.state.phase === 'done', 40, 'drag');
    await tick(1);
    const { splits } = c.drag.state;
    console.log('drag', splits, 'reação', c.reaction);
    for (const mark of [30, 50, 80, 100] as const) expect(splits[mark]).toBeGreaterThan(0);
    expect(c.reaction).toBeGreaterThan(0.2);
    expect(c.reaction).toBeLessThan(0.8);
    expect(c.tree).toBe('off');
    expect(await listDrags()).toHaveLength(1);
  });

  it('falsa partida quando o carro mexe antes do verde', async () => {
    c.armDrag();
    await until(() => c.tree === 'amber1', 40, 'âmbar');
    c.simulator!.launch();
    await until(() => c.tree === 'red' || c.tree === 'green', 5, 'vermelho');
    expect(c.tree).toBe('red');
    await tick(3);
    expect(c.tree).toBe('red');
    expect(c.drag.state.message).toMatch(/Falsa partida/);
    c.cancelTests();
    expect(c.tree).toBe('off');
  });

  it('travagem 100–0', async () => {
    await tick(2);
    c.armBrake();
    await until(() => c.brake.state.phase === 'done', 90, 'travagem');
    await tick(1);
    const { distance, time } = c.brake.state;
    console.log(`travagem ${distance.toFixed(1)} m em ${time.toFixed(2)} s`);
    expect(distance).toBeGreaterThan(30);
    expect(distance).toBeLessThan(45);
    expect(await listBrakes()).toHaveLength(1);
  });

  it('troço: grava uma referência e mede o delta numa segunda passagem', async () => {
    c.cancelTests();
    c.simulator!.restart();
    // espera pelo primeiro fix na nova posição antes de gravar
    await tick(3);
    const odometer = c.simulator!.truth.distance;
    await c.startRecording();
    await tick(100);
    const driven = c.simulator!.truth.distance - odometer;
    await c.stopRecording();
    const [reference] = await listSessions();
    expect(Math.abs(reference.stats.distance / driven - 1)).toBeLessThan(0.05);

    await c.setStageReference(reference.id);
    expect(Math.abs(c.stage.reference!.length / driven - 1)).toBeLessThan(0.05);
    c.armStage();
    await until(() => c.stage.state.phase === 'running', 30, 'partida do troço');
    let worst = 0;
    await until(() => {
      worst = Math.max(worst, Math.abs(c.stage.state.delta ?? 0));
      return c.stage.state.phase === 'done';
    }, 200, 'chegada do troço');
    await tick(1);
    console.log(`troço: final ${c.stage.state.total?.toFixed(1)} s, delta ${c.stage.state.delta?.toFixed(2)} s, pior |delta| ${worst.toFixed(1)} s`);
    expect(worst).toBeLessThan(15);
    expect(await listStages()).toHaveLength(1);
  });
});
