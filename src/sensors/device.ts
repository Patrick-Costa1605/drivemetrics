import type { SensorListener, SensorSource } from './types';

type PermissionCapable = { requestPermission?: () => Promise<'granted' | 'denied'> };

export const isIOS = () =>
  /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * iOS 13+ exige pedido explícito, obrigatoriamente dentro de um gesto do
 * utilizador: chamar diretamente no onClick, sem awaits antes.
 */
export async function requestSensorPermissions(): Promise<{ ok: boolean; reason?: string }> {
  const asks: Promise<string>[] = [];
  for (const ctor of [window.DeviceMotionEvent, window.DeviceOrientationEvent] as unknown as PermissionCapable[]) {
    if (ctor?.requestPermission) asks.push(ctor.requestPermission());
  }
  try {
    const results = await Promise.all(asks);
    if (results.some((r) => r !== 'granted')) return { ok: false, reason: 'Permissão dos sensores de movimento recusada.' };
  } catch {
    return { ok: false, reason: 'Não foi possível pedir permissão dos sensores.' };
  }
  return { ok: true };
}

export class DeviceSensorSource implements SensorSource {
  readonly simulated = false;
  private cleanup: (() => void)[] = [];

  start(listener: SensorListener) {
    this.stop();
    if (!window.isSecureContext) listener.error('Os sensores só funcionam em HTTPS (ou localhost).');

    const onMotion = (e: DeviceMotionEvent) => {
      const g = e.accelerationIncludingGravity;
      if (!g || g.x === null || g.y === null || g.z === null) return;
      const a = e.acceleration;
      // Especificação atual: alpha, beta, gamma = eixos X, Y, Z, em graus/s. Há
      // implementações com a ordem antiga; o motor confirma-a pela orientação.
      const r = e.rotationRate;
      const rad = Math.PI / 180;
      listener.motion({
        t: Date.now(),
        accelerationIncludingGravity: [g.x, g.y, g.z],
        acceleration: a && a.x !== null && a.y !== null && a.z !== null ? [a.x, a.y, a.z] : null,
        angularVelocity:
          r && r.alpha !== null && r.beta !== null && r.gamma !== null ? [r.alpha * rad, r.beta * rad, r.gamma * rad] : null,
      });
    };
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      listener.orientation({ t: Date.now(), beta: e.beta, gamma: e.gamma });
    };
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientation', onOrientation);
    this.cleanup.push(
      () => window.removeEventListener('devicemotion', onMotion),
      () => window.removeEventListener('deviceorientation', onOrientation),
    );

    if (!navigator.geolocation) {
      listener.error('Geolocalização não suportada neste browser.');
      return;
    }
    const watch = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const now = Date.now();
        listener.position({
          // Alguns browsers devolvem timestamps noutra época.
          t: Math.abs(now - timestamp) < 10_000 ? timestamp : now,
          lat: coords.latitude,
          lon: coords.longitude,
          speed: coords.speed,
          heading: coords.heading,
          accuracy: coords.accuracy,
          altitude: coords.altitude,
        });
      },
      (err) => listener.error(err.code === err.PERMISSION_DENIED ? 'Permissão de localização recusada.' : 'Sem sinal de GPS.'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    );
    this.cleanup.push(() => navigator.geolocation.clearWatch(watch));
  }

  stop() {
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
  }
}
