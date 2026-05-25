/**
 * exposure-control.ts
 * Gestiona la exposición de la cámara:
 *  - Modo Auto / Manual
 *  - Tiempo de exposición, ganancia, límites, brillo esperado
 *  - Polling periódico de valores reales (modo auto)
 */

import { capitalize } from './ui-utils.js';
import type { StatusType } from './types/index.js';

// ============================================================
// Tipos
// ============================================================

export interface ExposureControlCallbacks {
  onStatus:       (msg: string, type: StatusType, timeout?: number) => void;
  isStreamActive: () => boolean;
  /** Devuelve el workMode actual del select (0 = continuous, 1 = trigger). */
  getWorkMode:    () => number;
}

// ============================================================
// ExposureController
// ============================================================

export class ExposureController {
  // --- Estado público ---
  public currentExposureMode: 'auto' | 'manual' = 'auto';

  // --- DOM ---
  private exposureModeSelect:            HTMLSelectElement | null;
  private manualExposureControls:        HTMLElement       | null;
  private autoExposureControls:          HTMLElement       | null;
  private exposureTimeInput:             HTMLInputElement  | null;
  private setExposureTimeBtn:            HTMLButtonElement | null;
  private gainInput:                     HTMLInputElement  | null;
  private setGainBtn:                    HTMLButtonElement | null;
  private realExposureTimeInput:         HTMLInputElement  | null;
  private realGainInput:                 HTMLInputElement  | null;
  private exposureTimeLowerLimitInput:   HTMLInputElement  | null;
  private setExposureTimeLowerLimitBtn:  HTMLButtonElement | null;
  private exposureTimeUpperLimitInput:   HTMLInputElement  | null;
  private setExposureTimeUpperLimitBtn:  HTMLButtonElement | null;
  private gainUpperLimitInput:           HTMLInputElement  | null;
  private setGainUpperLimitBtn:          HTMLButtonElement | null;
  private expectedBrightnessInput:       HTMLInputElement  | null;
  private setExpectedBrightnessBtn:      HTMLButtonElement | null;
  private exposureDetails:               HTMLDetailsElement | null;

  // --- Polling ---
  private updateInterval: ReturnType<typeof setInterval> | null = null;

  // --- Dependencias ---
  private cb: ExposureControlCallbacks;

  constructor(callbacks: ExposureControlCallbacks) {
    this.cb = callbacks;

    this.exposureModeSelect           = document.getElementById('exposure-mode')                    as HTMLSelectElement  | null;
    this.manualExposureControls       = document.getElementById('manual-exposure-controls')         as HTMLElement       | null;
    this.autoExposureControls         = document.getElementById('auto-exposure-controls')           as HTMLElement       | null;
    this.exposureTimeInput            = document.getElementById('exposure-time')                    as HTMLInputElement  | null;
    this.setExposureTimeBtn           = document.getElementById('set-exposure-time')                as HTMLButtonElement | null;
    this.gainInput                    = document.getElementById('gain')                             as HTMLInputElement  | null;
    this.setGainBtn                   = document.getElementById('set-gain')                         as HTMLButtonElement | null;
    this.realExposureTimeInput        = document.getElementById('real-exposure-time')               as HTMLInputElement  | null;
    this.realGainInput                = document.getElementById('real-gain')                        as HTMLInputElement  | null;
    this.exposureTimeLowerLimitInput  = document.getElementById('exposure-time-lower-limit')        as HTMLInputElement  | null;
    this.setExposureTimeLowerLimitBtn = document.getElementById('set-exposure-time-lower-limit')    as HTMLButtonElement | null;
    this.exposureTimeUpperLimitInput  = document.getElementById('exposure-time-upper-limit')        as HTMLInputElement  | null;
    this.setExposureTimeUpperLimitBtn = document.getElementById('set-exposure-time-upper-limit')    as HTMLButtonElement | null;
    this.gainUpperLimitInput          = document.getElementById('gain-upper-limit')                 as HTMLInputElement  | null;
    this.setGainUpperLimitBtn         = document.getElementById('set-gain-upper-limit')             as HTMLButtonElement | null;
    this.expectedBrightnessInput      = document.getElementById('expected-brightness')              as HTMLInputElement  | null;
    this.setExpectedBrightnessBtn     = document.getElementById('set-expected-brightness')          as HTMLButtonElement | null;
    this.exposureDetails              = document.getElementById('exposure-details')                 as HTMLDetailsElement | null;

    this.attachEventListeners();
  }

  // ============================================================
  // API pública
  // ============================================================

  /** Obtiene el modo de exposición actual de la cámara y actualiza la UI. */
  async getExposureMode(): Promise<void> {
    console.log('[ExposureController] Getting exposure mode...');
    try {
      const workMode = this.cb.getWorkMode();
      if (Number.isNaN(workMode)) {
        this.cb.onStatus('Seleccione un modo de trabajo válido primero.', 'warning');
        return;
      }
      const r = await fetch(`/command/getExposureMode?workMode=${workMode}`, { method: 'GET' });
      if (!r.ok) throw new Error(`API error ${r.status}: ${await r.text()}`);
      const t = await r.text();
      const m = t.match(/Exposure mode:\s*(Auto|Manual)/i);
      if (!m) throw new Error(`Invalid exposure mode response format: "${t}"`);

      this.currentExposureMode = m[1].toLowerCase() === 'auto' ? 'auto' : 'manual';
      if (this.exposureModeSelect) this.exposureModeSelect.value = this.currentExposureMode;
      this.updateExposureControls();

      if (this.currentExposureMode === 'manual') await this.updateExposureValues();
      else                                        await this.updateAutoExposureValues();

      this.manageExposureUpdates();
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[ExposureController] Error getting exposure mode:', msg);
      this.cb.onStatus(`Error getting exposure mode: ${msg}`, 'error');
    }
  }

  /** Establece el modo de exposición (auto/manual). */
  async setExposureMode(mode: string): Promise<void> {
    const exposureModeValue = mode === 'manual' ? 0 : 1;
    const workMode          = this.cb.getWorkMode();

    console.log(`[ExposureController] Setting exposure mode to ${mode} (Mode=${exposureModeValue}, workMode=${workMode})`);
    this.cb.onStatus(`Setting exposure mode to ${mode === 'auto' ? 'Automatic' : 'Manual'}...`, 'info');

    try {
      const r = await fetch(`/command/setExposureMode?Mode=${exposureModeValue}&workMode=${workMode}`, { method: 'POST' });
      if (!r.ok) throw new Error(`API error ${r.status}: ${await r.text()}`);

      this.currentExposureMode = mode === 'manual' ? 'manual' : 'auto';
      this.updateExposureControls();

      if (this.currentExposureMode === 'manual') await this.updateExposureValues();
      else                                        await this.updateAutoExposureValues();

      this.cb.onStatus(`Exposure mode set to ${mode === 'auto' ? 'Automatic' : 'Manual'}.`, 'success');
      this.manageExposureUpdates();
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[ExposureController] Error setting exposure mode:', msg);
      this.cb.onStatus(`Error setting exposure mode: ${msg}`, 'error');
      if (this.exposureModeSelect) this.exposureModeSelect.value = this.currentExposureMode;
    }
  }

  /** Actualiza la visibilidad de los controles manuales/automáticos. */
  updateExposureControls(): void {
    if (this.manualExposureControls && this.autoExposureControls) {
      this.manualExposureControls.style.display = this.currentExposureMode === 'manual' ? 'block' : 'none';
      this.autoExposureControls.style.display   = this.currentExposureMode === 'auto'   ? 'block' : 'none';
    }
  }

  /** Obtiene los valores reales de exposición (modo manual). */
  async updateExposureValues(): Promise<void> {
    if (this.currentExposureMode !== 'manual' || !this.cb.isStreamActive()) return;
    console.log('[ExposureController] Updating manual exposure values...');
    const workMode = this.cb.getWorkMode();
    try {
      const [tR, gR] = await Promise.all([
        fetch(`/command/getExposureTime?workMode=${workMode}`).catch(() => null),
        fetch(`/command/getGain?workMode=${workMode}`).catch(() => null),
      ]);
      if (tR?.ok) {
        const t = await tR.text();
        const m = t.match(/Exposure time:\s*(\d+)\s*μs/i);
        if (m && this.exposureTimeInput) this.exposureTimeInput.value = m[1];
      }
      if (gR?.ok) {
        const t = await gR.text();
        const m = t.match(/Current gain:\s*([\d.]+)\s*dB/i);
        if (m && this.gainInput) this.gainInput.value = parseFloat(m[1]).toFixed(1);
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[ExposureController] Error updating manual exposure values:', msg);
      this.cb.onStatus(`Error updating exposure values: ${msg}`, 'error');
    }
  }

  /** Obtiene valores reales y límites de exposición (modo auto). */
  async updateAutoExposureValues(): Promise<void> {
    if (this.currentExposureMode !== 'auto' || !this.cb.isStreamActive()) return;
    console.log('[ExposureController] Updating auto exposure values...');
    const wm = this.cb.getWorkMode();
    const q  = `?workMode=${wm}`;
    try {
      const [rtR, rgR, llR, ulR, gulR, bgtR] = await Promise.all([
        fetch('/command/getCurrentRealExposureTime').catch(() => null),
        fetch('/command/getCurrentRealGain').catch(() => null),
        fetch(`/command/getExposureTimeLowerLimit${q}`).catch(() => null),
        fetch(`/command/getExposureTimeUpperLimit${q}`).catch(() => null),
        fetch(`/command/getGainUpperLimit${q}`).catch(() => null),
        fetch(`/command/getExpectedBrightness${q}`).catch(() => null),
      ]);

      if (this.realExposureTimeInput) {
        const t = rtR?.ok ? await rtR.text() : null;
        const m = t?.match(/Current real exposure time:\s*(\d+)\s*μs/i);
        this.realExposureTimeInput.value = m ? m[1] : 'Error';
      }
      if (this.realGainInput) {
        const t = rgR?.ok ? await rgR.text() : null;
        const m = t?.match(/Current real gain:\s*([\d.]+)\s*dB/i);
        this.realGainInput.value = m ? parseFloat(m[1]).toFixed(1) : 'Error';
      }
      if (this.exposureTimeLowerLimitInput) {
        const t = llR?.ok ? await llR.text() : null;
        const m = t?.match(/Current exposure time lower limit:\s*(\d+)\s*μs/i);
        this.exposureTimeLowerLimitInput.value = m ? m[1] : '';
      }
      if (this.exposureTimeUpperLimitInput) {
        const t = ulR?.ok ? await ulR.text() : null;
        const m = t?.match(/Current exposure time upper limit:\s*(\d+)\s*μs/i);
        this.exposureTimeUpperLimitInput.value = m ? m[1] : '';
      }
      if (this.gainUpperLimitInput) {
        const t = gulR?.ok ? await gulR.text() : null;
        const m = t?.match(/Current gain upper limit:\s*([\d.]+)\s*dB/i);
        this.gainUpperLimitInput.value = m ? parseFloat(m[1]).toFixed(1) : '';
      }
      if (this.expectedBrightnessInput) {
        const t = bgtR?.ok ? await bgtR.text() : null;
        const m = t?.match(/Current expected brightness:\s*(\d+)\s*units/i);
        this.expectedBrightnessInput.value = m ? m[1] : '';
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[ExposureController] Error updating auto exposure values:', msg);
      this.cb.onStatus(`Error updating auto exposure values: ${msg}`, 'error');
    }
  }

  /** Inicia/detiene el polling de valores de exposición. */
  manageExposureUpdates(): void {
    if (this.updateInterval) {
      clearInterval(this.updateInterval);
      this.updateInterval = null;
      console.log('[ExposureController] Stopped exposure update interval.');
    }
    if (this.cb.isStreamActive() && this.currentExposureMode === 'auto') {
      this.updateInterval = setInterval(() => {
        // Solo actualiza si la sección está abierta
        if (this.exposureDetails && !this.exposureDetails.open) return;
        void this.updateAutoExposureValues();
      }, 10000);
      console.log('[ExposureController] Started exposure update interval (10s).');
    }
  }

  // ============================================================
  // Set commands
  // ============================================================

  async setExposureTime(time: number): Promise<void> {
    if (this.currentExposureMode !== 'manual') {
      this.cb.onStatus('Cannot set exposure time in Automatic mode.', 'warning'); return;
    }
    if (Number.isNaN(time) || time < 0) {
      this.cb.onStatus('Invalid numeric value for Exposure Time.', 'warning'); return;
    }
    const workMode = this.cb.getWorkMode();
    if (!this._validateWorkMode(workMode, 'setExposureTime')) return;

    await this._post(
      `/command/setExposureTime?${new URLSearchParams({ Time: String(time), workMode: String(workMode) })}`,
      'Setting Exposure Time...', 'Exposure Time set successfully.'
    );
  }

  async setGain(gain: number): Promise<void> {
    if (this.currentExposureMode !== 'manual') {
      this.cb.onStatus('Cannot set gain in Automatic mode.', 'warning'); return;
    }
    if (Number.isNaN(gain)) {
      this.cb.onStatus('Invalid numeric value for Gain.', 'warning'); return;
    }
    const workMode = this.cb.getWorkMode();
    await this._post(
      `/command/setGain?${new URLSearchParams({ Gain: gain.toFixed(1), workMode: String(workMode) })}`,
      'Setting Gain...', 'Gain set successfully.'
    );
  }

  async setExposureTimeLowerLimit(time: number): Promise<void> {
    if (!this._requireAutoMode('Limits')) return;
    if (Number.isNaN(time) || time < 0) { this.cb.onStatus('Invalid numeric value for Exposure Time Lower Limit.', 'warning'); return; }
    const workMode = this.cb.getWorkMode();
    if (!this._validateWorkMode(workMode, 'setExposureTimeLowerLimit')) return;
    const ok = await this._post(
      `/command/setExposureTimeLowerLimit?${new URLSearchParams({ Time: String(time), workMode: String(workMode) })}`,
      'Setting Exposure Time Lower Limit...', 'Exposure Time Lower Limit set successfully.'
    );
    if (ok) await this.updateAutoExposureValues();
  }

  async setExposureTimeUpperLimit(time: number): Promise<void> {
    if (!this._requireAutoMode('Limits')) return;
    if (Number.isNaN(time) || time < 0) { this.cb.onStatus('Invalid numeric value for Exposure Time Upper Limit.', 'warning'); return; }
    const workMode = this.cb.getWorkMode();
    if (!this._validateWorkMode(workMode, 'setExposureTimeUpperLimit')) return;
    const ok = await this._post(
      `/command/setExposureTimeUpperLimit?${new URLSearchParams({ Time: String(time), workMode: String(workMode) })}`,
      'Setting Exposure Time Upper Limit...', 'Exposure Time Upper Limit set successfully.'
    );
    if (ok) await this.updateAutoExposureValues();
  }

  async setGainUpperLimit(gain: number): Promise<void> {
    if (!this._requireAutoMode('Limits')) return;
    if (Number.isNaN(gain)) { this.cb.onStatus('Invalid numeric value for Gain Upper Limit.', 'warning'); return; }
    const workMode = this.cb.getWorkMode();
    if (!this._validateWorkMode(workMode, 'setGainUpperLimit')) return;
    const ok = await this._post(
      `/command/setGainUpperLimit?${new URLSearchParams({ Gain: gain.toFixed(1), workMode: String(workMode) })}`,
      'Setting Gain Upper Limit...', 'Gain Upper Limit set successfully.'
    );
    if (ok) await this.updateAutoExposureValues();
  }

  async setExpectedBrightness(brightness: number): Promise<void> {
    if (!this._requireAutoMode('Brightness target')) return;
    if (Number.isNaN(brightness) || brightness < 0) { this.cb.onStatus('Invalid numeric value for Expected Brightness.', 'warning'); return; }
    const workMode = this.cb.getWorkMode();
    if (!this._validateWorkMode(workMode, 'setExpectedBrightness')) return;
    const ok = await this._post(
      `/command/setExpectedBrightness?${new URLSearchParams({ Brightness: String(brightness), workMode: String(workMode) })}`,
      'Setting Expected Brightness...', 'Expected Brightness set successfully.'
    );
    if (ok) await this.updateAutoExposureValues();
  }

  async getExposureTime(): Promise<void> {
    const workMode = this.cb.getWorkMode();
    if (Number.isNaN(workMode)) { this.cb.onStatus('Seleccione un modo de trabajo válido primero.', 'warning'); return; }
    this.cb.onStatus('Obteniendo tiempo de exposición configurado...', 'info');
    try {
      const r = await fetch(`/command/getExposureTime?workMode=${workMode}`, { method: 'GET' });
      if (!r.ok) throw new Error(`API error ${r.status}: ${await r.text()}`);
      const t = await r.text();
      const m = t.match(/Exposure time:\s*(\d+)/i);
      if (m && this.exposureTimeInput) {
        this.exposureTimeInput.value = m[1];
        this.cb.onStatus('Tiempo de exposición configurado obtenido.', 'success');
      } else {
        throw new Error('Invalid response format');
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[ExposureController] Error getting exposure time:', msg);
      this.cb.onStatus(`Error obteniendo tiempo de exposición: ${msg}`, 'error');
    }
  }

  // ============================================================
  // Privado — helpers
  // ============================================================

  private _requireAutoMode(label: string): boolean {
    if (this.currentExposureMode !== 'auto') {
      this.cb.onStatus(`${label} only applicable in Automatic mode.`, 'warning');
      return false;
    }
    return true;
  }

  private _validateWorkMode(workMode: number, context: string): boolean {
    if (Number.isNaN(workMode) || (workMode !== 0 && workMode !== 1)) {
      console.error(`[ExposureController] Invalid workMode for ${context}: ${workMode}`);
      this.cb.onStatus(`Cannot proceed: Invalid camera work mode selected in UI.`, 'error');
      return false;
    }
    return true;
  }

  private async _post(endpoint: string, msgBefore: string, msgAfter: string): Promise<boolean> {
    console.log(`[ExposureController] POST ${endpoint}`);
    this.cb.onStatus(msgBefore, 'info');
    try {
      const r = await fetch(endpoint, { method: 'POST' });
      if (!r.ok) throw new Error(`API error ${r.status}: ${await r.text()}`);
      this.cb.onStatus(msgAfter, 'success');
      return true;
    } catch (e) {
      const msg = (e as Error).message;
      console.error(`[ExposureController] POST failed: ${msg}`);
      this.cb.onStatus(`Error: ${msg}`, 'error');
      return false;
    }
  }

  // ============================================================
  // Event listeners
  // ============================================================

  private attachEventListeners(): void {
    this.exposureModeSelect?.addEventListener('change', () => {
      void this.setExposureMode(this.exposureModeSelect!.value);
    });

    this.setExposureTimeBtn?.addEventListener('click', () => {
      void this.setExposureTime(Number.parseInt(this.exposureTimeInput?.value ?? ''));
    });
    this.setGainBtn?.addEventListener('click', () => {
      void this.setGain(Number.parseFloat(this.gainInput?.value ?? ''));
    });
    this.setExposureTimeLowerLimitBtn?.addEventListener('click', () => {
      void this.setExposureTimeLowerLimit(Number.parseInt(this.exposureTimeLowerLimitInput?.value ?? ''));
    });
    this.setExposureTimeUpperLimitBtn?.addEventListener('click', () => {
      void this.setExposureTimeUpperLimit(Number.parseInt(this.exposureTimeUpperLimitInput?.value ?? ''));
    });
    this.setGainUpperLimitBtn?.addEventListener('click', () => {
      void this.setGainUpperLimit(Number.parseFloat(this.gainUpperLimitInput?.value ?? ''));
    });
    this.setExpectedBrightnessBtn?.addEventListener('click', () => {
      void this.setExpectedBrightness(Number.parseInt(this.expectedBrightnessInput?.value ?? ''));
    });

    // Optimización: actualizar solo cuando la sección está abierta
    this.exposureDetails?.addEventListener('toggle', () => {
      if (this.exposureDetails?.open && this.cb.isStreamActive() && this.currentExposureMode === 'auto') {
        void this.updateAutoExposureValues();
      }
    });
  }
}
