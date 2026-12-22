/* Ações do controlador que pedem confirmação. Usar estas em vez de chamar o controlador diretamente. */
import { controller } from '../app/controller';
import { askConfirm } from './confirm';

/** Liga/desliga o simulador; pergunta antes de interromper uma viagem a gravar. */
export async function toggleSimulator() {
  const c = controller;
  // o áudio só destrava dentro do próprio toque, antes de qualquer espera
  c.synth.unlock();
  if (c.recording) {
    const sim = c.mode === 'simulator';
    const ok = await askConfirm({
      title: sim ? 'Desligar o simulador?' : 'Ligar o simulador?',
      message: `A viagem ${sim ? 'simulada' : 'real'} que estás a gravar é terminada e guardada no histórico.`,
      confirmLabel: sim ? 'Terminar e desligar' : 'Terminar e simular',
      danger: true,
    });
    if (!ok) return;
  }
  await c.toggleSimulator();
}

/** Desliga a fonte de sensores; se houver gravação, pergunta e fecha-a primeiro. */
export async function disconnectSensors() {
  const c = controller;
  if (c.recording) {
    const ok = await askConfirm({
      title: 'Desligar os sensores?',
      message: 'A gravação em curso é terminada e guardada no histórico.',
      confirmLabel: 'Terminar e desligar',
      danger: true,
    });
    if (!ok) return;
    await c.stopRecording();
  }
  c.disconnect();
}

/** Volta a ligar os sensores depois de uma falha. Chamar diretamente no toque (permissão do iOS). */
export function retrySensors() {
  const c = controller;
  if (c.mode !== 'off') c.disconnect();
  else c.notice = null;
  void c.connectDevice();
}
