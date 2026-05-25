/**
 * led-control.ts
 * Gestiona el LED driver de la cámara:
 *  - Modo, intensidad (continuo/trigger), ancho de pulso
 *  - Loop de control automático LED
 *  - Polling periódico del ancho de pulso real
 */

import type { LedValues, LedModeMap, StatusType } from './types/index.js';

// ============================================================
// Constantes de modos LED (idéntico al monolito)
// ============================================================

const LED_MODES: LedModeMap = {
  0: { name: 'CLOSE',               maxStrength: 0   },
  1: { name: 'KEEPLIGHT',           maxStrength: 20  },
  2: { name: 'SYNCFLASHLAMP_TRIG',  maxStrength: 100 },
  3: { name: 'SYNCFLASHLAMP_FCON',  maxStrength: 100 },
  4: { name: 'SYNCFLASHLAMP_ALL',   maxStrength: 100 },
  5: { name: 'CONFLASHLAMP_FCON',   maxStrength: 100 },
  6: { name: 'CONFLASHLAMP_ALL',    maxStrength: 100 },
};

// ============================================================
// Tipos
// ============================================================

export interface LedControlCallbacks {
  onStatus:            (msg: string, type: StatusType, timeout?: number) => void;
  isStreamActive:      () => boolean;
  /**
   * Devuelve true si los automatismos están activos.
   * Cuando retorna false (automatismos desactivados), se permiten
   * cambios manuales de LED aunque el LED esté encendido por AutoTune.
   */
  isAutomaticsEnabled?: () => boolean;
}

// ============================================================
// LedController
// ============================================================

export class LedController {
  // --- Estado público ---
  public currentLedValues: LedValues = {
    mode: 0, srcMask: 1,
    strengthContinuous: 0, strengthTrigger: 0,
    pulseWidthContinuous: 0, pulseWidthTrigger: 0,
  };
  public isLedOn: boolean | null = null;

  // --- DOM: botones de control del loop ---
  private toggleLedOnBtn:  HTMLButtonElement | null;
  private getLedModeBtn:     HTMLButtonElement | null;
  private setLedModeBtn:     HTMLButtonElement | null;
  private ledModeSetSelect:  HTMLSelectElement | null;
  private ledModeCurrentInput: HTMLInputElement | null;
  private ledDetails:        HTMLDetailsElement | null;

  // --- DOM: intensidad continuo/trigger ---
  private ledStrengthSetValueContinuous: HTMLInputElement | null;
  private ledStrengthSetSliderContinuous: HTMLInputElement | null;
  private ledStrengthSetValueTrigger:    HTMLInputElement | null;
  private ledStrengthSetSliderTrigger:   HTMLInputElement | null;

  // --- DOM: ancho de pulso continuo/trigger ---
  private ledPulseWidthSetValueContinuous: HTMLInputElement | null;
  private ledPulseWidthSetSliderContinuous: HTMLInputElement | null;
  private ledPulseWidthSetValueTrigger:    HTMLInputElement | null;
  private ledPulseWidthSetSliderTrigger:   HTMLInputElement | null;

  // --- DOM: valores reales (read-only) ---
  private ledRealPulseWidthContinuous: HTMLInputElement | null;
  private ledRealPulseWidthTrigger:    HTMLInputElement | null;

  // --- DOM: rangos de display ---
  private ledStrengthRangeContinuous: HTMLElement | null;
  private ledStrengthRangeTrigger:    HTMLElement | null;

  // --- DOM: contenedores ---
  private ledStrengthControlsContainer:   HTMLElement | null;
  private ledPulseWidthControlsContainer: HTMLElement | null;

  // --- Polling ---
  private pollingInterval: ReturnType<typeof setInterval> | null = null;

  // --- Dependencias ---
  private cb: LedControlCallbacks;

  constructor(callbacks: LedControlCallbacks) {
    this.cb = callbacks;

    this.toggleLedOnBtn   = document.getElementById('btn-toggle-led-onoff')              as HTMLButtonElement | null;
    this.getLedModeBtn      = document.getElementById('btn-get-led-mode')                  as HTMLButtonElement | null;
    this.setLedModeBtn      = document.getElementById('btn-set-led-mode')                  as HTMLButtonElement | null;
    this.ledModeSetSelect   = document.getElementById('led-mode-set')                      as HTMLSelectElement | null;
    this.ledModeCurrentInput= document.getElementById('led-mode-current')                  as HTMLInputElement  | null;
    this.ledDetails         = document.getElementById('led-details')                       as HTMLDetailsElement| null;

    this.ledStrengthSetValueContinuous    = document.getElementById('led-strength-set-value-continuous')   as HTMLInputElement | null;
    this.ledStrengthSetSliderContinuous   = document.getElementById('led-strength-set-slider-continuous')  as HTMLInputElement | null;
    this.ledStrengthSetValueTrigger       = document.getElementById('led-strength-set-value-trigger')      as HTMLInputElement | null;
    this.ledStrengthSetSliderTrigger      = document.getElementById('led-strength-set-slider-trigger')     as HTMLInputElement | null;

    this.ledPulseWidthSetValueContinuous  = document.getElementById('led-pulsewidth-set-value-continuous') as HTMLInputElement | null;
    this.ledPulseWidthSetSliderContinuous = document.getElementById('led-pulsewidth-set-slider-continuous')as HTMLInputElement | null;
    this.ledPulseWidthSetValueTrigger     = document.getElementById('led-pulsewidth-set-value-trigger')    as HTMLInputElement | null;
    this.ledPulseWidthSetSliderTrigger    = document.getElementById('led-pulsewidth-set-slider-trigger')   as HTMLInputElement | null;

    this.ledRealPulseWidthContinuous = document.getElementById('led-real-pulsewidth-continuous') as HTMLInputElement | null;
    this.ledRealPulseWidthTrigger    = document.getElementById('led-real-pulsewidth-trigger')    as HTMLInputElement | null;

    this.ledStrengthRangeContinuous = document.getElementById('led-strength-range-continuous') as HTMLElement | null;
    this.ledStrengthRangeTrigger    = document.getElementById('led-strength-range-trigger')    as HTMLElement | null;

    this.ledStrengthControlsContainer   = document.querySelector('.led-strength-controls')  as HTMLElement | null;
    this.ledPulseWidthControlsContainer = document.querySelector('.led-pulsewidth-controls') as HTMLElement | null;

    this.attachEventListeners();
    this.startPulseWidthPolling();
  }

  // ============================================================
  // API pública
  // ============================================================

  /** Obtiene el estado del LED (on/off override del operador). */
  async getLedOn(): Promise<void> {
    try {
      const r = await fetch('/command/getLedOn', { method: 'GET' });
      const text = await r.text();
      if (!r.ok) throw new Error(`API error ${r.status}: ${text}`);
      const json = JSON.parse(text);
      this.isLedOn = json?.data?.ledOn !== false;
    } catch (e) {
      console.error('[LedController] Failed to get LED on state:', (e as Error).message);
      this.isLedOn = null;
    } finally {
      this.updateLedLoopUI();
    }
  }

  async setLedOn(on: boolean): Promise<void> {
    this.cb.onStatus(on ? 'Encendiendo LED...' : 'Apagando LED...', 'info');
    try {
      const r = await fetch('/command/setLedOn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on }),
      });
      const text = await r.text();
      if (!r.ok) throw new Error(`API error ${r.status}: ${text}`);
      this.cb.onStatus(on ? 'LED encendido.' : 'LED apagado.', 'success');
    } catch (e) {
      this.cb.onStatus(`Error al cambiar estado LED: ${(e as Error).message}`, 'error');
    } finally {
      await this.getLedOn();
    }
  }

  /** Obtiene el modo LED actual y todos los parámetros asociados. */
  async getLedMode(): Promise<void> {
    this.cb.onStatus('Obteniendo estado LED...', 'info');
    try {
      const r = await fetch('/command/getLEDDriverMode', { method: 'GET' });
      if (!r.ok) throw new Error('Fallo al obtener estado LED');
      const text = await r.text();
      const match = text.match(/LED Driver mode:\s*(\d+)(?:,\s*SrcMask:\s*(\d+))?/i);
      if (!match) throw new Error('Formato de respuesta inválido');

      const mode = parseInt(match[1]);
      this.currentLedValues.mode = mode;
      const parsed = match[2] !== undefined ? parseInt(match[2]) : this.currentLedValues.srcMask;
      this.currentLedValues.srcMask = Number.isFinite(parsed) ? parsed : 1;
      if (this.ledModeSetSelect) this.ledModeSetSelect.value = String(mode);

      await Promise.all([
        this.getLedStrength(0), this.getLedStrength(1),
        this.getLedPulseWidth(0), this.getLedPulseWidth(1),
        this.getRealPulseWidth(0), this.getRealPulseWidth(1),
      ]);

      this.updateLedControlsUI(mode);
      this.updateRangeDisplay(LED_MODES[mode]?.maxStrength ?? 0);
      this.cb.onStatus('Estado LED y todos los parámetros obtenidos.', 'success');
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[LedController] Error obteniendo estado LED:', msg);
      this.cb.onStatus(`Error obteniendo estado LED: ${msg}`, 'error');
    }
  }

  async setLedMode(): Promise<void> {
    if (!this.ledModeSetSelect) return;
    const mode    = parseInt(this.ledModeSetSelect.value);
    const srcMask = this.currentLedValues.srcMask || 1;

    this.cb.onStatus('Estableciendo modo LED...', 'info');
    try {
      const r = await fetch(`/command/setLedMode?Mode=${mode}&SrcMask=${srcMask}`, { method: 'POST' });
      if (!r.ok) throw new Error('Fallo al establecer modo LED');
      const text = await r.text();
      if (text.includes('successfully')) {
        this.currentLedValues.mode = mode;
        this.cb.onStatus('Modo LED establecido.', 'success');
        await this.refreshAllLedValues();
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error('[LedController] Error estableciendo modo LED:', msg);
      this.cb.onStatus(`Error estableciendo modo LED: ${msg}`, 'error');
    }
  }

  async setLedStrength(workMode: number, strength: number | string): Promise<void> {
    const mode      = this.currentLedValues.mode;
    const maxStreng = LED_MODES[mode]?.maxStrength ?? 0;
    const s         = Math.max(0, Math.min(parseInt(String(strength)), maxStreng));

    try {
      const r = await fetch(`/command/setLedStrength?WorkMode=${workMode}&Strength=${s}`, { method: 'POST' });
      if (!r.ok) throw new Error((await r.text()) || 'Fallo al establecer intensidad LED');
      this.cb.onStatus(`Intensidad LED establecida para workMode ${workMode}.`, 'success');
      await this.refreshAllLedValues();
    } catch (e) {
      this.cb.onStatus(`Error estableciendo intensidad LED: ${(e as Error).message}`, 'error');
    }
  }

  async setLedPulseWidth(workMode: number, pulseWidth: number | string): Promise<void> {
    const pw = Math.max(0, Math.min(parseInt(String(pulseWidth)), 2000));
    try {
      const r = await fetch(`/command/setLedPulseWidth?WorkMode=${workMode}&PulseWidth=${pw}`, { method: 'POST' });
      if (!r.ok) throw new Error((await r.text()) || 'Fallo al establecer ancho de pulso LED');
      this.cb.onStatus(`Ancho de pulso establecido para workMode ${workMode}.`, 'success');
      await this.refreshAllLedValues();
    } catch (e) {
      this.cb.onStatus(`Error estableciendo ancho de pulso: ${(e as Error).message}`, 'error');
    }
  }

  async getLedStrength(workMode: number): Promise<void> {
    try {
      const r = await fetch(`/command/getLEDDriverStrength?workMode=${workMode}`, { method: 'GET', headers: { Accept: 'text/plain' } });
      if (!r.ok) throw new Error('Fallo al obtener fuerza LED');
      const text  = await r.text();
      const match = text.match(/LED Driver strength:\s*(\d+)/i);
      if (!match) throw new Error('Formato de respuesta inválido');
      const strength = parseInt(match[1]);
      if (workMode === 0) {
        this.currentLedValues.strengthContinuous = strength;
        if (this.ledStrengthSetValueContinuous)  this.ledStrengthSetValueContinuous.value  = String(strength);
        if (this.ledStrengthSetSliderContinuous) this.ledStrengthSetSliderContinuous.value = String(strength);
      } else {
        this.currentLedValues.strengthTrigger = strength;
        if (this.ledStrengthSetValueTrigger)  this.ledStrengthSetValueTrigger.value  = String(strength);
        if (this.ledStrengthSetSliderTrigger) this.ledStrengthSetSliderTrigger.value = String(strength);
      }
    } catch (e) {
      console.error(`[LedController] Error obteniendo fuerza LED (${workMode}):`, (e as Error).message);
    }
  }

  async getLedPulseWidth(workMode: number): Promise<void> {
    try {
      const r = await fetch(`/command/getLEDDriverPulseWidth?workMode=${workMode}`, { method: 'GET', headers: { Accept: 'text/plain' } });
      if (!r.ok) throw new Error('Fallo al obtener ancho de pulso LED');
      const text  = await r.text();
      const match = text.match(/LED Driver pulse width:\s*(\d+)/i);
      if (!match) throw new Error('Formato de respuesta inválido');
      const pw = parseInt(match[1]);
      if (workMode === 0) {
        this.currentLedValues.pulseWidthContinuous = pw;
        if (this.ledPulseWidthSetValueContinuous)  this.ledPulseWidthSetValueContinuous.value  = String(pw);
        if (this.ledPulseWidthSetSliderContinuous) this.ledPulseWidthSetSliderContinuous.value = String(pw);
      } else {
        this.currentLedValues.pulseWidthTrigger = pw;
        if (this.ledPulseWidthSetValueTrigger)  this.ledPulseWidthSetValueTrigger.value  = String(pw);
        if (this.ledPulseWidthSetSliderTrigger) this.ledPulseWidthSetSliderTrigger.value = String(pw);
      }
    } catch (e) {
      console.error(`[LedController] Error obteniendo ancho de pulso LED (${workMode}):`, (e as Error).message);
    }
  }

  async getRealPulseWidth(workMode: number): Promise<void> {
    try {
      const r = await fetch(`/command/getCurRealLEDDriverPulseWidth?workMode=${workMode}`, { method: 'GET', headers: { Accept: 'text/plain' } });
      if (!r.ok) throw new Error('Fallo al obtener ancho de pulso real LED');
      const text  = await r.text();
      const match = text.match(/Current real own LED driver pulse width:\s*(\d+)/i);
      if (!match) throw new Error('Formato de respuesta inválido');
      const pw = parseInt(match[1]);
      if (workMode === 0) {
        if (this.ledRealPulseWidthContinuous) this.ledRealPulseWidthContinuous.value = String(pw);
      } else {
        if (this.ledRealPulseWidthTrigger) this.ledRealPulseWidthTrigger.value = String(pw);
      }
      this.cb.onStatus(`Ancho de pulso real LED (${workMode}) obtenido: ${pw}µs`, 'success', 2000);
    } catch (e) {
      console.error(`[LedController] Error obteniendo ancho de pulso real (${workMode}):`, (e as Error).message);
    }
  }

  async refreshAllLedValues(): Promise<void> {
    if (!this.cb.isStreamActive()) return;
    console.log('[LedController] Refreshing all LED parameter values...');
    this.cb.onStatus('Actualizando todos los valores del LED...', 'info');
    try {
      await Promise.all([
        this.getLedStrength(0), this.getLedStrength(1),
        this.getLedPulseWidth(0), this.getLedPulseWidth(1),
        this.getRealPulseWidth(0), this.getRealPulseWidth(1),
      ]);
      this.updateLedControlsUI();
      this.cb.onStatus('Valores del LED sincronizados.', 'success', 2000);
    } catch (e) {
      console.error('[LedController] Error refreshing LED values:', e);
      this.cb.onStatus('Error al sincronizar valores del LED.', 'error');
    }
  }

  // ============================================================
  // UI sync
  // ============================================================

  updateLedLoopUI(): void {
    if (!this.toggleLedOnBtn) return;
    if (this.isLedOn === false) {
      this.toggleLedOnBtn.textContent = 'Encender LED';
      this.toggleLedOnBtn.classList.replace('btn-danger', 'btn-primary');
    } else {
      this.toggleLedOnBtn.textContent = 'Apagar LED';
      this.toggleLedOnBtn.classList.replace('btn-primary', 'btn-danger');
    }
    this.updateLedControlsUI();
  }

  updateLedControlsUI(mode = this.currentLedValues.mode): void {
    const modeVal     = typeof mode === 'number' ? mode : parseInt(String(mode));
    const modeConfig  = LED_MODES[modeVal] ?? LED_MODES[0];
    const maxStrength = modeConfig.maxStrength;

    // Los controles LED son editables si:
    //  a) El LED está apagado (override manual), O
    //  b) Los automatismos están desactivados (AutoTune parado)
    const automaticsOff = this.cb.isAutomaticsEnabled ? !this.cb.isAutomaticsEnabled() : false;
    const manualAllowed = this.isLedOn === false || automaticsOff;
    const canControl    = maxStrength > 0 && this.cb.isStreamActive() && manualAllowed;
    const canMode       = this.cb.isStreamActive() && manualAllowed;

    const opacity = canControl ? '1' : '0.45';
    const pointer  = canControl ? 'auto' : 'none';
    const tip      = canControl
      ? ''
      : manualAllowed
        ? 'Seleccione un modo LED con potencia > 0 para habilitar los controles'
        : 'Desactive automatismos o pulse "Apagar LED" para editar manualmente';

    // Mostrar/ocultar contenedores de intensidad/pulso
    const show = maxStrength > 0 ? 'flex' : 'none';
    if (this.ledStrengthControlsContainer)   { this.ledStrengthControlsContainer.style.display   = show; this.ledStrengthControlsContainer.style.opacity   = opacity; this.ledStrengthControlsContainer.style.pointerEvents   = pointer; }
    if (this.ledPulseWidthControlsContainer) { this.ledPulseWidthControlsContainer.style.display = show; this.ledPulseWidthControlsContainer.style.opacity = opacity; this.ledPulseWidthControlsContainer.style.pointerEvents = pointer; }

    // Botones set strength/pulsewidth
    document.querySelectorAll<HTMLButtonElement>('.btn-set-led-strength, .btn-set-led-pulsewidth').forEach(btn => {
      btn.disabled = !canControl;
      btn.title    = tip;
    });

    // Controles de intensidad continuo/trigger
    this._syncLedInput(this.ledStrengthSetValueContinuous,  this.ledStrengthSetSliderContinuous,  this.currentLedValues.strengthContinuous,  canControl, maxStrength);
    this._syncLedInput(this.ledStrengthSetValueTrigger,     this.ledStrengthSetSliderTrigger,     this.currentLedValues.strengthTrigger,     canControl, maxStrength);

    // Controles de ancho de pulso (max 2000)
    this._syncLedInput(this.ledPulseWidthSetValueContinuous, this.ledPulseWidthSetSliderContinuous, this.currentLedValues.pulseWidthContinuous, canControl, 2000);
    this._syncLedInput(this.ledPulseWidthSetValueTrigger,    this.ledPulseWidthSetSliderTrigger,    this.currentLedValues.pulseWidthTrigger,    canControl, 2000);

    // Modo select + set button
    if (this.setLedModeBtn)   this.setLedModeBtn.disabled   = !canMode;
    if (this.ledModeSetSelect) this.ledModeSetSelect.disabled = !canMode;

    this.updateRangeDisplay(maxStrength);
  }

  updateRangeDisplay(maxStrength: number): void {
    const txt = `0-${maxStrength}`;
    if (this.ledStrengthRangeContinuous) this.ledStrengthRangeContinuous.textContent = txt;
    if (this.ledStrengthRangeTrigger)    this.ledStrengthRangeTrigger.textContent    = txt;
  }

  // ============================================================
  // Polling
  // ============================================================

  startPulseWidthPolling(): void {
    this.pollingInterval = setInterval(async () => {
      if (this.ledDetails && !this.ledDetails.open) return;
      if (this.cb.isStreamActive()) {
        await this.getRealPulseWidth(0);
        await this.getRealPulseWidth(1);
      }
    }, 10000);
  }

  // ============================================================
  // Privado — helpers
  // ============================================================

  private _syncLedInput(
    input:  HTMLInputElement | null,
    slider: HTMLInputElement | null,
    value:  number,
    enabled: boolean,
    max:    number
  ): void {
    const clamped = Math.min(value, max);
    if (input)  { input.disabled  = !enabled; input.value  = String(clamped); }
    if (slider) { slider.disabled = !enabled; slider.max   = String(max); slider.value = String(clamped); }
  }

  /** Sincroniza slider ↔ input numérico con clamp. */
  private syncSliderInput(slider: HTMLInputElement | null, input: HTMLInputElement | null): void {
    if (!slider || !input) return;
    slider.addEventListener('input', () => { input.value = slider.value; });
    input.addEventListener('change', () => {
      let v = parseInt(input.value);
      if (isNaN(v)) v = parseInt(slider.value);
      v = Math.max(parseInt(slider.min || '0'), Math.min(v, parseInt(slider.max)));
      slider.value = String(v);
      input.value  = String(v);
    });
  }

  private attachEventListeners(): void {
    this.toggleLedOnBtn?.addEventListener('click', () => {
      void this.setLedOn(this.isLedOn === false);
    });
    this.getLedModeBtn?.addEventListener('click', () => void this.getLedMode());
    this.setLedModeBtn?.addEventListener('click', () => void this.setLedMode());
    this.ledModeSetSelect?.addEventListener('change', () => {
      const mode = parseInt(this.ledModeSetSelect!.value);
      this.updateLedControlsUI(mode);
    });

    // Botones set intensidad (workMode via data attribute)
    document.querySelectorAll<HTMLButtonElement>('.btn-set-led-strength').forEach(btn => {
      btn.addEventListener('click', () => {
        const wm    = parseInt(btn.getAttribute('data-workmode') ?? '0');
        const value = wm === 0
          ? (this.ledStrengthSetValueContinuous?.value ?? '0')
          : (this.ledStrengthSetValueTrigger?.value    ?? '0');
        void this.setLedStrength(wm, value);
      });
    });

    // Botones set ancho de pulso
    document.querySelectorAll<HTMLButtonElement>('.btn-set-led-pulsewidth').forEach(btn => {
      btn.addEventListener('click', () => {
        const wm    = parseInt(btn.getAttribute('data-workmode') ?? '0');
        const value = wm === 0
          ? (this.ledPulseWidthSetValueContinuous?.value ?? '0')
          : (this.ledPulseWidthSetValueTrigger?.value    ?? '0');
        void this.setLedPulseWidth(wm, value);
      });
    });

    // Sliders ↔ inputs
    this.syncSliderInput(this.ledStrengthSetSliderContinuous,   this.ledStrengthSetValueContinuous);
    this.syncSliderInput(this.ledStrengthSetSliderTrigger,      this.ledStrengthSetValueTrigger);
    this.syncSliderInput(this.ledPulseWidthSetSliderContinuous, this.ledPulseWidthSetValueContinuous);
    this.syncSliderInput(this.ledPulseWidthSetSliderTrigger,    this.ledPulseWidthSetValueTrigger);

    // Actualización inmediata al abrir la sección
    this.ledDetails?.addEventListener('toggle', () => {
      if (this.ledDetails?.open && this.cb.isStreamActive()) {
        void this.getRealPulseWidth(0);
        void this.getRealPulseWidth(1);
      }
    });
  }
}
