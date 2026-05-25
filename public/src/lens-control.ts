/**
 * lens-control.ts
 * Gestiona el lente físico de la cámara: iris, zoom, focus.
 *  - withLensLock: evita operaciones concurrentes
 *  - waitForMotorIdle: polling de estado del motor
 *  - API de bajo nivel: setLensValue, getLensValue, getZoomByFocalLen, getIrisByFNumber
 *  - triggerAutofocus: soporta ROI opcional
 *  - initializeCamera: carga config inicial + llama onCameraReady
 */

import { capitalize } from './ui-utils.js';
import type { LensValues, LensMax, PhysicalRanges, StatusType } from './types/index.js';
import type { RoiManager } from './ui-utils.js';

// ============================================================
// Tipos
// ============================================================

export interface LensControlCallbacks {
  onStatus:       (msg: string, type: StatusType, timeout?: number) => void;
  enableControls: (enabled: boolean) => void;
  isStreamActive: () => boolean;
  isAxlecounter:  () => boolean;
  /** Dimensiones actuales del stream (píxeles). */
  streamDims:     () => { w: number; h: number };
  /**
   * Llamado tras inicializar la cámara con éxito.
   * main.ts lo usa para disparar getLedControlLoopStatus, getExposureMode, etc.
   */
  onCameraReady:  () => Promise<void>;
}

// ============================================================
// LensController
// ============================================================

export class LensController {
  // --- Estado público ---
  public currentValues: LensValues = { iris: 0, zoom: 0, focus: 0, zoomMm: 0, irisFNumber: 0 };
  public max: LensMax = { iris: 100, zoom: 100, focus: 100 };
  public physicalRanges: PhysicalRanges = {
    irisFNumber: { min: 1.5,  max: 22.0 },
    zoomMm:      { min: 16.0, max: 40.0 },
  };

  private isLensBusy = false;

  // --- DOM ---
  private irisSlider:       HTMLInputElement | null;
  private irisValue:        HTMLInputElement | null;
  private irisReset:        HTMLButtonElement | null;
  private irisFNumberInput: HTMLInputElement | null;

  private zoomSlider:  HTMLInputElement | null;
  private zoomValue:   HTMLInputElement | null;
  private zoomReset:   HTMLButtonElement | null;
  private zoomMmInput: HTMLInputElement | null;

  private focusSlider: HTMLInputElement | null;
  private focusValue:  HTMLInputElement | null;
  private focusReset:  HTMLButtonElement | null;

  private autofocusBtn: HTMLButtonElement | null;
  private allResetBtn:  HTMLButtonElement | null;
  private startStreamBtn: HTMLButtonElement | null;

  // --- Dependencias ---
  private roi:  RoiManager;
  private cb:   LensControlCallbacks;

  constructor(roiManager: RoiManager, callbacks: LensControlCallbacks) {
    this.roi = roiManager;
    this.cb  = callbacks;

    this.irisSlider       = document.getElementById('iris-slider')    as HTMLInputElement | null;
    this.irisValue        = document.getElementById('iris-value')     as HTMLInputElement | null;
    this.irisReset        = document.getElementById('iris-reset')     as HTMLButtonElement | null;
    this.irisFNumberInput = document.getElementById('iris-fnumber')   as HTMLInputElement | null;

    this.zoomSlider  = document.getElementById('zoom-slider') as HTMLInputElement  | null;
    this.zoomValue   = document.getElementById('zoom-value')  as HTMLInputElement  | null;
    this.zoomReset   = document.getElementById('zoom-reset')  as HTMLButtonElement | null;
    this.zoomMmInput = document.getElementById('zoom-mm')     as HTMLInputElement  | null;

    this.focusSlider = document.getElementById('focus-slider') as HTMLInputElement  | null;
    this.focusValue  = document.getElementById('focus-value')  as HTMLInputElement  | null;
    this.focusReset  = document.getElementById('focus-reset')  as HTMLButtonElement | null;

    this.autofocusBtn  = document.getElementById('autofocus')  as HTMLButtonElement | null;
    this.allResetBtn   = document.getElementById('all-reset')  as HTMLButtonElement | null;
    this.startStreamBtn= document.getElementById('btn-start-stream') as HTMLButtonElement | null;

    this.attachEventListeners();
  }

  // ============================================================
  // Inicialización de cámara
  // ============================================================

  async initializeCamera(): Promise<void> {
    console.log('[LensController] Initializing camera lens parameters...');
    this.cb.onStatus('Connecting to camera API...', 'info');
    try {
      const [zoomData, irisData, focusData, zoomMmData, irisFNumberData] = await Promise.all([
        this.getLensValue('zoom'),
        this.getLensValue('iris'),
        this.getLensValue('focus'),
        this.getZoomByFocalLen(),
        this.getIrisByFNumber(),
      ]);

      this.max = { zoom: zoomData.max, iris: irisData.max, focus: focusData.max };
      this.physicalRanges.irisFNumber = { min: irisFNumberData.min, max: irisFNumberData.max };
      this.physicalRanges.zoomMm      = { min: zoomMmData.min,      max: zoomMmData.max      };
      this.currentValues = {
        zoom: zoomData.current, iris: irisData.current, focus: focusData.current,
        zoomMm: zoomMmData.current, irisFNumber: irisFNumberData.current,
      };

      this.updateLensLimits();
      this.updateUI();
      this.cb.onStatus('Lens configuration loaded successfully.', 'success');

      console.log('[LensController] Lens init OK — notifying onCameraReady.');
      await this.cb.onCameraReady();
    } catch (error) {
      const msg = (error as Error).message;
      console.error('[LensController] Error during camera initialization:', msg);
      this.cb.onStatus(`Camera Initialization Error: ${msg}`, 'error');
      this.cb.enableControls(false);
      this._setStartBtnEnabled(true);
    }
  }

  // ============================================================
  // Lens lock + motor polling
  // ============================================================

  /**
   * Ejecuta action() con el motor bloqueado.
   * @param consecutiveIdleRequired  Lecturas idle consecutivas (×200ms) para
   *   declarar el motor parado. Default 1 (200ms). Para autofocus usar 10 (2s).
   * @param timeoutMs  Timeout total de la operación completa. Default 16s.
   */
  async withLensLock(
    action: () => Promise<void>,
    consecutiveIdleRequired = 1,
    timeoutMs = 16_000
  ): Promise<void> {
    if (this.isLensBusy) {
      console.warn('[LensController] Lens operation already in progress.');
      this.cb.onStatus('Busy: Another operation is in progress...', 'warning');
      return;
    }

    this.isLensBusy = true;
    const wasStreamActive = this.cb.isStreamActive();
    this.cb.enableControls(false);
    if (!wasStreamActive) this._setStartBtnEnabled(true);

    console.log('[LensController] Lens lock acquired.');
    this.cb.onStatus('Processing lens command...', 'info');

    try {
      // El timeout envuelve action + waitForMotorIdle + updateCurrentValues
      await Promise.race([
        (async () => {
          await action();
          await this.waitForMotorIdle(consecutiveIdleRequired);
          await this.updateCurrentValues();
          this.cb.onStatus('Lens operation successful.', 'success', 2000);
        })(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`Lens operation timed out (${Math.round(timeoutMs / 1000)}s)`)),
            timeoutMs
          )
        ),
      ]);
    } catch (error) {
      const msg = (error as Error).message;
      console.error(`[LensController] Lens operation failed: ${msg}`);
      this.cb.onStatus(`Lens Error: ${msg}`, 'error');
    } finally {
      this.isLensBusy = false;
      if (wasStreamActive) this.cb.enableControls(true);
      else {
        this.cb.enableControls(false);
        this._setStartBtnEnabled(true);
      }
      console.log('[LensController] Lens lock released.');
    }
  }

  /**
   * Espera a que el motor deje de moverse.
   * @param consecutiveIdleRequired  Número de lecturas idle consecutivas
   *   (separadas 200ms) antes de declarar el motor parado. Usar un valor
   *   alto (p.ej. 10 = 2s) para operaciones multifase como autofocus.
   */
  async waitForMotorIdle(consecutiveIdleRequired = 1): Promise<boolean> {
    // Safety net: 300 intentos × 200ms = 60s. El timeout de withLensLock
    // es el límite real de la operación completa.
    const maxAttempts   = 300;
    let attempts        = 0;
    let consecutiveIdle = 0;

    while (attempts < maxAttempts) {
      try {
        if (await this.checkMotorStatus()) {
          consecutiveIdle++;
          if (consecutiveIdle >= consecutiveIdleRequired) {
            console.log(`[LensController] Motor idle (${consecutiveIdle} reads consecutive).`);
            return true;
          }
        } else {
          consecutiveIdle = 0;
        }
      } catch (error) {
        throw new Error(`Failed to check motor status: ${(error as Error).message}`);
      }
      await new Promise(resolve => setTimeout(resolve, 200));
      attempts++;
    }
    throw new Error('Motor status check timed out (60s safety net).');
  }

  async checkMotorStatus(): Promise<boolean> {
    const response = await fetch('/command/getMotorBusyStatus', { method: 'GET' });
    if (!response.ok) throw new Error(`HTTP error ${response.status}`);
    const text  = await response.text();
    const match = text.match(/Motor\s*busy\s*status:\s*(\d+)/i);
    if (!match) throw new Error(`Invalid motor status response format: "${text}"`);
    return parseInt(match[1], 10) === 0;
  }

  async updateCurrentValues(): Promise<void> {
    console.log('[LensController] Updating current lens values...');
    try {
      const [zoomData, irisData, focusData] = await Promise.all([
        this.getLensValue('zoom'),
        this.getLensValue('iris'),
        this.getLensValue('focus'),
      ]);
      this.currentValues = { ...this.currentValues, zoom: zoomData.current, iris: irisData.current, focus: focusData.current };
      this.max           = { zoom: zoomData.max,     iris: irisData.max,     focus: focusData.max   };
      this.updateUI();
      console.log('[LensController] Lens values updated:', this.currentValues);
    } catch (error) {
      const msg = (error as Error).message;
      console.error('[LensController] Failed to update lens values:', msg);
      this.cb.onStatus(`Error updating lens values: ${msg}`, 'error');
    }
  }

  // ============================================================
  // Actualización de UI
  // ============================================================

  updateLensLimits(): void {
    // Iris (steps)
    if (this.irisSlider) this.irisSlider.max = String(this.max.iris);
    if (this.irisValue)  this.irisValue.max  = String(this.max.iris);
    const irisHint = document.getElementById('iris-steps-limit-hint');
    if (irisHint) { irisHint.textContent = `0-${this.max.iris}`; irisHint.title = `Range: 0 to ${this.max.iris}`; }

    // Iris (F-number)
    if (this.irisFNumberInput) {
      this.irisFNumberInput.min = this.physicalRanges.irisFNumber.min.toFixed(1);
      this.irisFNumberInput.max = this.physicalRanges.irisFNumber.max.toFixed(1);
    }
    const irisFF = document.getElementById('iris-fnumber-limit-hint');
    if (irisFF) {
      irisFF.textContent = `${this.physicalRanges.irisFNumber.min.toFixed(1)}-${this.physicalRanges.irisFNumber.max.toFixed(1)}`;
      irisFF.title       = irisFF.textContent;
    }

    // Zoom (steps)
    if (this.zoomSlider) this.zoomSlider.max = String(this.max.zoom);
    if (this.zoomValue)  this.zoomValue.max  = String(this.max.zoom);
    const zoomHint = document.getElementById('zoom-steps-limit-hint');
    if (zoomHint) { zoomHint.textContent = `0-${this.max.zoom}`; zoomHint.title = `Range: 0 to ${this.max.zoom}`; }

    // Zoom (mm)
    if (this.zoomMmInput) {
      this.zoomMmInput.min = this.physicalRanges.zoomMm.min.toFixed(1);
      this.zoomMmInput.max = this.physicalRanges.zoomMm.max.toFixed(1);
    }
    const zoomMmHint = document.getElementById('zoom-mm-limit-hint');
    if (zoomMmHint) {
      zoomMmHint.textContent = `${this.physicalRanges.zoomMm.min.toFixed(1)}-${this.physicalRanges.zoomMm.max.toFixed(1)}`;
      zoomMmHint.title       = zoomMmHint.textContent;
    }

    // Focus (steps)
    if (this.focusSlider) this.focusSlider.max = String(this.max.focus);
    if (this.focusValue)  this.focusValue.max  = String(this.max.focus);
    const focusHint = document.getElementById('focus-steps-limit-hint');
    if (focusHint) { focusHint.textContent = `0-${this.max.focus}`; focusHint.title = `Range: 0 to ${this.max.focus}`; }

    this.updateUI();
  }

  updateUI(): void {
    this.syncControls('iris', this.currentValues.iris, this.currentValues.irisFNumber);
    this.syncControls('zoom', this.currentValues.zoom, this.currentValues.zoomMm);
    if (this.focusSlider) this.focusSlider.value = String(this.currentValues.focus);
    if (this.focusValue)  this.focusValue.value  = String(this.currentValues.focus);
  }

  syncControls(type: 'iris' | 'zoom', stepValue: number | null, physicalValue?: number | null): void {
    if (type === 'iris') {
      if (this.irisSlider && stepValue != null) this.irisSlider.value = String(stepValue);
      if (this.irisValue  && stepValue != null) this.irisValue.value  = String(stepValue);
      if (this.irisFNumberInput) {
        const fv = physicalValue ?? this.currentValues.irisFNumber;
        if (fv != null) this.irisFNumberInput.value = fv.toFixed(1);
      }
    } else {
      if (this.zoomSlider && stepValue != null) this.zoomSlider.value = String(stepValue);
      if (this.zoomValue  && stepValue != null) this.zoomValue.value  = String(stepValue);
      if (this.zoomMmInput) {
        const mv = physicalValue ?? this.currentValues.zoomMm;
        if (mv != null) this.zoomMmInput.value = mv.toFixed(1);
      }
    }
  }

  // ============================================================
  // Slider visual sync (sin llamada API)
  // ============================================================

  private handleSliderVisualUpdate(type: 'iris' | 'zoom' | 'focus'): void {
    if      (type === 'iris'  && this.irisSlider  && this.irisValue)  this.irisValue.value  = this.irisSlider.value;
    else if (type === 'zoom'  && this.zoomSlider  && this.zoomValue)  this.zoomValue.value  = this.zoomSlider.value;
    else if (type === 'focus' && this.focusSlider && this.focusValue) this.focusValue.value = this.focusSlider.value;
  }

  // ============================================================
  // Operaciones de lente (slider / input / F-number / mm)
  // ============================================================

  async updateIris(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.irisSlider) return;
      const steps = parseInt(this.irisSlider.value);
      await this.setLensValue('iris', steps);
      this.currentValues.iris = steps;
      this.syncControls('iris', steps);
      await this.waitForMotorIdle();
      const d = await this.getIrisByFNumber();
      this.currentValues.irisFNumber = d.current;
      this.updateUI();
    });
  }

  async updateZoom(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.zoomSlider) return;
      const steps = parseInt(this.zoomSlider.value);
      await this.setLensValue('zoom', steps);
      this.currentValues.zoom = steps;
      this.syncControls('zoom', steps);
      await this.waitForMotorIdle();
      const d = await this.getZoomByFocalLen();
      this.currentValues.zoomMm = d.current;
      this.updateUI();
    });
  }

  async updateFocus(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.focusSlider) return;
      const v = parseInt(this.focusSlider.value);
      await this.setLensValue('focus', v);
      this.currentValues.focus = v;
      this.syncControls('focus' as 'iris', v); // focus no tiene physical value
      this.updateUI();
    });
  }

  async updateIrisFromInput(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.irisValue) return;
      let steps = parseInt(this.irisValue.value);
      steps = isNaN(steps) ? this.currentValues.iris : Math.max(0, Math.min(steps, this.max.iris));
      await this.setLensValue('iris', steps);
      this.currentValues.iris = steps;
      this.syncControls('iris', steps);
      await this.waitForMotorIdle();
      const d = await this.getIrisByFNumber();
      this.currentValues.irisFNumber = d.current;
      this.updateUI();
    });
  }

  async updateZoomFromInput(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.zoomValue) return;
      let steps = parseInt(this.zoomValue.value);
      steps = isNaN(steps) ? this.currentValues.zoom : Math.max(0, Math.min(steps, this.max.zoom));
      await this.setLensValue('zoom', steps);
      this.currentValues.zoom = steps;
      this.syncControls('zoom', steps);
      await this.waitForMotorIdle();
      const d = await this.getZoomByFocalLen();
      this.currentValues.zoomMm = d.current;
      this.updateUI();
    });
  }

  async updateFocusFromInput(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.focusValue) return;
      let v = parseInt(this.focusValue.value);
      v = isNaN(v) ? this.currentValues.focus : Math.max(0, Math.min(v, this.max.focus));
      await this.setLensValue('focus', v);
      this.currentValues.focus = v;
      if (this.focusSlider) this.focusSlider.value = String(v);
    });
  }

  async updateIrisFromFNumber(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.irisFNumberInput) return;
      const fNumber = parseFloat(this.irisFNumberInput.value);
      if (isNaN(fNumber)) { this.cb.onStatus('Invalid F-number value.', 'warning'); return; }
      await this.setLensValue('IrisByFNumber', fNumber);
      this.currentValues.irisFNumber = fNumber;
      this.syncControls('iris', null, fNumber);
      await this.waitForMotorIdle();
      const d = await this.getLensValue('iris');
      this.currentValues.iris = d.current;
      this.updateUI();
    });
  }

  async updateZoomFromMm(): Promise<void> {
    await this.withLensLock(async () => {
      if (!this.zoomMmInput) return;
      const mm = parseFloat(this.zoomMmInput.value);
      if (isNaN(mm)) { this.cb.onStatus('Invalid mm value.', 'warning'); return; }
      await this.setLensValue('ZoomByFocalLen', mm);
      this.currentValues.zoomMm = mm;
      this.syncControls('zoom', null, mm);
      await this.waitForMotorIdle();
      const d = await this.getLensValue('zoom');
      this.currentValues.zoom = d.current;
      this.updateUI();
    });
  }

  // ============================================================
  // Resets
  // ============================================================

  async resetIris():  Promise<void> { await this.withLensLock(async () => { await this.setLensValue('iris',  Math.floor(this.max.iris  / 2)); }); }
  async resetZoom():  Promise<void> { await this.withLensLock(async () => { await this.setLensValue('zoom',  Math.floor(this.max.zoom  / 2)); }); }
  async resetFocus(): Promise<void> { await this.withLensLock(async () => { await this.setLensValue('focus', Math.floor(this.max.focus / 2)); }); }

  async resetAll(): Promise<void> {
    // 2 lecturas consecutivas idle (400ms) suficientes para movimientos simples
    await this.withLensLock(async () => {
      const iM = Math.floor(this.max.iris  / 2);
      const zM = Math.floor(this.max.zoom  / 2);
      const fM = Math.floor(this.max.focus / 2);
      await this.setLensValue('iris',  iM); await this.waitForMotorIdle(2);
      await this.setLensValue('zoom',  zM); await this.waitForMotorIdle(2);
      await this.setLensValue('focus', fM);
      this.cb.onStatus('All lens values reset.', 'success');
    }, 2);
  }

  // ============================================================
  // Autofocus
  // ============================================================

  async triggerAutofocus(): Promise<void> {
    // Feedback visual inmediato: el botón cambia de texto antes del lock
    const origLabel = this.autofocusBtn?.textContent ?? 'Autofocus ROI';
    if (this.autofocusBtn) {
      this.autofocusBtn.textContent = '⟳ Autofocalizando...';
      this.autofocusBtn.classList.add('btn-busy');
    }

    try {
      await this.withLensLock(async () => {
        const isAxlecounter = this.cb.isAxlecounter();
        const apiBase       = isAxlecounter ? '/command' : '/camera';
        let   apiUrl        = `${apiBase}/autofocus`;
        let   fetchOpts: RequestInit = { method: 'POST' };
        let   msg           = 'full frame';

        const roiSel = this.roi.getSelection();
        const dims   = this.cb.streamDims();

        if (roiSel) {
          const x = Math.min(roiSel.start.x, roiSel.end.x);
          const y = Math.min(roiSel.start.y, roiSel.end.y);
          const w = Math.abs(roiSel.start.x - roiSel.end.x);
          const h = Math.abs(roiSel.start.y - roiSel.end.y);

          if (w >= 10 && h >= 10) {
            apiUrl    = `${apiBase}/autofocusWithRoi`;
            fetchOpts = {
              method:  'POST',
              headers: { 'Content-Type': 'application/json' },
              body:    JSON.stringify({
                RoiX: Math.round(x), RoiY: Math.round(y),
                RoiCX: Math.round(w), RoiCY: Math.round(h),
                streamWidth: dims.w, streamHeight: dims.h,
              }),
            };
            msg = `ROI(X:${Math.round(x)}, Y:${Math.round(y)}, W:${Math.round(w)}, H:${Math.round(h)})`;
          } else {
            console.warn('[LensController] ROI too small, using full frame.');
            this.cb.onStatus('ROI demasiado pequeño, usando cuadro completo.', 'warning');
          }
          this.roi.clear();
        }

        console.log(`[LensController] Autofocus → ${apiUrl} (${msg})`);
        const resp = await fetch(apiUrl, fetchOpts);
        if (!resp.ok) {
          const et = await resp.text();
          throw new Error(`Autofocus API error ${resp.status}: ${et || resp.statusText}`);
        }
        this.cb.onStatus(`Autofocus (${msg}) en curso — motor iniciándose...`, 'info');

        // El firmware tarda un momento en activar el flag MotorBusy tras
        // recibir el comando de autofocus. Sondeamos hasta 2 s esperando que
        // el motor se active; en cuanto lo detectamos salimos para que
        // withLensLock → waitForMotorIdle espere el final real del movimiento.
        // Si en 2 s no se detecta busy (operación muy rápida o cámara que no
        // expone el flag), salimos igualmente — los controles habrán estado
        // bloqueados el tiempo suficiente para ser perceptibles.
        for (let i = 0; i < 10; i++) {
          await new Promise<void>(r => setTimeout(r, 200));
          try {
            const isIdle = await this.checkMotorStatus();
            if (!isIdle) {
              console.log('[LensController] Motor activo detectado — pasando a waitForMotorIdle.');
              break;
            }
          } catch {
            // Error de polling: dejar que waitForMotorIdle lo gestione
            break;
          }
        }
      },
      10,       // 10 × 200ms = 2s de idle continuo para confirmar fin del barrido multifase
      60_000    // 60s timeout total (sube al max + vuelve buscando el foco)
    );
    } finally {
      // Restaurar el botón siempre, incluso si falla o timeout
      if (this.autofocusBtn) {
        this.autofocusBtn.textContent = origLabel;
        this.autofocusBtn.classList.remove('btn-busy');
      }
    }
  }

  // ============================================================
  // API de bajo nivel
  // ============================================================

  async setLensValue(type: string, value: number): Promise<void> {
    let endpoint: string, param: string;

    if (type === 'IrisByFNumber') {
      endpoint = '/command/setIrisByFNumber';
      param    = `FNumber=${value}`;
    } else if (type === 'ZoomByFocalLen') {
      endpoint = '/command/setZoomByFocalLen';
      param    = `FocalLen_mm=${value}`;
    } else {
      endpoint = `/command/set${capitalize(type)}`;
      param    = `DstSteps=${value}`;
    }

    const url = `${endpoint}?${param}`;
    console.log(`[LensController] POST ${url}`);
    const response = await fetch(url, { method: 'POST' });
    if (!response.ok) {
      const et = await response.text();
      throw new Error(`API error ${response.status}: ${et || response.statusText}`);
    }
    const text = await response.text();
    if (!text.includes('successfully')) {
      console.warn(`[LensController] Unexpected set ${type} response: ${text}`);
    }
  }

  async getLensValue(type: string): Promise<{ type: string; current: number; max: number }> {
    const ep = `/command/get${capitalize(type)}`;
    console.log(`[LensController] GET ${ep}`);
    const r = await fetch(ep, { method: 'GET' });
    if (!r.ok) {
      const et = await r.text();
      throw new Error(`API error ${r.status}: ${et || r.statusText}`);
    }
    return this.parseApiResponse(await r.text());
  }

  async getZoomByFocalLen(): Promise<{ current: number; min: number; max: number }> {
    const r = await fetch('/command/getZoomByFocalLen', { method: 'GET' });
    if (!r.ok) throw new Error(`API error ${r.status}`);
    return this.parseZoomMmResponse(await r.text());
  }

  async getIrisByFNumber(): Promise<{ current: number; min: number; max: number }> {
    const r = await fetch('/command/getIrisByFNumber', { method: 'GET' });
    if (!r.ok) throw new Error(`API error ${r.status}`);
    return this.parseIrisFNumberResponse(await r.text());
  }

  // ============================================================
  // Parsers de respuesta
  // ============================================================

  private parseApiResponse(text: string): { type: string; current: number; max: number } {
    const m = text.match(/(\w+)\s+position:\s*(\d+)\s*\/\s*Max:\s*(\d+)/i);
    if (!m) throw new Error(`Invalid API response format: "${text}"`);
    return { type: m[1].toLowerCase(), current: parseInt(m[2]), max: parseInt(m[3]) };
  }

  private parseZoomMmResponse(text: string): { current: number; min: number; max: number } {
    const m = text.match(/Zoom position:\s*([\d.]+)\s*mm\s*\/\s*Min:\s*([\d.]+)\s*mm\s*\/\s*Max:\s*([\d.]+)\s*mm/i);
    if (!m) throw new Error(`Invalid zoom mm response format: "${text}"`);
    return { current: parseFloat(m[1]), min: parseFloat(m[2]), max: parseFloat(m[3]) };
  }

  private parseIrisFNumberResponse(text: string): { current: number; min: number; max: number } {
    const m = text.match(/Iris position:\s*([\d.]+)\s*\/\s*Min:\s*([\d.]+)\s*\/\s*Max:\s*([\d.]+)/i);
    if (!m) throw new Error(`Invalid iris F-number response format: "${text}"`);
    return { current: parseFloat(m[1]), min: parseFloat(m[2]), max: parseFloat(m[3]) };
  }

  // ============================================================
  // Privado — helpers
  // ============================================================

  private _setStartBtnEnabled(enabled: boolean): void {
    if (this.startStreamBtn) {
      this.startStreamBtn.disabled            = !enabled;
      this.startStreamBtn.style.opacity       = enabled ? '1' : '';
      this.startStreamBtn.style.pointerEvents = enabled ? 'auto' : '';
    }
  }

  private attachEventListeners(): void {
    // Sliders: actualización visual inmediata (sin API)
    this.irisSlider?.addEventListener('input',  () => this.handleSliderVisualUpdate('iris'));
    this.zoomSlider?.addEventListener('input',  () => this.handleSliderVisualUpdate('zoom'));
    this.focusSlider?.addEventListener('input', () => this.handleSliderVisualUpdate('focus'));

    // Sliders: llamada API al soltar
    this.irisSlider?.addEventListener('change',  () => void this.updateIris());
    this.zoomSlider?.addEventListener('change',  () => void this.updateZoom());
    this.focusSlider?.addEventListener('change', () => void this.updateFocus());

    // Inputs numéricos
    this.irisValue?.addEventListener('change',        () => void this.updateIrisFromInput());
    this.zoomValue?.addEventListener('change',        () => void this.updateZoomFromInput());
    this.focusValue?.addEventListener('change',       () => void this.updateFocusFromInput());
    this.irisFNumberInput?.addEventListener('change', () => void this.updateIrisFromFNumber());
    this.zoomMmInput?.addEventListener('change',      () => void this.updateZoomFromMm());

    // Resets
    this.irisReset?.addEventListener('click',  () => void this.resetIris());
    this.zoomReset?.addEventListener('click',  () => void this.resetZoom());
    this.focusReset?.addEventListener('click', () => void this.resetFocus());
    this.allResetBtn?.addEventListener('click',() => void this.resetAll());

    // Autofocus
    this.autofocusBtn?.addEventListener('click', () => void this.triggerAutofocus());
  }
}
