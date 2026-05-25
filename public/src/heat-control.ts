/**
 * heat-control.ts
 * Control de la bobina calefactora integrada en la cámara.
 *  - Modos: off / auto / always-on / once
 *  - Polling en tiempo real de temperatura y estado actual
 */

import type { StatusType } from './types/index.js';

// ============================================================
// Callbacks
// ============================================================

export interface HeatControlCallbacks {
  onStatus:       (msg: string, type: StatusType, timeout?: number) => void;
  isStreamActive: () => boolean;
}

// ============================================================
// HeatController
// ============================================================

export class HeatController {
  private heatCoilUpdateInterval: ReturnType<typeof setInterval> | null = null;

  // --- DOM ---
  private heatCoilModeSelect:          HTMLSelectElement | null;
  private heatCoilExpectTempInput:      HTMLInputElement  | null;
  private heatCoilThresholdTempInput:   HTMLInputElement  | null;
  private heatCoilHysteresisTempInput:  HTMLInputElement  | null;
  private heatCoilOnceTimeValue:        HTMLInputElement  | null;
  private heatCoilOnceTimeSlider:       HTMLInputElement  | null;
  private heatCoilCurTemp:              HTMLInputElement  | null;
  private heatCoilCurState:             HTMLInputElement  | null;
  private heatCoilOnceTimeRow:          HTMLElement       | null;
  private heatCoilDetails:              HTMLDetailsElement | null;

  private cb: HeatControlCallbacks;

  constructor(cb: HeatControlCallbacks) {
    this.cb = cb;

    this.heatCoilModeSelect          = document.getElementById('heatCoilModeSelect')         as HTMLSelectElement  | null;
    this.heatCoilExpectTempInput     = document.getElementById('heatCoilExpectTempInput')     as HTMLInputElement   | null;
    this.heatCoilThresholdTempInput  = document.getElementById('heatCoilThresholdTempInput')  as HTMLInputElement   | null;
    this.heatCoilHysteresisTempInput = document.getElementById('heatCoilHysteresisTempInput') as HTMLInputElement   | null;
    this.heatCoilOnceTimeValue       = document.getElementById('heatCoilOnceTimeValue')       as HTMLInputElement   | null;
    this.heatCoilOnceTimeSlider      = document.getElementById('heatCoilOnceTimeSlider')      as HTMLInputElement   | null;
    this.heatCoilCurTemp             = document.getElementById('heatCoilCurTemp')             as HTMLInputElement   | null;
    this.heatCoilCurState            = document.getElementById('heatCoilCurState')            as HTMLInputElement   | null;
    this.heatCoilOnceTimeRow         = document.getElementById('heatCoilOnceTimeRow')         as HTMLElement        | null;
    this.heatCoilDetails             = document.getElementById('heatCoilDetails')             as HTMLDetailsElement | null;
  }

  // ---- Full status fetch ----

  async getHeatCoilStatus(): Promise<void> {
    this.cb.onStatus('Obteniendo estado de la bobina calefactora...', 'info');
    const idx = 0;
    try {
      const [modeResp, expectResp, threshResp, hystResp, onceResp, curTempResp, curStateResp] = await Promise.all([
        fetch(`/command/getHeatCoilMode?index=${idx}`,                   { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilExpectTemperature?index=${idx}`,      { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilEnvTemperatureThr?index=${idx}`,      { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilHysteresisTemperature?index=${idx}`,  { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilOnceModeTime?index=${idx}`,           { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilCurTemperature?index=${idx}`,         { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilCurState?index=${idx}`,               { method: 'GET', mode: 'cors' }),
      ]);

      const texts = await Promise.all([
        modeResp.text(), expectResp.text(), threshResp.text(), hystResp.text(),
        onceResp.text(), curTempResp.text(), curStateResp.text(),
      ]);

      const modeMatch = texts[0].match(/mode:\s*(\d+)/i);
      if (modeMatch && this.heatCoilModeSelect) this.heatCoilModeSelect.value = modeMatch[1];

      const expectMatch = texts[1].match(/temperature:\s*([-]?[\d.]+)/i);
      if (expectMatch && this.heatCoilExpectTempInput) this.heatCoilExpectTempInput.value = parseFloat(expectMatch[1]).toFixed(1);

      const threshMatch = texts[2].match(/threshold:\s*([-]?[\d.]+)/i);
      if (threshMatch && this.heatCoilThresholdTempInput) this.heatCoilThresholdTempInput.value = parseFloat(threshMatch[1]).toFixed(1);

      const hystMatch = texts[3].match(/temperature:\s*([-]?[\d.]+)/i);
      if (hystMatch && this.heatCoilHysteresisTempInput) this.heatCoilHysteresisTempInput.value = parseFloat(hystMatch[1]).toFixed(1);

      const onceMatch = texts[4].match(/time:\s*(\d+)/i);
      if (onceMatch) {
        const timeSec = parseInt(onceMatch[1]);
        if (this.heatCoilOnceTimeValue)  this.heatCoilOnceTimeValue.value  = String(timeSec);
        if (this.heatCoilOnceTimeSlider) this.heatCoilOnceTimeSlider.value = String(timeSec);
      }

      const curTempMatch = texts[5].match(/temperature:\s*([-]?[\d.]+)/i);
      if (curTempMatch && this.heatCoilCurTemp) this.heatCoilCurTemp.value = parseFloat(curTempMatch[1]).toFixed(1) + ' °C';

      const curStateMatch = texts[6].match(/state:\s*(\d+)/i);
      if (curStateMatch && this.heatCoilCurState) {
        this.heatCoilCurState.value = parseInt(curStateMatch[1]) !== 0 ? 'ON (Calentando)' : 'OFF (Apagado)';
      }

      this.updateHeatCoilUI();
      this.cb.onStatus('Estado de bobina calefactora obtenido.', 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Error obteniendo estado heat coil:', msg);
      this.cb.onStatus(`Error obteniendo estado bobina: ${msg}`, 'error');
    }
  }

  // ---- Real-time polling ----

  async getHeatCoilRealTimeInfo(): Promise<void> {
    const idx = 0;
    try {
      const [curTempResp, curStateResp] = await Promise.all([
        fetch(`/command/getHeatCoilCurTemperature?index=${idx}`, { method: 'GET', mode: 'cors' }),
        fetch(`/command/getHeatCoilCurState?index=${idx}`,       { method: 'GET', mode: 'cors' }),
      ]);
      const [curTempText, curStateText] = await Promise.all([curTempResp.text(), curStateResp.text()]);

      const curTempMatch = curTempText.match(/temperature:\s*([-]?[\d.]+)/i);
      if (curTempMatch && this.heatCoilCurTemp) this.heatCoilCurTemp.value = parseFloat(curTempMatch[1]).toFixed(1) + ' °C';

      const curStateMatch = curStateText.match(/state:\s*(\d+)/i);
      if (curStateMatch && this.heatCoilCurState) {
        this.heatCoilCurState.value = parseInt(curStateMatch[1]) !== 0 ? 'ON (Calentando)' : 'OFF (Apagado)';
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Error polling heat coil real-time info:', msg);
    }
  }

  // ---- Manage polling lifecycle ----

  manageHeatCoilPolling(): void {
    if (this.heatCoilUpdateInterval) {
      clearInterval(this.heatCoilUpdateInterval);
      this.heatCoilUpdateInterval = null;
    }
    if (this.heatCoilDetails?.open && this.cb.isStreamActive()) {
      this.heatCoilUpdateInterval = setInterval(() => this.getHeatCoilRealTimeInfo(), 8000);
      console.log('Heat coil polling started (8s interval).');
    } else {
      console.log('Heat coil polling stopped.');
    }
  }

  stopPolling(): void {
    if (this.heatCoilUpdateInterval) {
      clearInterval(this.heatCoilUpdateInterval);
      this.heatCoilUpdateInterval = null;
    }
  }

  // ---- Update UI ----

  updateHeatCoilUI(): void {
    const mode = this.heatCoilModeSelect ? parseInt(this.heatCoilModeSelect.value) : 0;
    if (this.heatCoilOnceTimeRow) {
      this.heatCoilOnceTimeRow.style.display = mode === 3 ? 'flex' : 'none';
    }
  }

  // ---- Apply params ----

  async applyHeatCoilParams(): Promise<void> {
    const idx = 0;
    this.cb.onStatus('Aplicando parámetros de la bobina calefactora...', 'info');
    try {
      const mode          = parseInt(this.heatCoilModeSelect?.value         ?? '0');
      const expectTemp    = parseFloat(this.heatCoilExpectTempInput?.value   ?? '30');
      const thresholdTemp = parseFloat(this.heatCoilThresholdTempInput?.value ?? '10');
      const hysteresisTemp = parseFloat(this.heatCoilHysteresisTempInput?.value ?? '3');

      // Apply temperature parameters first (recommended order per SDK docs)
      const results = await Promise.all([
        fetch(`/command/setHeatCoilExpectTemperature?index=${idx}&temperature=${expectTemp}`,    { method: 'POST', mode: 'cors' }),
        fetch(`/command/setHeatCoilEnvTemperatureThr?index=${idx}&temperature=${thresholdTemp}`, { method: 'POST', mode: 'cors' }),
        fetch(`/command/setHeatCoilHysteresisTemperature?index=${idx}&temperature=${hysteresisTemp}`, { method: 'POST', mode: 'cors' }),
      ]);
      for (const r of results) {
        if (!r.ok) { const t = await r.text(); throw new Error(t || `Error HTTP ${r.status}`); }
      }

      // If mode is ONCE (3), set the time first
      if (mode === 3) {
        const onceTime = Math.max(10, Math.min(7200, parseInt(this.heatCoilOnceTimeValue?.value ?? '60')));
        const onceResp = await fetch(`/command/setHeatCoilOnceModeTime?index=${idx}&time=${onceTime}`, { method: 'POST', mode: 'cors' });
        if (!onceResp.ok) { const t = await onceResp.text(); throw new Error(t || `Error setting once time: HTTP ${onceResp.status}`); }
      }

      // Finally, set the mode
      const modeResp = await fetch(`/command/setHeatCoilMode?index=${idx}&mode=${mode}`, { method: 'POST', mode: 'cors' });
      if (!modeResp.ok) { const t = await modeResp.text(); throw new Error(t || `Error setting mode: HTTP ${modeResp.status}`); }

      this.cb.onStatus('Parámetros de bobina calefactora aplicados correctamente.', 'success');

      // Refresh status after applying
      await new Promise<void>(resolve => setTimeout(resolve, 500));
      await this.getHeatCoilStatus();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Error applying heat coil params:', msg);
      this.cb.onStatus(`Error aplicando parámetros bobina: ${msg}`, 'error');
    }
  }
}
