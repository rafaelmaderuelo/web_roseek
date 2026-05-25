/**
 * isp-control.ts
 * Tres clases independientes:
 *  - MeteringManager   → canvas ROI de medición sobre el stream
 *  - IspController     → gamma/HDR/contraste/brillo/saturación/enhancement/denoise/WB
 *  - AdvancedController → workmode/rawformat/resolución/framerate/H.264/filtro óptico/IO
 */

import type { IspValues, AbsRect, Rect, StatusType } from './types/index.js';

// ============================================================
// Helpers internos
// ============================================================

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================
// MeteringManager — callbacks
// ============================================================

export interface MeteringCallbacks {
  onStatus:                (msg: string, type: StatusType, timeout?: number) => void;
  getRoiMappingInfo:       () => { scale: number; offsetX: number; offsetY: number } | null;
  getCoordsOnOriginalStream: (event: MouseEvent) => { x: number; y: number } | null;
  getCurrentZoomLevel:     () => number;
  getPanOffset:            () => { x: number; y: number };
}

// ============================================================
// MeteringManager
// ============================================================

export class MeteringManager {
  // --- Estado ---
  public meteringRegion:   Rect = { x: 0, y: 0, w: 0, h: 0 };
  public sensorResolution: { w: number; h: number } = { w: 0, h: 0 };
  private isMeteringEditing  = false;
  private meteringDragStart: { x: number; y: number } | null = null;
  private statsPollingInterval: ReturnType<typeof setInterval> | null = null;

  // --- DOM ---
  private meteringCanvas:    HTMLCanvasElement | null;
  private streamViewport:    HTMLElement | null;
  private meteringDetails:   HTMLDetailsElement | null;
  private meteringEditBtn:   HTMLButtonElement | null;
  private meteringXInput:    HTMLInputElement | null;
  private meteringYInput:    HTMLInputElement | null;
  private meteringWInput:    HTMLInputElement | null;
  private meteringHInput:    HTMLInputElement | null;
  private meteringSensorRes: HTMLElement | null;
  private meteringStatMeanY: HTMLElement | null;
  private meteringStatStd:   HTMLElement | null;
  private meteringStatGv:    HTMLElement | null;
  private meteringStatClipHi: HTMLElement | null;
  // AE metering region
  private aeMeteringX: HTMLInputElement | null;
  private aeMeteringY: HTMLInputElement | null;
  private aeMeteringW: HTMLInputElement | null;
  private aeMeteringH: HTMLInputElement | null;

  private cb: MeteringCallbacks;

  constructor(cb: MeteringCallbacks) {
    this.cb = cb;

    this.meteringCanvas    = document.getElementById('metering-canvas')    as HTMLCanvasElement | null;
    this.streamViewport    = document.getElementById('stream-viewport')    as HTMLElement | null;
    this.meteringDetails   = document.getElementById('metering-details')   as HTMLDetailsElement | null;
    this.meteringEditBtn   = document.getElementById('btn-metering-edit')  as HTMLButtonElement | null;
    this.meteringXInput    = document.getElementById('metering-x')         as HTMLInputElement | null;
    this.meteringYInput    = document.getElementById('metering-y')         as HTMLInputElement | null;
    this.meteringWInput    = document.getElementById('metering-w')         as HTMLInputElement | null;
    this.meteringHInput    = document.getElementById('metering-h')         as HTMLInputElement | null;
    this.meteringSensorRes = document.getElementById('metering-sensor-res') as HTMLElement | null;
    this.meteringStatMeanY = document.getElementById('metering-stat-meany') as HTMLElement | null;
    this.meteringStatStd   = document.getElementById('metering-stat-std')   as HTMLElement | null;
    this.meteringStatGv    = document.getElementById('metering-stat-gv')    as HTMLElement | null;
    this.meteringStatClipHi = document.getElementById('metering-stat-cliphi') as HTMLElement | null;
    this.aeMeteringX       = document.getElementById('ae-metering-x')      as HTMLInputElement | null;
    this.aeMeteringY       = document.getElementById('ae-metering-y')      as HTMLInputElement | null;
    this.aeMeteringW       = document.getElementById('ae-metering-w')      as HTMLInputElement | null;
    this.aeMeteringH       = document.getElementById('ae-metering-h')      as HTMLInputElement | null;

    this.bindCanvasEvents();
  }

  // --- Canvas resize ---
  resizeMeteringCanvas(): void {
    if (!this.meteringCanvas || !this.streamViewport) return;
    const containerRect = this.streamViewport.getBoundingClientRect();
    this.meteringCanvas.width  = containerRect.width;
    this.meteringCanvas.height = containerRect.height;
    this.drawMeteringRegion();
  }

  // --- Draw ---
  drawMeteringRegion(): void {
    if (!this.meteringCanvas) return;
    const ctx = this.meteringCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.meteringCanvas.width, this.meteringCanvas.height);
    if (!this.meteringDetails?.open && !this.isMeteringEditing) return;
    const { x, y, w, h } = this.meteringRegion;
    if (w < 32 || h < 32) return;
    const mapping = this.cb.getRoiMappingInfo();
    if (!mapping) return;
    const panOffset = this.cb.getPanOffset();
    const zoom = this.cb.getCurrentZoomLevel();
    const x1 = ((x - panOffset.x) * zoom * mapping.scale) + mapping.offsetX;
    const y1 = ((y - panOffset.y) * zoom * mapping.scale) + mapping.offsetY;
    const wd = w * zoom * mapping.scale;
    const hd = h * zoom * mapping.scale;
    ctx.strokeStyle = '#00ff66';
    ctx.lineWidth = 2;
    ctx.strokeRect(x1, y1, wd, hd);
    const hs = 8;
    ctx.fillStyle = '#00ff66';
    ([[x1, y1], [x1 + wd, y1], [x1, y1 + hd], [x1 + wd, y1 + hd]] as [number, number][]).forEach(([hx, hy]) => {
      ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
    });
  }

  // --- Load from API ---
  async loadMeteringRegion(): Promise<void> {
    try {
      const res = await fetch('/camera/getMeteringRegion');
      if (!res.ok) return;
      const data = await res.json() as {
        status: string; X: number; Y: number; Width: number; Height: number;
        sensorWidth?: number; sensorHeight?: number; autoTuneEnabled?: boolean;
      };
      if (data.status !== 'ok') return;
      this.meteringRegion = { x: data.X, y: data.Y, w: data.Width, h: data.Height };
      this.sensorResolution = { w: data.sensorWidth ?? 0, h: data.sensorHeight ?? 0 };
      if (this.meteringXInput) this.meteringXInput.value = String(data.X);
      if (this.meteringYInput) this.meteringYInput.value = String(data.Y);
      if (this.meteringWInput) this.meteringWInput.value = String(data.Width);
      if (this.meteringHInput) this.meteringHInput.value = String(data.Height);
      if (this.meteringSensorRes) {
        this.meteringSensorRes.textContent = data.sensorWidth
          ? `${data.sensorWidth}×${data.sensorHeight}` : '--';
      }
      if (this.meteringDetails) {
        this.meteringDetails.style.display = data.autoTuneEnabled ? '' : 'none';
      }
      this.drawMeteringRegion();
    } catch (e) {
      console.error('[Metering] loadMeteringRegion error:', e);
    }
  }

  // --- Toggle edit mode ---
  toggleMeteringEdit(forceOff: boolean | null = null): void {
    this.isMeteringEditing = forceOff === false ? false : !this.isMeteringEditing;
    if (this.meteringEditBtn) {
      this.meteringEditBtn.textContent = this.isMeteringEditing ? 'Cancelar edición' : 'Editar sobre stream';
    }
    if (this.meteringCanvas) {
      this.meteringCanvas.style.pointerEvents = this.isMeteringEditing ? 'auto' : 'none';
      this.meteringCanvas.style.cursor = this.isMeteringEditing ? 'crosshair' : 'default';
    }
  }

  // --- Drag ---
  private startMeteringDrag(event: MouseEvent): void {
    const coords = this.cb.getCoordsOnOriginalStream(event);
    if (!coords) return;
    this.meteringDragStart = coords;
    event.preventDefault();
  }

  private updateMeteringDrag(event: MouseEvent): void {
    if (!this.meteringDragStart) return;
    const coords = this.cb.getCoordsOnOriginalStream(event);
    if (!coords) return;
    const x = Math.min(this.meteringDragStart.x, coords.x);
    const y = Math.min(this.meteringDragStart.y, coords.y);
    const w = Math.abs(coords.x - this.meteringDragStart.x);
    const h = Math.abs(coords.y - this.meteringDragStart.y);
    this.meteringRegion = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    this.drawMeteringRegion();
  }

  private endMeteringDrag(_event: MouseEvent): void {
    if (!this.meteringDragStart) return;
    this.meteringDragStart = null;
    const { w, h } = this.meteringRegion;
    if (w >= 32 && h >= 32) {
      if (this.meteringXInput) this.meteringXInput.value = String(this.meteringRegion.x);
      if (this.meteringYInput) this.meteringYInput.value = String(this.meteringRegion.y);
      if (this.meteringWInput) this.meteringWInput.value = String(this.meteringRegion.w);
      if (this.meteringHInput) this.meteringHInput.value = String(this.meteringRegion.h);
      this.cb.onStatus('Región de medición dibujada. Usa "Aplicar" para enviar.', 'info');
    } else {
      this.cb.onStatus('Región demasiado pequeña (mínimo 32×32 px).', 'warning');
      this.meteringRegion = { x: 0, y: 0, w: 0, h: 0 };
      this.drawMeteringRegion();
    }
    this.toggleMeteringEdit(false);
  }

  private bindCanvasEvents(): void {
    if (!this.meteringCanvas) return;
    this.meteringCanvas.addEventListener('mousedown', e => this.startMeteringDrag(e));
    this.meteringCanvas.addEventListener('mousemove', e => this.updateMeteringDrag(e));
    this.meteringCanvas.addEventListener('mouseup',   e => this.endMeteringDrag(e));
    this.meteringCanvas.addEventListener('mouseleave', e => this.endMeteringDrag(e));
  }

  // --- Apply / Reset ---
  async applyMeteringRegion(persist: boolean): Promise<void> {
    const x = parseInt(this.meteringXInput?.value ?? '0', 10);
    const y = parseInt(this.meteringYInput?.value ?? '0', 10);
    const w = parseInt(this.meteringWInput?.value ?? '0', 10);
    const h = parseInt(this.meteringHInput?.value ?? '0', 10);
    const payload = { Id: 0, X: x, Y: y, Width: w, Height: h, persist };
    console.log('[Metering] applyMeteringRegion → enviando:', JSON.stringify(payload));
    try {
      const res = await fetch('/camera/setMeteringRegion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const rawText = await res.text();
      console.log('[Metering] setMeteringRegion ← respuesta raw:', rawText);
      const data = JSON.parse(rawText) as { status: string; message?: string; persisted?: boolean };
      if (data.status === 'ok') {
        this.meteringRegion = { x, y, w, h };
        this.drawMeteringRegion();
        this.cb.onStatus(
          persist ? `Región guardada en INI (persisted=${data.persisted}).` : 'Región aplicada (no guardada).',
          'success',
        );
      } else {
        this.cb.onStatus(`Error: ${data.message ?? 'desconocido'}`, 'error');
      }
    } catch (e) {
      console.error('[Metering] applyMeteringRegion error:', e);
      this.cb.onStatus('Error de red al aplicar región.', 'error');
    }
  }

  async resetMeteringRegion(): Promise<void> {
    this.meteringRegion = { x: 0, y: 0, w: 0, h: 0 };
    if (this.meteringXInput) this.meteringXInput.value = '0';
    if (this.meteringYInput) this.meteringYInput.value = '0';
    if (this.meteringWInput) this.meteringWInput.value = '0';
    if (this.meteringHInput) this.meteringHInput.value = '0';
    this.drawMeteringRegion();
    await this.applyMeteringRegion(true);
  }

  // --- AE Metering Region ---
  async getAeMeteringRegion(): Promise<void> {
    try {
      const res = await fetch('/camera/getMeteringRegion');
      if (!res.ok) return;
      const data = await res.json() as { status: string; X: number; Y: number; Width: number; Height: number };
      if (data.status !== 'ok') return;
      if (this.aeMeteringX) this.aeMeteringX.value = String(data.X);
      if (this.aeMeteringY) this.aeMeteringY.value = String(data.Y);
      if (this.aeMeteringW) this.aeMeteringW.value = String(data.Width);
      if (this.aeMeteringH) this.aeMeteringH.value = String(data.Height);
    } catch (e) {
      console.error('[AE Metering] getAeMeteringRegion error:', e);
    }
  }

  async setAeMeteringRegion(): Promise<void> {
    const x = parseInt(this.aeMeteringX?.value ?? '0', 10);
    const y = parseInt(this.aeMeteringY?.value ?? '0', 10);
    const w = parseInt(this.aeMeteringW?.value ?? '0', 10);
    const h = parseInt(this.aeMeteringH?.value ?? '0', 10);
    try {
      const res = await fetch('/camera/setMeteringRegion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Id: 0, X: x, Y: y, Width: w, Height: h, persist: true }),
      });
      const rawText = await res.text();
      const data = JSON.parse(rawText) as { status: string; message?: string; persisted?: boolean };
      if (data.status === 'ok') {
        this.cb.onStatus(`Región AE establecida (persisted=${data.persisted}).`, 'success');
      } else {
        this.cb.onStatus(`Error AE: ${data.message ?? 'desconocido'}`, 'error');
      }
    } catch {
      this.cb.onStatus('Error de red al establecer región AE.', 'error');
    }
  }

  // --- Region Stats polling ---
  startStatsPolling(): void {
    this.stopStatsPolling();
    this.statsPollingInterval = setInterval(() => this.fetchRegionStats(), 2000);
  }

  stopStatsPolling(): void {
    if (this.statsPollingInterval) {
      clearInterval(this.statsPollingInterval);
      this.statsPollingInterval = null;
    }
  }

  private async fetchRegionStats(): Promise<void> {
    const { x, y, w, h } = this.meteringRegion;
    try {
      const res = await fetch(`/camera/getRegionStats?x=${x}&y=${y}&w=${w}&h=${h}`);
      if (!res.ok) return;
      const data = await res.json() as {
        status: string; meanY?: number; stddevY?: number; gv?: number | string; pctClipHigh?: number;
      };
      if (data.status !== 'ok') return;
      if (this.meteringStatMeanY)  this.meteringStatMeanY.textContent  = data.meanY?.toFixed(1)      ?? '--';
      if (this.meteringStatStd)    this.meteringStatStd.textContent    = data.stddevY?.toFixed(1)    ?? '--';
      if (this.meteringStatGv)     this.meteringStatGv.textContent     = String(data.gv             ?? '--');
      if (this.meteringStatClipHi) this.meteringStatClipHi.textContent = data.pctClipHigh?.toFixed(1) ?? '--';
    } catch {
      // silencioso — errores de polling no son críticos
    }
  }
}

// ============================================================
// IspController — callbacks
// ============================================================

export interface IspControlCallbacks {
  onStatus:       (msg: string, type: StatusType, timeout?: number) => void;
  isStreamActive: () => boolean;
  getApiBaseUrl:  () => string;
}

// ============================================================
// IspController
// ============================================================

export class IspController {
  // --- Estado público ---
  public ispValues: IspValues = {
    gamma: 1.0, hdrMode: 0, contrast: 0, brightness: 0,
    saturation: 1.0, imageEnhancement: 0,
    denoiseMode: 0, denoiseLevel: 0,
    wbMode: 0, wbR: 1.0, wbG: 1.0, wbB: 1.0,
    wbRegion: { x: 0, y: 0, width: 0, height: 0 },
    wbAdjustGap: 0,
    fdgMode: 0,
  };
  public ispControlMode: 'gamma' | 'hdr' = 'gamma';

  // --- DOM: modo principal ---
  private ispMainModeSelect: HTMLSelectElement | null;

  // --- DOM: gamma / HDR ---
  private gammaControlsContainer: HTMLElement | null;
  private gammaSlider:   HTMLInputElement | null;
  private gammaValue:    HTMLInputElement | null;
  private setGammaBtn:   HTMLButtonElement | null;
  private hdrControlsContainer: HTMLElement | null;
  private hdrModeSelect: HTMLSelectElement | null;
  private setHdrModeBtn: HTMLButtonElement | null;

  // --- DOM: contrast / brightness ---
  private contrastSlider:  HTMLInputElement | null;
  private contrastValue:   HTMLInputElement | null;
  private setContrastBtn:  HTMLButtonElement | null;
  private contrastReset:   HTMLButtonElement | null;
  private brightnessSlider: HTMLInputElement | null;
  private brightnessValue:  HTMLInputElement | null;
  private setBrightnessBtn: HTMLButtonElement | null;

  // --- DOM: saturation ---
  private saturationSlider: HTMLInputElement | null;
  private saturationValue:  HTMLInputElement | null;

  // --- DOM: enhancement ---
  private imageEnhancementSlider: HTMLInputElement | null;
  private imageEnhancementValue:  HTMLInputElement | null;
  private setImageEnhancementBtn: HTMLButtonElement | null;

  // --- DOM: denoise ---
  private denoiseModeSelect:    HTMLSelectElement | null;
  private setDenoiseModeBtn:    HTMLButtonElement | null;
  private denoiseLevelControls: HTMLElement | null;
  private denoiseLevelSlider:   HTMLInputElement | null;
  private denoiseLevelValue:    HTMLInputElement | null;

  // --- DOM: WB ---
  private wbModeSelect:    HTMLSelectElement | null;
  private setWbModeBtn:    HTMLButtonElement | null;
  private wbRegionText:    HTMLElement | null;
  private wbRgbText:       HTMLElement | null;
  private wbRValueInput:   HTMLInputElement | null;
  private wbGValueInput:   HTMLInputElement | null;
  private wbBValueInput:   HTMLInputElement | null;
  private wbAdjustGapSlider: HTMLInputElement | null;
  private wbAdjustGapValue:  HTMLInputElement | null;
  private setWbAdjustGapBtn: HTMLButtonElement | null;
  private refreshIspValuesBtn: HTMLButtonElement | null;

  // --- DOM: FDG mode ---
  private fdgModeSelect: HTMLSelectElement | null;
  private setFdgModeBtn: HTMLButtonElement | null;
  private getFdgModeBtn: HTMLButtonElement | null;

  private cb: IspControlCallbacks;

  constructor(cb: IspControlCallbacks) {
    this.cb = cb;

    this.ispMainModeSelect = document.getElementById('isp-main-mode-select') as HTMLSelectElement | null;

    this.gammaControlsContainer = document.getElementById('gamma-controls')  as HTMLElement | null;
    this.gammaSlider  = document.getElementById('gamma-slider')  as HTMLInputElement | null;
    this.gammaValue   = document.getElementById('gamma-value')   as HTMLInputElement | null;
    this.setGammaBtn  = document.getElementById('set-gamma')     as HTMLButtonElement | null;
    this.hdrControlsContainer = document.getElementById('hdr-controls')  as HTMLElement | null;
    this.hdrModeSelect = document.getElementById('hdr-mode')     as HTMLSelectElement | null;
    this.setHdrModeBtn = document.getElementById('set-hdr-mode') as HTMLButtonElement | null;

    this.contrastSlider  = document.getElementById('contrast-slider')  as HTMLInputElement | null;
    this.contrastValue   = document.getElementById('contrast-value')   as HTMLInputElement | null;
    this.setContrastBtn  = document.getElementById('set-contrast')     as HTMLButtonElement | null;
    this.contrastReset   = document.getElementById('contrast-reset')   as HTMLButtonElement | null;
    this.brightnessSlider = document.getElementById('brightness-slider') as HTMLInputElement | null;
    this.brightnessValue  = document.getElementById('brightness-value')  as HTMLInputElement | null;
    this.setBrightnessBtn = document.getElementById('set-brightness')    as HTMLButtonElement | null;

    this.saturationSlider = document.getElementById('saturation-slider') as HTMLInputElement | null;
    this.saturationValue  = document.getElementById('saturation-value')  as HTMLInputElement | null;

    this.imageEnhancementSlider = document.getElementById('image-enhancement-slider') as HTMLInputElement | null;
    this.imageEnhancementValue  = document.getElementById('image-enhancement-value')  as HTMLInputElement | null;
    this.setImageEnhancementBtn = document.getElementById('set-image-enhancement')    as HTMLButtonElement | null;

    this.denoiseModeSelect    = document.getElementById('denoise-mode')          as HTMLSelectElement | null;
    this.setDenoiseModeBtn    = document.getElementById('set-denoise-mode')      as HTMLButtonElement | null;
    this.denoiseLevelControls = document.getElementById('denoise-level-controls') as HTMLElement | null;
    this.denoiseLevelSlider   = document.getElementById('denoise-level-slider')  as HTMLInputElement | null;
    this.denoiseLevelValue    = document.getElementById('denoise-level-value')   as HTMLInputElement | null;

    this.wbModeSelect    = document.getElementById('wb-mode')          as HTMLSelectElement | null;
    this.setWbModeBtn    = document.getElementById('set-wb-mode')      as HTMLButtonElement | null;
    this.wbRegionText    = document.getElementById('wb-region-text')   as HTMLElement | null;
    this.wbRgbText       = document.getElementById('wb-rgb-text')      as HTMLElement | null;
    this.wbRValueInput   = document.getElementById('wb-r-value')       as HTMLInputElement | null;
    this.wbGValueInput   = document.getElementById('wb-g-value')       as HTMLInputElement | null;
    this.wbBValueInput   = document.getElementById('wb-b-value')       as HTMLInputElement | null;
    this.wbAdjustGapSlider = document.getElementById('wb-adjust-gap-slider') as HTMLInputElement | null;
    this.wbAdjustGapValue  = document.getElementById('wb-adjust-gap-value')  as HTMLInputElement | null;
    this.setWbAdjustGapBtn = document.getElementById('set-wb-adjust-gap')    as HTMLButtonElement | null;
    this.refreshIspValuesBtn = document.getElementById('refresh-isp-values') as HTMLButtonElement | null;

    this.fdgModeSelect = document.getElementById('fdg-mode-select') as HTMLSelectElement | null;
    this.setFdgModeBtn = document.getElementById('btn-set-fdg-mode')  as HTMLButtonElement | null;
    this.getFdgModeBtn = document.getElementById('btn-get-fdg-mode')  as HTMLButtonElement | null;
  }

  // ---- Internals ----

  private async sendISPCommand(command: string, params: Record<string, number | string>): Promise<boolean> {
    if (!this.cb.isStreamActive()) {
      this.cb.onStatus('ISP commands require active stream.', 'warning');
      return Promise.reject('Stream not active');
    }
    const apiBaseUrl = this.cb.getApiBaseUrl();
    if (!apiBaseUrl) return Promise.reject('API URL not configured');

    const urlParams = new URLSearchParams(
      Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))
    ).toString();
    const endpoint = `${apiBaseUrl}/${command}?${urlParams}`;
    const commandName = command.replace(/^set/i, '');

    console.log(`Sending ISP command: POST ${endpoint}`);
    this.cb.onStatus(`Setting ${commandName}...`, 'info');
    try {
      const response = await fetch(endpoint, { method: 'POST', mode: 'cors' });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API error ${response.status}: ${errorText || 'Unknown'}`);
      }
      const responseText = await response.text();
      if (responseText.toLowerCase().includes('successfully') || responseText.toLowerCase().includes('ok')) {
        this.cb.onStatus(`${commandName} set successfully.`, 'success', 2000);
        return true;
      } else {
        console.warn(`ISP command ${command} response OK but content unexpected: ${responseText}`);
        this.cb.onStatus(`${commandName} command sent, check response.`, 'info');
        return false;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`Error setting ${command}:`, msg);
      this.cb.onStatus(`Error setting ${commandName}: ${msg}`, 'error');
      return Promise.reject(error);
    }
  }

  private async fetchAndParseISP<T>(
    command: string,
    regex: RegExp,
    valueProcessor: (match: RegExpMatchArray) => T,
    errorMsg: string,
    successProcessor: (value: T) => void,
  ): Promise<boolean> {
    try {
      const apiBaseUrl = this.cb.getApiBaseUrl();
      const response = await fetch(`${apiBaseUrl}/${command}`, { method: 'GET', mode: 'cors' });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText || 'Unknown'}`);
      }
      const text = await response.text();
      const match = text.match(regex);
      if (match) {
        const values = valueProcessor(match);
        successProcessor(values);
        return true;
      } else {
        throw new Error(`Invalid response format: "${text}"`);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`Error getting ${command}:`, msg);
      this.cb.onStatus(`Error getting ${errorMsg}: ${msg}`, 'error');
      return false;
    }
  }

  // ---- Individual Get methods ----

  async getGamma():              Promise<void> { await this.fetchAndParseISP('getGamma',              /Gamma:\s*([\d.]+)/i, m => parseFloat(m[1]), 'Gamma', v => { this.ispValues.gamma = v; }); }
  async getHDRMode():            Promise<void> { await this.fetchAndParseISP('getHDRMode',            /HDRMode:\s*(\d+)/i,  m => parseInt(m[1]),  'HDR Mode', v => { this.ispValues.hdrMode = v; }); }
  async getContrast():           Promise<void> { await this.fetchAndParseISP('getContrast',           /Contrast:\s*(-?[\d.]+)/i, m => parseFloat(m[1]), 'Contrast', v => { this.ispValues.contrast = v; }); }
  async getBrightness():         Promise<void> { await this.fetchAndParseISP('getBrightness',         /Brightness:\s*(-?\d+)/i,  m => parseInt(m[1]), 'Brightness', v => { this.ispValues.brightness = v; }); }
  async getSaturation():         Promise<void> { await this.fetchAndParseISP('getColorSaturation',    /Color saturation:\s*([\d.]+)/i, m => parseFloat(m[1]), 'Saturation', v => { this.ispValues.saturation = v; }); }
  async getImageEnhancement():   Promise<void> { await this.fetchAndParseISP('getEnhancementLevel',   /Enhancement level:\s*(\d+)/i,   m => parseInt(m[1]), 'Image Enhancement', v => { this.ispValues.imageEnhancement = v; }); }
  async getDenoiseMode():        Promise<void> { await this.fetchAndParseISP('getDenoiseMode',        /DenoiseMode:\s*(\d+),\s*Level:\s*(\d+)/i, m => ({ mode: parseInt(m[1]), level: parseInt(m[2]) }), 'Denoise Mode/Level', v => { this.ispValues.denoiseMode = v.mode; this.ispValues.denoiseLevel = v.level; }); }
  async getWhiteBalanceMode():   Promise<void> { await this.fetchAndParseISP('getWhiteBalanceMode',   /WhiteBalanceMode:\s*(\d+),\s*R:\s*([\d.]+),\s*G:\s*([\d.]+),\s*B:\s*([\d.]+)/i, m => ({ mode: parseInt(m[1]), r: parseFloat(m[2]), g: parseFloat(m[3]), b: parseFloat(m[4]) }), 'White Balance Mode/RGB', v => { this.ispValues.wbMode = v.mode; this.ispValues.wbR = v.r; this.ispValues.wbG = v.g; this.ispValues.wbB = v.b; }); }
  async getWhiteBalanceRegion(): Promise<void> { await this.fetchAndParseISP('getWhiteBalanceRegion', /WhiteBalanceRegion:\s*X:\s*(\d+),\s*Y:\s*(\d+),\s*Width:\s*(\d+),\s*Height:\s*(\d+)/i, m => ({ x: parseInt(m[1]), y: parseInt(m[2]), width: parseInt(m[3]), height: parseInt(m[4]) }), 'White Balance Region', (v: AbsRect) => { this.ispValues.wbRegion = v; }); }
  async getWhiteBalanceAdjustGap(): Promise<void> { await this.fetchAndParseISP('getWhiteBalanceAdjustGap', /WhiteBalanceAdjustGap:\s*(\d+)/i, m => parseInt(m[1]), 'White Balance Adjust Gap', v => { this.ispValues.wbAdjustGap = v; }); }
  async getFDGMode(): Promise<void> { await this.fetchAndParseISP('getFDGMode', /Current FDG mode:\s*(\d+)/i, m => parseInt(m[1]), 'FDG Mode', v => { this.ispValues.fdgMode = v; }); }

  // ---- Refresh all ----

  async refreshISPValues(meteringManager?: MeteringManager): Promise<void> {
    if (!this.cb.isStreamActive()) {
      this.cb.onStatus('Inicie el stream para obtener los valores ISP.', 'warning');
      return;
    }
    this.cb.onStatus('Obteniendo valores ISP...', 'info');
    try {
      await Promise.all([
        this.getGamma(), this.getHDRMode(), this.getContrast(), this.getBrightness(),
        this.getSaturation(), this.getImageEnhancement(), this.getDenoiseMode(),
        this.getWhiteBalanceMode(), this.getWhiteBalanceRegion(), this.getWhiteBalanceAdjustGap(),
        this.getFDGMode(),
      ]);
      this.ispControlMode = this.ispValues.hdrMode !== 0 ? 'hdr' : 'gamma';
      this.updateISPUI();
      this.cb.onStatus('Valores ISP actualizados.', 'success');
    } catch (error) {
      console.error('Error during ISP value refresh:', error);
      this.cb.onStatus('Error al obtener algunos valores ISP.', 'error');
      this.updateISPUI();
    }
    if (meteringManager) {
      await meteringManager.getAeMeteringRegion();
    }
  }

  // ---- Set methods ----

  async setGammaAPI(value: number): Promise<boolean> {
    if (this.ispValues.hdrMode !== 0) {
      this.cb.onStatus('Desactivando HDR (Gamma tiene prioridad)...', 'info');
      try {
        await this.sendISPCommand('setHDRMode', { HDRMode: 0 });
        this.ispValues.hdrMode = 0;
        this.updateISPUI();
      } catch {
        this.cb.onStatus('Error al desactivar HDR antes de ajustar Gamma.', 'error');
        return false;
      }
    }
    try {
      await this.sendISPCommand('setGamma', { Gamma: value });
      this.ispValues.gamma = value;
      return true;
    } catch { return false; }
  }

  async setHDRModeAPI(mode: number): Promise<boolean> {
    if (mode !== 0 && this.ispValues.gamma !== 1.0) {
      this.cb.onStatus('Restableciendo Gamma a 1.0 (HDR tiene prioridad)...', 'info');
      try {
        await this.sendISPCommand('setGamma', { Gamma: 1.0 });
        this.ispValues.gamma = 1.0;
        this.updateISPUI();
      } catch {
        this.cb.onStatus('Error al restablecer Gamma antes de activar HDR.', 'error');
        return false;
      }
    }
    try {
      await this.sendISPCommand('setHDRMode', { HDRMode: mode });
      this.ispValues.hdrMode = mode;
      return true;
    } catch { return false; }
  }

  async setContrastAPI(value: number): Promise<boolean> {
    try { await this.sendISPCommand('setContrast', { Contrast: value }); this.ispValues.contrast = value; return true; }
    catch { return false; }
  }

  async resetContrast(): Promise<void> {
    if (!this.cb.isStreamActive()) { this.cb.onStatus('Inicie el stream para restablecer el contraste.', 'warning'); return; }
    this.cb.onStatus('Restableciendo Contraste...', 'info');
    const success = await this.fetchAndParseISP('resetContrast', /successfully/i, () => true, 'Reset Contrast', () => { /* no-op */ });
    if (success) {
      this.cb.onStatus('Contraste restablecido exitosamente.', 'success');
      await this.getContrast();
      this.updateISPUI();
    }
  }

  async setBrightnessAPI(value: number): Promise<boolean> {
    try { await this.sendISPCommand('setBrightness', { Brightness: value }); this.ispValues.brightness = value; return true; }
    catch { return false; }
  }

  async setSaturationAPI(value: number): Promise<boolean> {
    try { await this.sendISPCommand('setColorSaturation', { Saturation: value }); this.ispValues.saturation = value; return true; }
    catch { return false; }
  }

  async setImageEnhancementAPI(value: number): Promise<boolean> {
    try { await this.sendISPCommand('setEnhancementLevel', { Level: value }); this.ispValues.imageEnhancement = value; return true; }
    catch { return false; }
  }

  async setDenoiseModeAPI(mode: number, level: number): Promise<boolean> {
    const denoiseMode = mode;
    let denoiseLevel = 0;
    if (denoiseMode === 3 || denoiseMode === 4) {
      denoiseLevel = level;
      if (isNaN(denoiseLevel)) { this.cb.onStatus('Nivel Denoise inválido.', 'warning'); return false; }
      denoiseLevel = Math.max(0, Math.min(denoiseLevel, 30));
    }
    try {
      await this.sendISPCommand('setDenoiseMode', { mode: denoiseMode, level: denoiseLevel });
      this.ispValues.denoiseMode  = denoiseMode;
      this.ispValues.denoiseLevel = denoiseLevel;
      this.cb.onStatus('Modo Denoise establecido.', 'success');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error al establecer modo Denoise: ${msg}`, 'error');
      return false;
    }
  }

  async setDenoiseLevelAPI(level: number): Promise<boolean> {
    if (this.ispValues.denoiseMode === 3 || this.ispValues.denoiseMode === 4) {
      try {
        await this.sendISPCommand('setDenoiseMode', { DenoiseMode: this.ispValues.denoiseMode, Level: level });
        this.ispValues.denoiseLevel = level;
        return true;
      } catch { return false; }
    } else {
      this.cb.onStatus('Nivel Denoise solo aplicable en modo Manual. Cambie el modo primero.', 'warning');
      return false;
    }
  }

  async setWhiteBalanceModeAPI(mode: number, r: number, g: number, b: number): Promise<boolean> {
    const params: Record<string, number> = { Mode: mode, R: mode === 2 ? r : 0, G: mode === 2 ? g : 0, B: mode === 2 ? b : 0 };
    try {
      await this.sendISPCommand('setWhiteBalanceMode', params);
      this.ispValues.wbMode = mode;
      if (mode === 2) { this.ispValues.wbR = r; this.ispValues.wbG = g; this.ispValues.wbB = b; }
      else { await this.getWhiteBalanceMode(); }
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error al establecer modo de balance de blancos: ${msg}`, 'error');
      return false;
    }
  }

  async setWhiteBalanceAdjustGapAPI(value: number): Promise<boolean> {
    try { await this.sendISPCommand('setWhiteBalanceAdjustGap', { Gap: value }); this.ispValues.wbAdjustGap = value; return true; }
    catch { return false; }
  }

  async setFDGModeAPI(mode: number): Promise<boolean> {
    const apiBaseUrl = this.cb.getApiBaseUrl();
    try {
      const res = await fetch(`${apiBaseUrl}/setFDGMode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Mode: mode }),
      });
      if (!res.ok) throw new Error(`API error ${res.status}`);
      const text = await res.text();
      if (text.toLowerCase().includes('successfully') || text.toLowerCase().includes('ok')) {
        this.ispValues.fdgMode = mode;
        this.cb.onStatus('FDG mode establecido.', 'success', 2000);
        return true;
      }
      throw new Error(text);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error al establecer FDG mode: ${msg}`, 'error');
      return false;
    }
  }

  async handleSetFdgModeClick(): Promise<void> {
    if (!this.fdgModeSelect) return;
    const mode = parseInt(this.fdgModeSelect.value, 10);
    if (isNaN(mode)) { this.cb.onStatus('Modo FDG inválido.', 'warning'); return; }
    const success = await this.setFDGModeAPI(mode);
    if (success) this.updateISPUI();
  }

  async handleGetFdgModeClick(): Promise<void> {
    await this.getFDGMode();
    this.updateISPUI();
  }

  // ---- Click handlers ----

  async handleIspModeChange(): Promise<void> {
    if (!this.ispMainModeSelect) return;
    const newMode = this.ispMainModeSelect.value as 'gamma' | 'hdr';
    const oldMode = this.ispControlMode;
    if (newMode === oldMode) return;
    this.ispControlMode = newMode;
    this.cb.onStatus(`Cambiando a modo ${newMode}. Aplicando valores por defecto del modo anterior...`, 'info');
    let resetSuccess = true;
    try {
      if (oldMode === 'gamma' && newMode === 'hdr') {
        if (this.ispValues.gamma !== 1.0) {
          await this.sendISPCommand('setGamma', { Gamma: 1.0 });
          this.ispValues.gamma = 1.0;
        }
        await this.sendISPCommand('setHDRMode', { HDRMode: 2 });
        this.ispValues.hdrMode = 2;
        if (this.hdrModeSelect) this.hdrModeSelect.value = '2';
      } else if (oldMode === 'hdr' && newMode === 'gamma') {
        if (this.ispValues.hdrMode !== 0) {
          await this.sendISPCommand('setHDRMode', { HDRMode: 0 });
          this.ispValues.hdrMode = 0;
        }
      }
    } catch (error) {
      resetSuccess = false;
      console.error(`Error resetting previous ISP mode (${oldMode}):`, error);
      this.cb.onStatus(`Error al resetear el modo ISP anterior (${oldMode}).`, 'error');
    }
    this.updateISPUI();
    if (resetSuccess) this.cb.onStatus(`Modo de control ISP cambiado a ${newMode}.`, 'success');
  }

  async handleSetGammaClick(): Promise<void> {
    if (!this.gammaValue) return;
    if (this.ispControlMode !== 'gamma') { this.cb.onStatus('Cambie al modo "Control Gamma" para ajustar Gamma.', 'warning'); return; }
    let value = parseFloat(this.gammaValue.value);
    if (isNaN(value)) { this.cb.onStatus('Valor Gamma inválido.', 'warning'); return; }
    value = parseFloat(Math.max(0.1, Math.min(value, 2.0)).toFixed(1));
    const success = await this.setGammaAPI(value);
    if (success) this.updateISPUI();
  }

  async handleSetHdrModeClick(): Promise<void> {
    if (!this.hdrModeSelect) return;
    if (this.ispControlMode !== 'hdr') { this.cb.onStatus('Cambie al modo "Control HDR" para ajustar HDR.', 'warning'); return; }
    let value = parseInt(this.hdrModeSelect.value);
    if (isNaN(value)) { this.cb.onStatus('Modo HDR inválido.', 'warning'); return; }
    value = Math.max(0, Math.min(value, 3));
    const success = await this.setHDRModeAPI(value);
    if (success) this.updateISPUI();
  }

  async handleSetContrastClick(): Promise<void> {
    if (!this.contrastValue) return;
    let value = parseInt(this.contrastValue.value);
    if (isNaN(value)) { this.cb.onStatus('Valor Contraste inválido.', 'warning'); return; }
    value = Math.max(-100, Math.min(value, 100));
    const success = await this.setContrastAPI(value);
    if (success) this.updateISPUI();
  }

  async handleSetBrightnessClick(): Promise<void> {
    if (!this.brightnessValue) return;
    let value = parseInt(this.brightnessValue.value);
    if (isNaN(value)) { this.cb.onStatus('Valor Brillo inválido.', 'warning'); return; }
    value = Math.max(-150, Math.min(value, 150));
    const success = await this.setBrightnessAPI(value);
    if (success) this.updateISPUI();
  }

  async handleSetSaturationClick(): Promise<void> {
    if (!this.saturationValue) return;
    let value = parseFloat(this.saturationValue.value);
    if (isNaN(value)) { this.cb.onStatus('Valor Saturación inválido.', 'warning'); return; }
    value = Math.max(0, Math.min(value, 6));
    const success = await this.setSaturationAPI(value);
    if (success) this.updateISPUI();
  }

  async handleSetImageEnhancementClick(): Promise<void> {
    if (!this.imageEnhancementValue) return;
    let value = parseInt(this.imageEnhancementValue.value);
    if (isNaN(value)) { this.cb.onStatus('Valor Mejora Imagen inválido.', 'warning'); return; }
    value = Math.max(0, Math.min(value, 100));
    const success = await this.setImageEnhancementAPI(value);
    if (success) this.updateISPUI();
  }

  async handleSetDenoiseModeClick(): Promise<void> {
    if (!this.denoiseModeSelect || !this.denoiseLevelValue) return;
    let mode  = parseInt(this.denoiseModeSelect.value);
    let level = parseInt(this.denoiseLevelValue.value);
    if (isNaN(mode) || isNaN(level)) { this.cb.onStatus('Modo o Nivel Denoise inválido.', 'warning'); return; }
    mode  = Math.max(0, Math.min(mode, 5));
    level = Math.max(0, Math.min(level, 30));
    const success = await this.setDenoiseModeAPI(mode, level);
    if (success) this.updateISPUI();
  }

  async handleSetDenoiseLevelClick(): Promise<void> {
    if (!this.denoiseLevelValue) return;
    let level = parseInt(this.denoiseLevelValue.value);
    if (isNaN(level)) { this.cb.onStatus('Nivel Denoise inválido.', 'warning'); return; }
    level = Math.max(0, Math.min(level, 30));
    const success = await this.setDenoiseLevelAPI(level);
    if (success) this.updateISPUI();
  }

  async handleSetWbModeClick(): Promise<void> {
    if (!this.wbModeSelect) return;
    let mode = parseInt(this.wbModeSelect.value);
    if (isNaN(mode)) { this.cb.onStatus('Modo Balance de Blancos inválido.', 'warning'); return; }
    mode = Math.max(0, Math.min(mode, 3));
    let r = 0, g = 0, b = 0;
    if (mode === 2) {
      if (!this.wbRValueInput || !this.wbGValueInput || !this.wbBValueInput) return;
      r = parseFloat(this.wbRValueInput.value);
      g = parseFloat(this.wbGValueInput.value);
      b = parseFloat(this.wbBValueInput.value);
      if (isNaN(r) || isNaN(g) || isNaN(b)) { this.cb.onStatus('Valores RGB inválidos.', 'warning'); return; }
      r = parseFloat(Math.max(0, Math.min(r, 4.0)).toFixed(1));
      g = parseFloat(Math.max(0, Math.min(g, 4.0)).toFixed(1));
      b = parseFloat(Math.max(0, Math.min(b, 4.0)).toFixed(1));
    }
    const success = await this.setWhiteBalanceModeAPI(mode, r, g, b);
    if (success) this.updateISPUI();
  }

  async handleSetWbAdjustGapClick(): Promise<void> {
    if (!this.wbAdjustGapValue) return;
    let value = parseInt(this.wbAdjustGapValue.value);
    if (isNaN(value)) { this.cb.onStatus('Valor Brecha Ajuste inválido.', 'warning'); return; }
    value = Math.max(0, Math.min(value, 100));
    const success = await this.setWhiteBalanceAdjustGapAPI(value);
    if (success) this.updateISPUI();
  }

  // ---- Sync slider/input ----

  syncIspSliderInput(type: string, fromInput = false): void {
    const slider = document.getElementById(`${type}-slider`) as HTMLInputElement | null;
    const input  = document.getElementById(`${type}-value`)  as HTMLInputElement | null;
    if (!slider || !input) return;

    let value: number;
    const step = parseFloat(slider.step) || 1;
    const decimals = step < 1 ? (step.toString().split('.')[1] ?? '').length : 0;

    if (fromInput) {
      const min = parseFloat(slider.min);
      const max = parseFloat(slider.max);
      value = parseFloat(input.value);
      if (isNaN(value)) value = parseFloat(slider.value);
      value = Math.max(min, Math.min(value, max));
      slider.value = String(value);
      input.value  = value.toFixed(decimals);
    } else {
      value = parseFloat(slider.value);
      input.value = value.toFixed(decimals);
    }

    if (type === 'gamma') {
      const isGammaDefault = parseFloat(value.toFixed(decimals)) === 1.0;
      const streamActive = this.cb.isStreamActive();
      if (this.hdrModeSelect) {
        this.hdrModeSelect.disabled = !isGammaDefault || !streamActive;
        if (!isGammaDefault) this.hdrModeSelect.value = '0';
      }
    }
  }

  handleIspSelectChange(type: string): void {
    const select = document.getElementById(`${type}Select`) as HTMLSelectElement | null;
    if (!select) return;
    const value = parseInt(select.value);
    const streamActive = this.cb.isStreamActive();

    if (type === 'denoiseMode') {
      const showDenoiseLevel = value === 3 || value === 4;
      if (this.denoiseLevelControls) this.denoiseLevelControls.style.display = showDenoiseLevel ? 'flex' : 'none';
      [this.denoiseLevelSlider, this.denoiseLevelValue].forEach(ctrl => {
        if (ctrl) ctrl.disabled = !(showDenoiseLevel && streamActive);
      });
    } else if (type === 'wbMode') {
      const enableWb = value === 2 && streamActive;
      [this.wbRValueInput, this.wbGValueInput, this.wbBValueInput].forEach(ctrl => {
        if (ctrl) ctrl.disabled = !enableWb;
      });
    } else if (type === 'hdrMode') {
      const hdrEnabled = value !== 0;
      if (this.gammaSlider)  this.gammaSlider.disabled  = hdrEnabled || !streamActive;
      if (this.gammaValue)   this.gammaValue.disabled   = hdrEnabled || !streamActive;
      if (this.setGammaBtn)  this.setGammaBtn.disabled  = hdrEnabled || !streamActive;
      if (hdrEnabled) {
        if (this.gammaSlider) this.gammaSlider.value = '1.0';
        if (this.gammaValue)  this.gammaValue.value  = '1.0';
      }
    }
  }

  // ---- Update UI ----

  updateISPUI(): void {
    const streamActive = this.cb.isStreamActive();
    const gammaActive = this.ispControlMode === 'gamma' && streamActive;
    const hdrActive   = this.ispControlMode === 'hdr'   && streamActive;

    if (this.gammaControlsContainer) this.gammaControlsContainer.style.display = this.ispControlMode === 'gamma' ? 'flex' : 'none';
    if (this.gammaSlider)  { this.gammaSlider.value  = String(this.ispValues.gamma);           this.gammaSlider.disabled  = !gammaActive; }
    if (this.gammaValue)   { this.gammaValue.value   = this.ispValues.gamma.toFixed(1);        this.gammaValue.disabled   = !gammaActive; }
    if (this.setGammaBtn)  { this.setGammaBtn.disabled  = !gammaActive; }

    if (this.hdrControlsContainer) this.hdrControlsContainer.style.display = this.ispControlMode === 'hdr' ? 'flex' : 'none';
    if (this.hdrModeSelect) { this.hdrModeSelect.value   = String(this.ispValues.hdrMode); this.hdrModeSelect.disabled = !hdrActive; }
    if (this.setHdrModeBtn) { this.setHdrModeBtn.disabled = !hdrActive; }

    if (this.contrastSlider) { this.contrastSlider.value = String(this.ispValues.contrast); this.contrastSlider.disabled = !streamActive; }
    if (this.contrastValue)  { this.contrastValue.value  = String(this.ispValues.contrast); this.contrastValue.disabled  = !streamActive; }
    if (this.setContrastBtn) { this.setContrastBtn.disabled = !streamActive; }
    if (this.contrastReset)  { this.contrastReset.disabled  = !streamActive; }

    if (this.brightnessSlider) { this.brightnessSlider.value = String(this.ispValues.brightness); this.brightnessSlider.disabled = !streamActive; }
    if (this.brightnessValue)  { this.brightnessValue.value  = String(this.ispValues.brightness); this.brightnessValue.disabled  = !streamActive; }
    if (this.setBrightnessBtn) { this.setBrightnessBtn.disabled = !streamActive; }

    if (this.imageEnhancementSlider) { this.imageEnhancementSlider.value = String(this.ispValues.imageEnhancement); this.imageEnhancementSlider.disabled = !streamActive; }
    if (this.imageEnhancementValue)  { this.imageEnhancementValue.value  = String(this.ispValues.imageEnhancement); this.imageEnhancementValue.disabled  = !streamActive; }
    if (this.setImageEnhancementBtn) { this.setImageEnhancementBtn.disabled = !streamActive; }

    if (this.denoiseModeSelect) { this.denoiseModeSelect.value = String(this.ispValues.denoiseMode); this.denoiseModeSelect.disabled = !streamActive; }
    if (this.setDenoiseModeBtn) { this.setDenoiseModeBtn.disabled = !streamActive; }
    const showDenoiseLevel  = this.ispValues.denoiseMode === 3 || this.ispValues.denoiseMode === 4;
    const enableDenoiseLevel = showDenoiseLevel && streamActive;
    if (this.denoiseLevelControls) { this.denoiseLevelControls.style.display = showDenoiseLevel ? 'flex' : 'none'; }
    if (this.denoiseLevelSlider)   { this.denoiseLevelSlider.value = String(this.ispValues.denoiseLevel); this.denoiseLevelSlider.disabled = !enableDenoiseLevel; }
    if (this.denoiseLevelValue)    { this.denoiseLevelValue.value  = String(this.ispValues.denoiseLevel); this.denoiseLevelValue.disabled  = !enableDenoiseLevel; }

    if (this.wbModeSelect)  { this.wbModeSelect.value   = String(this.ispValues.wbMode); this.wbModeSelect.disabled = !streamActive; }
    if (this.setWbModeBtn)  { this.setWbModeBtn.disabled = !streamActive; }
    if (this.wbRegionText) {
      const r = this.ispValues.wbRegion;
      this.wbRegionText.textContent = typeof r?.x === 'number'
        ? `(${r.x},${r.y},${r.width},${r.height})` : '(Error)';
    }
    const rStr = this.ispValues.wbR.toFixed(1);
    const gStr = this.ispValues.wbG.toFixed(1);
    const bStr = this.ispValues.wbB.toFixed(1);
    if (this.wbRgbText)     this.wbRgbText.textContent = `(${rStr},${gStr},${bStr})`;
    if (this.wbRValueInput) this.wbRValueInput.value = rStr;
    if (this.wbGValueInput) this.wbGValueInput.value = gStr;
    if (this.wbBValueInput) this.wbBValueInput.value = bStr;
    const enableWbControls = this.ispValues.wbMode === 2 && streamActive;
    [this.wbRValueInput, this.wbGValueInput, this.wbBValueInput].forEach(ctrl => {
      if (ctrl) ctrl.disabled = !enableWbControls;
    });

    if (this.wbAdjustGapSlider) { this.wbAdjustGapSlider.value = String(this.ispValues.wbAdjustGap); this.wbAdjustGapSlider.disabled = !streamActive; }
    if (this.wbAdjustGapValue)  { this.wbAdjustGapValue.value  = String(this.ispValues.wbAdjustGap); this.wbAdjustGapValue.disabled  = !streamActive; }
    if (this.setWbAdjustGapBtn) { this.setWbAdjustGapBtn.disabled = !streamActive; }
    if (this.fdgModeSelect) { this.fdgModeSelect.value = String(this.ispValues.fdgMode); this.fdgModeSelect.disabled = !streamActive; }
    if (this.setFdgModeBtn) { this.setFdgModeBtn.disabled = !streamActive; }
    if (this.getFdgModeBtn) { this.getFdgModeBtn.disabled = !streamActive; }
    if (this.refreshIspValuesBtn) { this.refreshIspValuesBtn.disabled = !streamActive; }
    if (this.ispMainModeSelect) {
      this.ispMainModeSelect.value    = this.ispControlMode;
      this.ispMainModeSelect.disabled = !streamActive;
    }
  }
}

// ============================================================
// AdvancedController — callbacks
// ============================================================

export interface AdvancedControlCallbacks {
  onStatus:       (msg: string, type: StatusType, timeout?: number) => void;
  isStreamActive: () => boolean;
  stopStream:     () => void;
  startStream:    () => void;
}

// ============================================================
// AdvancedController
// ============================================================

export class AdvancedController {
  public h264LimitsSet = false;

  // --- DOM: workmode ---
  private workmodeSetSelect:  HTMLSelectElement | null;
  private workmodeValueSpan:  HTMLElement | null;

  // --- DOM: rawformat ---
  private rawformatSetSelect: HTMLSelectElement | null;
  private rawformatValueSpan: HTMLElement | null;

  // --- DOM: resolution ---
  private resolutionModeInput: HTMLInputElement | null;
  private resolutionXInput:    HTMLInputElement | null;
  private resolutionYInput:    HTMLInputElement | null;
  private resolutionCxInput:   HTMLInputElement | null;
  private resolutionCyInput:   HTMLInputElement | null;
  private resolutionValueSpan: HTMLElement | null;
  private maxResolutionValueSpan: HTMLElement | null;

  // --- DOM: framerate ---
  private framerateSetInput:    HTMLInputElement | null;
  private framerateValueSpan:   HTMLElement | null;
  private maxFramerateValueSpan: HTMLElement | null;

  // --- DOM: H.264 ---
  private h264ResolutionSelect:  HTMLSelectElement | null;
  private h264ProfileSelect:     HTMLSelectElement | null;
  private h264FramerateValue:    HTMLInputElement | null;
  private h264FramerateSlider:   HTMLInputElement | null;
  private h264FramerateLimitHint: HTMLElement | null;
  private h264BitrateValue:      HTMLInputElement | null;
  private h264BitrateSlider:     HTMLInputElement | null;
  private h264BitrateLimitHint:  HTMLElement | null;
  private h264GovValue:          HTMLInputElement | null;
  private h264GovSlider:         HTMLInputElement | null;
  private h264GovLimitHint:      HTMLElement | null;

  // --- DOM: optical filter ---
  private opticalFilterStateSelect: HTMLSelectElement | null;
  private opticalFilterStateValue:  HTMLElement | null;

  // --- DOM: illuminator ---
  private illuminatorModeSelect: HTMLSelectElement | null;
  private illuminatorModeValue:  HTMLElement | null;

  // --- DOM: IO ---
  private allOutputIoStateInput: HTMLInputElement | null;
  private inputIoStateValue:     HTMLElement | null;
  private allInputIoStateValue:  HTMLElement | null;
  private inputIoModeSelect:     HTMLSelectElement | null;
  private inputIoModeValue:      HTMLElement | null;

  private cb: AdvancedControlCallbacks;

  constructor(cb: AdvancedControlCallbacks) {
    this.cb = cb;

    this.workmodeSetSelect   = document.getElementById('workmode-set')    as HTMLSelectElement | null;
    this.workmodeValueSpan   = document.getElementById('workmode-value')  as HTMLElement | null;

    this.rawformatSetSelect  = document.getElementById('rawformat-set')   as HTMLSelectElement | null;
    this.rawformatValueSpan  = document.getElementById('rawformat-value') as HTMLElement | null;

    this.resolutionModeInput = document.getElementById('resolution-mode') as HTMLInputElement | null;
    this.resolutionXInput    = document.getElementById('resolution-x')    as HTMLInputElement | null;
    this.resolutionYInput    = document.getElementById('resolution-y')    as HTMLInputElement | null;
    this.resolutionCxInput   = document.getElementById('resolution-cx')   as HTMLInputElement | null;
    this.resolutionCyInput   = document.getElementById('resolution-cy')   as HTMLInputElement | null;
    this.resolutionValueSpan    = document.getElementById('resolution-value')     as HTMLElement | null;
    this.maxResolutionValueSpan = document.getElementById('max-resolution-value') as HTMLElement | null;

    this.framerateSetInput    = document.getElementById('framerate-set')      as HTMLInputElement | null;
    this.framerateValueSpan   = document.getElementById('framerate-value')    as HTMLElement | null;
    this.maxFramerateValueSpan = document.getElementById('max-framerate-value') as HTMLElement | null;

    this.h264ResolutionSelect  = document.getElementById('h264-resolution-select')   as HTMLSelectElement | null;
    this.h264ProfileSelect     = document.getElementById('h264-profile-select')       as HTMLSelectElement | null;
    this.h264FramerateValue    = document.getElementById('h264-framerate-value')      as HTMLInputElement | null;
    this.h264FramerateSlider   = document.getElementById('h264-framerate-slider')     as HTMLInputElement | null;
    this.h264FramerateLimitHint = document.getElementById('h264-framerate-limit-hint') as HTMLElement | null;
    this.h264BitrateValue      = document.getElementById('h264-bitrate-value')        as HTMLInputElement | null;
    this.h264BitrateSlider     = document.getElementById('h264-bitrate-slider')       as HTMLInputElement | null;
    this.h264BitrateLimitHint  = document.getElementById('h264-bitrate-limit-hint')   as HTMLElement | null;
    this.h264GovValue          = document.getElementById('h264-gov-value')            as HTMLInputElement | null;
    this.h264GovSlider         = document.getElementById('h264-gov-slider')           as HTMLInputElement | null;
    this.h264GovLimitHint      = document.getElementById('h264-gov-limit-hint')       as HTMLElement | null;

    this.opticalFilterStateSelect = document.getElementById('optical-filter-state-select') as HTMLSelectElement | null;
    this.opticalFilterStateValue  = document.getElementById('optical-filter-state-value')  as HTMLElement | null;

    this.illuminatorModeSelect = document.getElementById('illuminator-mode-select') as HTMLSelectElement | null;
    this.illuminatorModeValue  = document.getElementById('illuminator-mode-value')  as HTMLElement | null;

    this.allOutputIoStateInput = document.getElementById('all-output-io-state-input') as HTMLInputElement | null;
    this.inputIoStateValue     = document.getElementById('input-io-state-value')      as HTMLElement | null;
    this.allInputIoStateValue  = document.getElementById('all-input-io-state-value')  as HTMLElement | null;
    this.inputIoModeSelect     = document.getElementById('input-io-mode-select')      as HTMLSelectElement | null;
    this.inputIoModeValue      = document.getElementById('input-io-mode-value')       as HTMLElement | null;
  }

  // ---- Shared helper ----

  private async sendCameraCommand(
    endpoint: string,
    method: 'GET' | 'POST',
    body: Record<string, unknown> | null,
    operationName: string,
  ): Promise<string | null> {
    this.cb.onStatus(`Executing ${operationName}...`, 'info');
    try {
      const options: RequestInit = { method, headers: {} };
      if (method === 'POST' && body) {
        (options.headers as Record<string, string>)['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
      }
      const response = await fetch(endpoint, options);
      const responseText = await response.text();
      if (!response.ok) throw new Error(`API error ${response.status}: ${responseText || 'Unknown error'}`);
      this.cb.onStatus(`${operationName} successful: ${responseText}`, 'success');
      return responseText;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`Error in ${operationName}:`, msg);
      this.cb.onStatus(`Error in ${operationName}: ${msg}`, 'error');
      return null;
    }
  }

  // ---- Workmode ----

  async setWorkMode(): Promise<void> {
    if (!this.workmodeSetSelect) return;
    const mode = this.workmodeSetSelect.value;
    if (mode === '' || isNaN(parseInt(mode))) { this.cb.onStatus('Seleccione un modo de trabajo válido.', 'warning'); return; }
    const modeVal = parseInt(mode);
    this.cb.onStatus('Estableciendo modo de trabajo...', 'info');
    try {
      const response = await fetch(`/command/setWorkMode?Mode=${modeVal}`, { method: 'POST' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      if (text.includes('successfully')) { this.cb.onStatus('Modo de trabajo establecido exitosamente.', 'success'); }
      else throw new Error(text || 'Failed to set work mode.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error estableciendo modo de trabajo: ${msg}`, 'error');
    }
  }

  async getWorkMode(): Promise<void> {
    this.cb.onStatus('Obteniendo modo de trabajo...', 'info');
    try {
      const response = await fetch('/command/getWorkMode', { method: 'GET' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      const match = text.match(/Work mode:\s*(\d+)/i);
      if (match) {
        const mode = parseInt(match[1]);
        const modeText = mode === 0 ? 'Continuo' : mode === 1 ? 'Trigger' : String(mode);
        if (this.workmodeValueSpan) this.workmodeValueSpan.textContent = modeText;
        this.cb.onStatus('Modo de trabajo obtenido.', 'success');
      } else throw new Error('Invalid response format');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo modo de trabajo: ${msg}`, 'error');
      if (this.workmodeValueSpan) this.workmodeValueSpan.textContent = 'Error';
    }
  }

  // ---- Raw Image Format ----

  async setRawImageFormat(): Promise<void> {
    if (!this.rawformatSetSelect) return;
    const format = this.rawformatSetSelect.value;
    if (format === '' || isNaN(parseInt(format))) { this.cb.onStatus('Seleccione un formato de imagen raw válido.', 'warning'); return; }
    const formatVal = parseInt(format);
    this.cb.onStatus('Estableciendo formato de imagen raw...', 'info');
    try {
      const response = await fetch(`/command/setRawImageFormat?Format=${formatVal}`, { method: 'POST' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      if (text.includes('successfully')) { this.cb.onStatus('Formato de imagen raw establecido exitosamente.', 'success'); }
      else throw new Error(text || 'Failed to set raw image format.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error estableciendo formato de imagen raw: ${msg}`, 'error');
    }
  }

  async getRawImageFormat(): Promise<void> {
    this.cb.onStatus('Obteniendo formato de imagen raw...', 'info');
    try {
      const response = await fetch('/command/getCurRealRawImageFormat', { method: 'GET' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      const match = text.match(/Current real raw image format:\s*(\d+)/i);
      if (match) {
        const format = parseInt(match[1]);
        const formatMap: Record<number, string> = { 0: 'YUV420SP', 1: 'YUV422SP', 2: 'BGR24', 3: 'MONO', 4: 'BAYER', 5: 'MONO16' };
        const formatText = formatMap[format] ?? `Desconocido (${format})`;
        if (this.rawformatValueSpan) this.rawformatValueSpan.textContent = formatText;
        this.cb.onStatus('Formato de imagen raw obtenido.', 'success');
      } else throw new Error('Invalid response format');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo formato de imagen raw: ${msg}`, 'error');
      if (this.rawformatValueSpan) this.rawformatValueSpan.textContent = 'Error';
    }
  }

  // ---- Resolution ----

  async setResolution(): Promise<void> {
    if (!this.resolutionModeInput || !this.resolutionXInput || !this.resolutionYInput || !this.resolutionCxInput || !this.resolutionCyInput) return;
    const mode = this.resolutionModeInput.value;
    const x = this.resolutionXInput.value;
    const y = this.resolutionYInput.value;
    const cx = this.resolutionCxInput.value;
    const cy = this.resolutionCyInput.value;
    if ([mode, x, y, cx, cy].some(v => v === '' || isNaN(parseInt(v)))) {
      this.cb.onStatus('Ingrese valores válidos para la resolución.', 'warning'); return;
    }
    this.cb.onStatus('Estableciendo resolución...', 'info');
    try {
      const response = await fetch(`/command/setResolution?ResolutionMode=${parseInt(mode)}&X=${parseInt(x)}&Y=${parseInt(y)}&CX=${parseInt(cx)}&CY=${parseInt(cy)}`, { method: 'POST' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      if (text.includes('successfully')) { this.cb.onStatus('Resolución establecida exitosamente.', 'success'); }
      else throw new Error(text || 'Failed to set resolution.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error estableciendo resolución: ${msg}`, 'error');
    }
  }

  async getResolution(): Promise<void> {
    this.cb.onStatus('Obteniendo resolución...', 'info');
    try {
      const response = await fetch('/command/getCurRealResolution', { method: 'GET' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      const match = text.match(/Current real resolution: mode=(\d+), x=(\d+), y=(\d+), cx=(\d+), cy=(\d+)/i);
      if (match) {
        if (this.resolutionValueSpan) this.resolutionValueSpan.textContent = `Mode: ${match[1]}, X: ${match[2]}, Y: ${match[3]}, CX: ${match[4]}, CY: ${match[5]}`;
        this.cb.onStatus('Resolución obtenida.', 'success');
      } else throw new Error('Invalid response format');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo resolución: ${msg}`, 'error');
      if (this.resolutionValueSpan) this.resolutionValueSpan.textContent = 'Error';
    }
  }

  async getMaxResolution(): Promise<void> {
    this.cb.onStatus('Obteniendo resolución máxima...', 'info');
    try {
      const response = await fetch('/command/getMaxResolution', { method: 'GET' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      const match = text.match(/Max resolution: width=(\d+), height=(\d+)/i);
      if (match) {
        if (this.maxResolutionValueSpan) this.maxResolutionValueSpan.textContent = `Width: ${match[1]}, Height: ${match[2]}`;
        this.cb.onStatus('Resolución máxima obtenida.', 'success');
      } else throw new Error('Invalid response format');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo resolución máxima: ${msg}`, 'error');
      if (this.maxResolutionValueSpan) this.maxResolutionValueSpan.textContent = 'Error';
    }
  }

  // ---- Framerate ----

  async setFrameRate(): Promise<void> {
    if (!this.framerateSetInput) return;
    const frameRate = this.framerateSetInput.value;
    if (frameRate === '' || isNaN(parseFloat(frameRate))) { this.cb.onStatus('Ingrese un valor válido para la tasa de fotogramas.', 'warning'); return; }
    this.cb.onStatus('Estableciendo tasa de fotogramas...', 'info');
    try {
      const response = await fetch(`/command/setFrameRate?FrameRate=${parseFloat(frameRate)}`, { method: 'POST' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      if (text.includes('successfully')) { this.cb.onStatus('Tasa de fotogramas establecida exitosamente.', 'success'); }
      else throw new Error(text || 'Failed to set frame rate.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error estableciendo tasa de fotogramas: ${msg}`, 'error');
    }
  }

  async getFrameRate(): Promise<void> {
    this.cb.onStatus('Obteniendo tasa de fotogramas...', 'info');
    try {
      const response = await fetch('/command/getFrameRate', { method: 'GET' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      const match = text.match(/Frame rate:\s*([\d.]+)/i);
      if (match) {
        if (this.framerateValueSpan) this.framerateValueSpan.textContent = parseFloat(match[1]).toFixed(2);
        this.cb.onStatus('Tasa de fotogramas obtenida.', 'success');
      } else throw new Error('Invalid response format');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo tasa de fotogramas: ${msg}`, 'error');
      if (this.framerateValueSpan) this.framerateValueSpan.textContent = 'Error';
    }
  }

  async getCurMaxFrameRate(): Promise<void> {
    this.cb.onStatus('Obteniendo tasa de fotogramas máxima actual...', 'info');
    try {
      const response = await fetch('/command/getCurMaxFrameRate', { method: 'GET' });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const text = await response.text();
      const match = text.match(/Current max frame rate:\s*([\d.]+)/i);
      if (match) {
        if (this.maxFramerateValueSpan) this.maxFramerateValueSpan.textContent = parseFloat(match[1]).toFixed(2);
        this.cb.onStatus('Tasa de fotogramas máxima actual obtenida.', 'success');
      } else throw new Error('Invalid response format');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo tasa de fotogramas máxima actual: ${msg}`, 'error');
      if (this.maxFramerateValueSpan) this.maxFramerateValueSpan.textContent = 'Error';
    }
  }

  // ---- H.264 ----

  async setupH264SliderLimits(): Promise<void> {
    this.cb.onStatus('Configurando límites de control H.264...', 'info');
    try {
      const response = await fetch('/command/getCurMaxFrameRate');
      if (!response.ok) throw new Error('Could not fetch max framerate');
      const text = await response.text();
      const match = text.match(/Current max frame rate:\s*([\d.]+)/i);
      const maxFrameRate = match ? parseFloat(match[1]) : 60.0;

      if (this.h264FramerateSlider) { this.h264FramerateSlider.min = '1'; this.h264FramerateSlider.max = String(maxFrameRate); }
      if (this.h264FramerateLimitHint) this.h264FramerateLimitHint.textContent = `1-${maxFrameRate.toFixed(0)} fps`;
      if (this.h264BitrateSlider) { this.h264BitrateSlider.min = '512'; this.h264BitrateSlider.max = '13312'; }
      if (this.h264BitrateLimitHint) this.h264BitrateLimitHint.textContent = '512-13312 kbps';
      if (this.h264GovSlider) { this.h264GovSlider.min = '1'; this.h264GovSlider.max = String(maxFrameRate); }
      if (this.h264GovLimitHint) this.h264GovLimitHint.textContent = `1-${maxFrameRate.toFixed(0)}`;

      this.h264LimitsSet = true;
      this.cb.onStatus('Límites de control H.264 listos.', 'success', 2000);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Error setting up H.264 slider limits:', msg);
      this.cb.onStatus('Error configurando límites H.264.', 'error');
    }
  }

  async getH264Params(): Promise<void> {
    if (!this.cb.isStreamActive()) { this.cb.onStatus('Inicia el stream para obtener los parámetros H.264.', 'warning'); return; }
    if (!this.h264LimitsSet) await this.setupH264SliderLimits();
    this.cb.onStatus('Obteniendo configuración H.264...', 'info');
    try {
      const response = await fetch('/command/getH264Params');
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      const params = await response.json() as {
        width: number; height: number; profileType: number;
        frameRateLimit: number; bitrateLimit: number; govLength: number;
        availableResolutions?: { width: number; height: number }[];
      };
      if (this.h264ResolutionSelect && params.availableResolutions?.length) {
        this.h264ResolutionSelect.innerHTML = '';
        const currentVal = `${params.width}x${params.height}`;
        let matched = false;
        for (const res of params.availableResolutions) {
          const opt = document.createElement('option');
          opt.value = `${res.width}x${res.height}`;
          opt.textContent = `${res.width} x ${res.height}`;
          if (opt.value === currentVal) { opt.selected = true; matched = true; }
          this.h264ResolutionSelect.appendChild(opt);
        }
        if (!matched) {
          const opt = document.createElement('option');
          opt.value = currentVal;
          opt.textContent = `${params.width} x ${params.height}`;
          opt.selected = true;
          this.h264ResolutionSelect.insertBefore(opt, this.h264ResolutionSelect.firstChild);
        }
      }
      if (this.h264ProfileSelect)   this.h264ProfileSelect.value   = String(params.profileType);
      if (this.h264FramerateValue)   this.h264FramerateValue.value  = parseFloat(String(params.frameRateLimit)).toFixed(1);
      if (this.h264FramerateSlider)  this.h264FramerateSlider.value = String(params.frameRateLimit);
      if (this.h264BitrateValue)     this.h264BitrateValue.value    = String(params.bitrateLimit);
      if (this.h264BitrateSlider)    this.h264BitrateSlider.value   = String(params.bitrateLimit);
      if (this.h264GovValue)         this.h264GovValue.value        = String(params.govLength);
      if (this.h264GovSlider)        this.h264GovSlider.value       = String(params.govLength);
      this.cb.onStatus('Configuración H.264 obtenida correctamente.', 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error obteniendo config H.264: ${msg}`, 'error');
    }
  }

  async setH264Params(): Promise<void> {
    if (!this.cb.isStreamActive()) { this.cb.onStatus('Inicia el stream para cambiar los parámetros H.264.', 'warning'); return; }
    if (!this.h264ResolutionSelect || !this.h264ProfileSelect || !this.h264FramerateValue || !this.h264BitrateValue || !this.h264GovValue) return;
    this.cb.onStatus('Aplicando nueva configuración H.264...', 'info');
    try {
      const [w, h] = this.h264ResolutionSelect.value.split('x');
      const newParams = {
        width:          parseInt(w, 10),
        height:         parseInt(h, 10),
        profileType:    parseInt(this.h264ProfileSelect.value, 10),
        frameRateLimit: parseFloat(this.h264FramerateValue.value),
        bitrateLimit:   parseInt(this.h264BitrateValue.value, 10),
        govLength:      parseInt(this.h264GovValue.value, 10),
      };
      const response = await fetch('/command/setH264Params', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newParams),
      });
      if (!response.ok) { const t = await response.text(); throw new Error(`API error ${response.status}: ${t}`); }
      this.cb.onStatus('Parámetros aplicados. Reiniciando stream...', 'info');
      this.cb.stopStream();
      await delay(3000);
      this.cb.startStream();
      await delay(2000);
      await this.getH264Params();
      this.cb.onStatus('Stream reiniciado con la nueva configuración H.264.', 'success', 5000);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.cb.onStatus(`Error aplicando config H.264: ${msg}`, 'error');
    }
  }

  // ---- Optical Filter ----

  async setOpticalFilterState(): Promise<void> {
    if (!this.opticalFilterStateSelect) return;
    const state = parseInt(this.opticalFilterStateSelect.value);
    if (isNaN(state)) { this.cb.onStatus('Invalid filter state selected.', 'warning'); return; }
    await this.sendCameraCommand(`/command/setOpticalFilterState?State=${state}`, 'POST', null, 'Set Optical Filter');
  }

  async getOpticalFilterState(): Promise<void> {
    const result = await this.sendCameraCommand('/command/getOpticalFilterState', 'GET', null, 'Get Optical Filter');
    if (result !== null && this.opticalFilterStateValue) {
      this.opticalFilterStateValue.textContent = result;
      const match = result.match(/(\d+)/);
      if (match && this.opticalFilterStateSelect) this.opticalFilterStateSelect.value = match[1];
    }
  }

  // ---- Illuminator ----

  async setIlluminatorMode(): Promise<void> {
    if (!this.illuminatorModeSelect) return;
    const mode = parseInt(this.illuminatorModeSelect.value);
    if (isNaN(mode)) { this.cb.onStatus('Invalid illuminator mode selected.', 'warning'); return; }
    await this.sendCameraCommand('/command/setIlluminatorMode', 'POST', { id: 0, Mode: mode }, 'Set Illuminator Mode');
  }

  async getIlluminatorMode(): Promise<void> {
    const result = await this.sendCameraCommand('/command/getIlluminatorMode', 'GET', null, 'Get Illuminator Mode');
    if (result !== null && this.illuminatorModeValue) this.illuminatorModeValue.textContent = result;
  }

  // ---- IO Control ----

  async setAllOutputIOState(): Promise<void> {
    if (!this.allOutputIoStateInput) return;
    const state = parseInt(this.allOutputIoStateInput.value);
    if (isNaN(state)) { this.cb.onStatus('Invalid value for All Output IO State.', 'warning'); return; }
    await this.sendCameraCommand(`/command/setAllOutputIOState?State=${state}`, 'POST', null, 'Set All Output IO State');
  }

  async getInputIOState(): Promise<void> {
    const result = await this.sendCameraCommand('/command/getInputIOState', 'GET', null, 'Get Input IO State');
    if (result !== null && this.inputIoStateValue) this.inputIoStateValue.textContent = result;
  }

  async getAllInputIOState(): Promise<void> {
    const result = await this.sendCameraCommand('/command/getAllInputIOState', 'GET', null, 'Get All Input IO States');
    if (result !== null && this.allInputIoStateValue) this.allInputIoStateValue.textContent = result;
  }

  async setInputIOMode(): Promise<void> {
    if (!this.inputIoModeSelect) return;
    const mode = parseInt(this.inputIoModeSelect.value);
    if (isNaN(mode)) { this.cb.onStatus('Invalid input IO mode selected.', 'warning'); return; }
    await this.sendCameraCommand(`/command/setInputIOMode?Mode=${mode}`, 'POST', null, 'Set Input IO Mode');
  }

  async getInputIOMode(): Promise<void> {
    const result = await this.sendCameraCommand('/command/getInputIOMode', 'GET', null, 'Get Input IO Mode');
    if (result !== null && this.inputIoModeValue) this.inputIoModeValue.textContent = result;
  }
}
