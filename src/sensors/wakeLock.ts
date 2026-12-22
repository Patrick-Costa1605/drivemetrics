/** Mantém o ecrã ligado. O browser liberta o lock ao ocultar a app, por isso é pedido de novo ao voltar. */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private pending: Promise<void> | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.wanted) void this.request();
      });
    }
  }

  async acquire() {
    this.wanted = true;
    await this.request();
  }

  async release() {
    this.wanted = false;
    await this.sentinel?.release().catch(() => {});
    this.sentinel = null;
  }

  /** um só pedido de cada vez: dois locks deixariam um por libertar */
  private request() {
    return (this.pending ??= this.lock().finally(() => (this.pending = null)));
  }

  private async lock() {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    if (this.sentinel && !this.sentinel.released) return;
    try {
      const s = await navigator.wakeLock.request('screen');
      // A sessão pode ter terminado enquanto o pedido estava pendente.
      if (this.wanted) this.sentinel = s;
      else await s.release();
    } catch {
      // Recusado (bateria fraca, app oculta): a gravação continua sem ele.
    }
  }
}
