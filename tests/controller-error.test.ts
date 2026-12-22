import { expect, it, vi } from 'vitest';
import { controller } from '../src/app/controller';

it('um erro de GPS chega à UI mesmo sem sensores de movimento', () => {
  const listener = vi.fn();
  controller.subscribe(listener);
  controller.engine.error('Permissão de localização recusada.');
  expect(listener).toHaveBeenCalled();
  expect(controller.engine.state.error).toBe('Permissão de localização recusada.');
});
