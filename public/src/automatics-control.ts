/**
 * automatics-control.ts
 * Controla el master de automatismos (AutoTune PID + LED automático).
 * Botón: #btn-toggle-automatics
 * Panel: #autotune-status-panel (polling cada 10s)
 */

import type { StatusType } from './types/index.js';

export interface AutomaticsCallbacks {
  onStatus: (msg: string, type: StatusType, timeout?: number) => void;
  /** Llamado cuando el estado de automatismos cambia (para que otros módulos actualicen su UI). */
  onStateChange?: () => void;
}

interface AutoTuneStatusData {
  enabled: boolean;
  mode: string;
  gv: number;
  nightMaxGv: number;
  led_pct: number;
  mean_y: number;
  clip_high_pct: number;
  ae_load: number;
  cycles_in_mode: number;
  // Config params (del [AutoTune] INI — añadidos en v6)
  cfg_target_mean_y: number;
  cfg_clip_high_max_pct: number;
  cfg_max_gv: number;
  cfg_max_led_strength: number;
  cfg_night_led_base: number;
}

export class AutomaticsController {
  public isAutomaticsEnabled: boolean | null = null;
  private toggleBtn: HTMLButtonElement | null;
  private cb: AutomaticsCallbacks;
  private statusPollInterval: ReturnType<typeof setInterval> | null = null;

  constructor(callbacks: AutomaticsCallbacks) {
    this.cb = callbacks;
    this.toggleBtn = document.getElementById('btn-toggle-automatics') as HTMLButtonElement | null;
    this.attachEventListeners();
    void this.pollAutoTuneStatus();
    this.statusPollInterval = setInterval(() => { void this.pollAutoTuneStatus(); }, 10000);
  }

  async getAutomaticsEnabled(): Promise<void> {
    try {
      const r = await fetch('/command/getAutomaticsEnabled', { method: 'GET' });
      const text = await r.text();
      if (!r.ok) throw new Error(`API error ${r.status}: ${text}`);
      const json = JSON.parse(text);
      this.isAutomaticsEnabled = json?.data?.automaticsEnabled !== false;
    } catch (e) {
      console.error('[AutomaticsController] Failed to get automatics state:', (e as Error).message);
      this.isAutomaticsEnabled = null;
    } finally {
      this.updateUI();
      this.cb.onStateChange?.();
    }
  }

  async setAutomaticsEnabled(enabled: boolean): Promise<void> {
    this.cb.onStatus(enabled ? 'Activando automatismos...' : 'Desactivando automatismos...', 'info');
    try {
      const r = await fetch('/command/setAutomaticsEnabled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const text = await r.text();
      if (!r.ok) throw new Error(`API error ${r.status}: ${text}`);
      this.cb.onStatus(
        enabled
          ? 'Automatismos activados (supervisor franja + AutoTune).'
          : 'Automatismos desactivados. La cámara mantiene su estado actual.',
        'success',
      );
    } catch (e) {
      this.cb.onStatus(`Error al cambiar estado de automatismos: ${(e as Error).message}`, 'error');
    } finally {
      await this.getAutomaticsEnabled();
    }
  }

  updateUI(): void {
    if (!this.toggleBtn) return;
    if (this.isAutomaticsEnabled === false) {
      this.toggleBtn.textContent = 'Activar automatismos';
      this.toggleBtn.classList.replace('btn-danger', 'btn-primary');
    } else {
      this.toggleBtn.textContent = 'Desactivar automatismos';
      this.toggleBtn.classList.replace('btn-primary', 'btn-danger');
    }
  }

  private attachEventListeners(): void {
    this.toggleBtn?.addEventListener('click', () => {
      void this.setAutomaticsEnabled(this.isAutomaticsEnabled === false);
    });
  }

  private async pollAutoTuneStatus(): Promise<void> {
    const errorEl = document.getElementById('at-error');
    try {
      const r = await fetch('/camera/getAutoTuneStatus', { method: 'GET' });
      const text = await r.text();
      if (!r.ok) throw new Error(`${r.status}`);
      const json = JSON.parse(text) as { status: string; data: AutoTuneStatusData };
      if (json.status !== 'ok' || !json.data) throw new Error('bad payload');
      this.renderAutoTuneStatus(json.data);
      if (errorEl) errorEl.style.display = 'none';
    } catch {
      if (errorEl) errorEl.style.display = 'block';
    }
  }

  private renderAutoTuneStatus(d: AutoTuneStatusData): void {
    const set = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    const modeColor: Record<string, string> = {
      DAY: '#81c784',
      NIGHT: '#4fc3f7',
      PENDING_NIGHT: '#ffb74d',
      PENDING_DAY: '#ffb74d',
      STARTUP: '#bdbdbd',
    };
    const modeEl = document.getElementById('at-mode');
    if (modeEl) {
      modeEl.textContent = d.mode;
      modeEl.style.color = modeColor[d.mode] ?? '#ccc';
    }

    set('at-gv', String(d.gv));
    set('at-night-max-gv', d.mode === 'DAY' ? '—' : String(d.nightMaxGv));
    set('at-led-pct', `${d.led_pct}%`);
    set('at-mean-y', d.mean_y.toFixed(1));
    set('at-clip-high', `${d.clip_high_pct.toFixed(2)}%`);
    set('at-ae-load', d.ae_load.toFixed(3));
    set('at-cycles', String(d.cycles_in_mode));

    // Config params → panel de metering
    const targetEl  = document.getElementById('metering-target-y');
    const maxGvEl   = document.getElementById('metering-max-gv');
    const clipMaxEl = document.getElementById('metering-clip-max');
    const ledRanEl  = document.getElementById('metering-led-range');

    if (targetEl)  targetEl.textContent  = d.cfg_target_mean_y.toFixed(0);
    if (maxGvEl)   maxGvEl.textContent   = String(d.cfg_max_gv);
    if (clipMaxEl) clipMaxEl.textContent = d.cfg_clip_high_max_pct.toFixed(1) + '%';
    if (ledRanEl)  ledRanEl.textContent  = `${d.cfg_night_led_base}/${d.cfg_max_led_strength}`;
  }
}
