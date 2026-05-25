/**
 * main.ts — Entry point Vite (IIFE)
 *
 * Instancia todos los módulos, provee callbacks de cruce y registra
 * los event listeners que no maneja cada módulo internamente.
 */

import { showStatus, RoiManager } from './ui-utils.js';
import type { StatusType }         from './types/index.js';
import { StreamManager }          from './stream-manager.js';
import { LensController }         from './lens-control.js';
import { ExposureController }     from './exposure-control.js';
import { LedController }          from './led-control.js';
import { AutomaticsController }   from './automatics-control.js';
import {
  MeteringManager,
  IspController,
  AdvancedController,
} from './isp-control.js';
import { DeviceController } from './device-control.js';
import { HeatController }    from './heat-control.js';
import { DavaoController }   from './davao-control.js';

// ============================================================
// Helpers
// ============================================================

/** URL base para la API de cámara (comando). Recalculada en cada llamada. */
function getApiBaseUrl(): string {
  const { protocol, hostname, port } = window.location;
  return `${protocol}//${hostname}:${port}/command`;
}

/**
 * Habilita o deshabilita todos los controles de cámara.
 * Usa selectores CSS amplios para evitar mantener una lista exhaustiva.
 */
function enableControls(enabled: boolean): void {
  const ids = [
    // Stream
    'btn-stop-stream',
    // ROI
    'btn-select-roi', 'btn-clear-roi',
    // Zoom
    'btn-zoom-reset', 'btn-zoom-2x', 'btn-zoom-4x',
  ];
  const selectors = [
    // Lens
    '#iris-slider', '#iris-value', '#iris-reset', '#iris-fnumber',
    '#zoom-slider', '#zoom-value', '#zoom-reset', '#zoom-mm',
    '#focus-slider', '#focus-value', '#focus-reset', '#autofocus', '#all-reset',
    // Exposure
    '#exposure-mode', '#exposure-time', '#set-exposure-time', '#gain', '#set-gain',
    '#exposure-time-lower-limit', '#set-exposure-time-lower-limit',
    '#exposure-time-upper-limit', '#set-exposure-time-upper-limit',
    '#gain-upper-limit', '#set-gain-upper-limit',
    '#expected-brightness', '#set-expected-brightness',
    // LED
    '#btn-toggle-led-onoff', '#btn-get-led-mode', '#led-mode-set', '#btn-set-led-mode',
    // Automatics
    '#btn-toggle-automatics',
    '.btn-set-led-strength', '.btn-set-led-pulsewidth',
    // Device
    '#btn-fetch-info', '#btn-export-config', '#btn-import-config',
    // Advanced
    '#workmode-set', '#btn-set-workmode', '#btn-get-workmode',
    '#rawformat-set', '#btn-set-rawformat', '#btn-get-rawformat',
    '#resolution-mode', '#resolution-x', '#resolution-y', '#resolution-cx', '#resolution-cy',
    '#btn-set-resolution', '#btn-get-resolution', '#btn-get-max-resolution',
    '#framerate-set', '#btn-set-framerate', '#btn-get-framerate', '#btn-get-max-framerate',
    // ISP
    '#refresh-isp-values',
    '#gamma-slider', '#gamma-value', '#set-gamma', '#hdr-mode', '#set-hdr-mode',
    '#contrast-slider', '#contrast-value', '#set-contrast', '#contrast-reset',
    '#brightness-slider', '#brightness-value', '#set-brightness',
    '#saturation-slider', '#saturation-value', '#set-saturation',
    '#image-enhancement-slider', '#image-enhancement-value', '#set-image-enhancement',
    '#denoise-mode', '#set-denoise-mode', '#denoise-level-slider', '#denoise-level-value',
    '#fdg-mode-select', '#btn-set-fdg-mode', '#btn-get-fdg-mode',
    '#wb-mode', '#set-wb-mode', '#wb-r-value', '#wb-g-value', '#wb-b-value',
    '#wb-adjust-gap-slider', '#wb-adjust-gap-value', '#set-wb-adjust-gap',
    // Filter / IO
    '#optical-filter-state-select', '#btn-set-optical-filter-state', '#btn-get-optical-filter-state',
    '#illuminator-mode-select', '#btn-set-illuminator-mode', '#btn-get-illuminator-mode',
    '#all-output-io-state-input', '#btn-set-all-output-io-state',
    '#btn-get-input-io-state', '#btn-get-all-input-io-state',
    '#input-io-mode-select', '#btn-set-input-io-mode', '#btn-get-input-io-mode',
  ];

  const allSelectors = [
    ...ids.map(id => `#${id}`),
    ...selectors,
  ].join(', ');

  document.querySelectorAll<HTMLElement>(allSelectors).forEach(el => {
    (el as HTMLInputElement | HTMLButtonElement | HTMLSelectElement).disabled = !enabled;
    el.style.opacity       = enabled ? '1'    : '0.5';
    el.style.pointerEvents = enabled ? 'auto' : 'none';
  });

  // Axle counter: workmode siempre bloqueado
  if (window.appConfig?.isAxlecounter) {
    const wm = document.getElementById('workmode-set') as HTMLSelectElement | null;
    const wmbtn = document.getElementById('btn-set-workmode') as HTMLButtonElement | null;
    if (wm)    { wm.disabled    = true; wm.style.opacity    = '0.5'; }
    if (wmbtn) { wmbtn.disabled = true; wmbtn.style.opacity = '0.5'; }
  }
}

// ============================================================
// Bootstrap
// ============================================================

function bootstrap(): void {
  // --- 0. Status helper global ---
  const statusEl = document.getElementById('status-message') as HTMLElement | null;
  const status = (msg: string, type: StatusType, timeout?: number) => {
    if (statusEl) showStatus(statusEl, msg, type, timeout);
  };

  // --- 1. RoiManager ---
  const roiCanvas    = document.getElementById('roi-canvas')      as HTMLCanvasElement | null;
  const viewport     = document.getElementById('stream-viewport') as HTMLElement       | null;

  if (!roiCanvas || !viewport) {
    console.error('FATAL: roi-canvas or stream-viewport not found, aborting init.');
    return;
  }

  const roi = new RoiManager(roiCanvas, viewport, {
    onStatusMsg: (msg, type) => status(msg, type),
  });

  // --- 2. StreamManager ---
  const stream = new StreamManager({
    roiManager: roi,
    callbacks: {
      onStatus:  (msg, type, timeout) => status(msg, type, timeout),
      enableControls,
      onStreamActive: () => onStreamActive(),
      onStreamError:  (t) => onStreamError(t),
      manageExposureUpdates: () => exposure.manageExposureUpdates(),
    },
  });

  // --- 3. LensController ---
  const lens = new LensController(roi, {
    onStatus:       (msg, type, timeout) => status(msg, type, timeout),
    enableControls,
    isStreamActive: () => stream.isStreamActive,
    isAxlecounter:  () => !!(window.appConfig?.isAxlecounter),
    streamDims:     () => ({ w: stream.streamWidth, h: stream.streamHeight }),
    onCameraReady:  async () => {
      await led.getLedOn();
      await automatics.getAutomaticsEnabled();
      await exposure.getExposureMode();
      await led.getLedMode();
      await isp.refreshISPValues(metering);
      await metering.loadMeteringRegion();
    },
  });

  // --- 4. ExposureController ---
  const exposure = new ExposureController({
    onStatus:       (msg, type, timeout) => status(msg, type, timeout),
    isStreamActive: () => stream.isStreamActive,
    getWorkMode:    () => {
      const sel = document.getElementById('workmode-set') as HTMLSelectElement | null;
      return sel ? parseInt(sel.value) || 0 : 0;
    },
  });

  // Declarado antes de LedController para que el callback isAutomaticsEnabled
  // pueda referenciar automatics lazily. La aserción ! garantiza a TypeScript
  // que será asignado antes de cualquier uso real (tras bootstrap()).
  let automatics!: AutomaticsController;

  // --- 5. LedController ---
  const led = new LedController({
    onStatus:            (msg, type, timeout) => status(msg, type, timeout),
    isStreamActive:      () => stream.isStreamActive,
    // Lee el estado de automatismos en tiempo de llamada (tras asignación de automatics)
    isAutomaticsEnabled: () => automatics.isAutomaticsEnabled !== false,
  });

  // --- 5b. AutomaticsController ---
  automatics = new AutomaticsController({
    onStatus:      (msg, type, timeout) => status(msg, type, timeout),
    // Refresca los controles LED cada vez que cambia el estado de automatismos
    onStateChange: () => led.updateLedControlsUI(),
  });

  // --- 6. MeteringManager ---
  const metering = new MeteringManager({
    onStatus:    (msg, type, timeout) => status(msg, type, timeout),
    getRoiMappingInfo:           () => roi.getMappingInfo(),
    getCoordsOnOriginalStream:   (e) => roi.getCoordsOnOriginalStream(e),
    getCurrentZoomLevel:         () => stream.currentZoomLevel,
    getPanOffset:                () => stream.panOffset,
  });

  // --- 7. IspController ---
  const isp = new IspController({
    onStatus:       (msg, type, timeout) => status(msg, type, timeout),
    isStreamActive: () => stream.isStreamActive,
    getApiBaseUrl,
  });

  // --- 8. AdvancedController ---
  const advanced = new AdvancedController({
    onStatus:       (msg, type, timeout) => status(msg, type, timeout),
    isStreamActive: () => stream.isStreamActive,
    stopStream:     () => stream.stopStream(),
    startStream:    () => stream.startStream(),
  });

  // --- 9. DeviceController ---
  const device = new DeviceController({
    onStatus:      (msg, type, timeout) => status(msg, type, timeout),
    getApiBaseUrl,
  });

  // --- 10. HeatController ---
  const heat = new HeatController({
    onStatus:       (msg, type, timeout) => status(msg, type, timeout),
    isStreamActive: () => stream.isStreamActive,
  });

  // --- 11. DavaoController (opcional) ---
  if (window.appConfig?.davaoEnabled) {
    new DavaoController();
  }

  // ============================================================
  // Callbacks cruzados
  // ============================================================

  function onStreamActive(): void {
    // onStreamActive is called internally by StreamManager after stream is established.
    // Trigger initial data fetch for all modules.
    lens.initializeCamera();
    exposure.getExposureMode();
    led.getLedMode();
    led.getLedOn().catch(console.error);
    automatics.getAutomaticsEnabled().catch(console.error);
    isp.refreshISPValues(metering).catch(console.error);
    advanced.getH264Params().catch(console.error);
  }

  function onStreamError(streamType: string): void {
    console.error(`Stream error: ${streamType}`);
    status(`Error loading the ${streamType} stream`, 'error');
  }

  // ============================================================
  // Event listeners — UI buttons not handled by module constructors
  // ============================================================

  // ROI controls
  const selectRoiBtn = document.getElementById('btn-select-roi') as HTMLButtonElement | null;
  const clearRoiBtn  = document.getElementById('btn-clear-roi')  as HTMLButtonElement | null;
  selectRoiBtn?.addEventListener('click',  () => roi.toggleSelection(selectRoiBtn));
  clearRoiBtn?.addEventListener('click',   () => roi.clear(clearRoiBtn));
  window.addEventListener('resize', () => metering.resizeMeteringCanvas());

  // Zoom + pan + ROI mouse events are owned by StreamManager (wired in its constructor).

  // Metering region buttons
  document.getElementById('btn-metering-edit')?.addEventListener('click',  () => metering.toggleMeteringEdit());
  document.getElementById('btn-metering-apply')?.addEventListener('click', () => metering.applyMeteringRegion(false));
  document.getElementById('btn-metering-save')?.addEventListener('click',  () => metering.applyMeteringRegion(true));
  document.getElementById('btn-metering-reset')?.addEventListener('click', () => metering.resetMeteringRegion());
  document.getElementById('btn-ae-metering-get')?.addEventListener('click', () => metering.getAeMeteringRegion());
  document.getElementById('btn-ae-metering-set')?.addEventListener('click', () => metering.setAeMeteringRegion());

  const meteringDetails = document.getElementById('metering-details') as HTMLDetailsElement | null;
  meteringDetails?.addEventListener('toggle', () => {
    if (meteringDetails.open) {
      metering.loadMeteringRegion();
      metering.startStatsPolling();
    } else {
      metering.stopStatsPolling();
      metering.toggleMeteringEdit(false);
      const canvas = document.getElementById('metering-canvas') as HTMLCanvasElement | null;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  });

  // Exposure listeners (supplement ExposureController internal wiring)
  const exposureDetails = document.getElementById('exposure-details') as HTMLDetailsElement | null;
  exposureDetails?.addEventListener('toggle', () => {
    if (exposureDetails.open && stream.isStreamActive && exposure.currentExposureMode === 'auto') {
      exposure.updateAutoExposureValues().catch(console.error);
    }
  });

  // LED details
  const ledDetails = document.getElementById('led-details') as HTMLDetailsElement | null;
  ledDetails?.addEventListener('toggle', () => {
    if (ledDetails.open && stream.isStreamActive) {
      led.getRealPulseWidth(0);
      led.getRealPulseWidth(1);
    }
  });

  // ISP sliders (sync locally, no API call)
  const ispSliderPairs: [string, string][] = [
    ['gamma-slider', 'gamma'], ['gamma-value', 'gamma'],
    ['contrast-slider', 'contrast'], ['contrast-value', 'contrast'],
    ['brightness-slider', 'brightness'], ['brightness-value', 'brightness'],
    ['saturation-slider', 'saturation'], ['saturation-value', 'saturation'],
    ['image-enhancement-slider', 'imageEnhancement'], ['image-enhancement-value', 'imageEnhancement'],
    ['denoise-level-slider', 'denoiseLevel'], ['denoise-level-value', 'denoiseLevel'],
    ['wb-adjust-gap-slider', 'wbAdjustGap'], ['wb-adjust-gap-value', 'wbAdjustGap'],
  ];
  ispSliderPairs.forEach(([id, type]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const fromInput = id.includes('-value');
    el.addEventListener(fromInput ? 'change' : 'input', () => isp.syncIspSliderInput(type, fromInput));
  });

  document.getElementById('denoise-mode')?.addEventListener('change', () => isp.handleIspSelectChange('denoiseMode'));
  document.getElementById('wb-mode')?.addEventListener('change',      () => isp.handleIspSelectChange('wbMode'));
  document.getElementById('isp-main-mode-select')?.addEventListener('change', () => isp.handleIspModeChange());

  document.getElementById('refresh-isp-values')?.addEventListener('click', () => isp.refreshISPValues(metering));
  document.getElementById('set-gamma')?.addEventListener('click',             () => isp.handleSetGammaClick());
  document.getElementById('set-hdr-mode')?.addEventListener('click',         () => isp.handleSetHdrModeClick());
  document.getElementById('set-contrast')?.addEventListener('click',         () => isp.handleSetContrastClick());
  document.getElementById('contrast-reset')?.addEventListener('click',       () => isp.resetContrast());
  document.getElementById('set-brightness')?.addEventListener('click',       () => isp.handleSetBrightnessClick());
  document.getElementById('set-saturation')?.addEventListener('click',       () => isp.handleSetSaturationClick());
  document.getElementById('set-image-enhancement')?.addEventListener('click', () => isp.handleSetImageEnhancementClick());
  document.getElementById('set-denoise-mode')?.addEventListener('click',     () => isp.handleSetDenoiseModeClick());
  document.getElementById('set-wb-mode')?.addEventListener('click',          () => isp.handleSetWbModeClick());
  document.getElementById('set-wb-adjust-gap')?.addEventListener('click',    () => isp.handleSetWbAdjustGapClick());
  document.getElementById('btn-set-fdg-mode')?.addEventListener('click',     () => isp.handleSetFdgModeClick());
  document.getElementById('btn-get-fdg-mode')?.addEventListener('click',     () => isp.handleGetFdgModeClick());

  // Advanced controls
  document.getElementById('btn-set-workmode')?.addEventListener('click',       () => advanced.setWorkMode());
  document.getElementById('btn-get-workmode')?.addEventListener('click',       () => advanced.getWorkMode());
  document.getElementById('btn-set-rawformat')?.addEventListener('click',      () => advanced.setRawImageFormat());
  document.getElementById('btn-get-rawformat')?.addEventListener('click',      () => advanced.getRawImageFormat());
  document.getElementById('btn-set-resolution')?.addEventListener('click',     () => advanced.setResolution());
  document.getElementById('btn-get-resolution')?.addEventListener('click',     () => advanced.getResolution());
  document.getElementById('btn-get-max-resolution')?.addEventListener('click', () => advanced.getMaxResolution());
  document.getElementById('btn-set-framerate')?.addEventListener('click',      () => advanced.setFrameRate());
  document.getElementById('btn-get-framerate')?.addEventListener('click',      () => advanced.getFrameRate());
  document.getElementById('btn-get-max-framerate')?.addEventListener('click',  () => advanced.getCurMaxFrameRate());
  document.getElementById('btn-get-h264-params')?.addEventListener('click',    () => advanced.getH264Params());
  document.getElementById('btn-set-h264-params')?.addEventListener('click',    () => advanced.setH264Params());

  // H.264 slider sync
  (['h264-framerate', 'h264-bitrate', 'h264-gov'] as const).forEach(prefix => {
    const slider = document.getElementById(`${prefix}-slider`) as HTMLInputElement | null;
    const input  = document.getElementById(`${prefix}-value`)  as HTMLInputElement | null;
    if (slider && input) {
      slider.addEventListener('input',  () => { input.value  = slider.value; });
      input.addEventListener('change',  () => { slider.value = input.value;  });
    }
  });

  // Optical filter + IO
  document.getElementById('btn-set-optical-filter-state')?.addEventListener('click', () => advanced.setOpticalFilterState());
  document.getElementById('btn-get-optical-filter-state')?.addEventListener('click', () => advanced.getOpticalFilterState());
  document.getElementById('btn-set-illuminator-mode')?.addEventListener('click',    () => advanced.setIlluminatorMode());
  document.getElementById('btn-get-illuminator-mode')?.addEventListener('click',    () => advanced.getIlluminatorMode());
  document.getElementById('btn-set-all-output-io-state')?.addEventListener('click', () => advanced.setAllOutputIOState());
  document.getElementById('btn-get-input-io-state')?.addEventListener('click',      () => advanced.getInputIOState());
  document.getElementById('btn-get-all-input-io-state')?.addEventListener('click',  () => advanced.getAllInputIOState());
  document.getElementById('btn-set-input-io-mode')?.addEventListener('click',       () => advanced.setInputIOMode());
  document.getElementById('btn-get-input-io-mode')?.addEventListener('click',       () => advanced.getInputIOMode());

  // Device info
  document.getElementById('btn-fetch-info')?.addEventListener('click', () => device.fetchDeviceInfo(0));

  // Export/import config (file operations)
  document.getElementById('btn-export-config')?.addEventListener('click', () => exportConfig(0));
  document.getElementById('btn-import-config')?.addEventListener('click', () => importConfig(0));


  // Profile controls (Host / Cámara) — Información del Dispositivo
  {
    let selectedDevId: number | null = null;
    const profileBtns = document.querySelectorAll<HTMLButtonElement>('.profile-btn');
    const btnSaveProf  = document.getElementById('btn-save-profile') as HTMLButtonElement | null;
    const btnLoadProf  = document.getElementById('btn-load-profile') as HTMLButtonElement | null;
    const profStatusEl = document.getElementById('profile-status');
    const setProfStatus = (msg: string) => { if (profStatusEl) profStatusEl.textContent = msg; };

    profileBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        profileBtns.forEach(b => b.classList.remove('btn-active'));
        btn.classList.add('btn-active');
        selectedDevId = Number(btn.dataset['devid'] ?? '1');
        if (btnSaveProf) btnSaveProf.disabled = false;
        if (btnLoadProf) btnLoadProf.disabled = false;
      });
    });

    btnSaveProf?.addEventListener('click', async () => {
      if (selectedDevId === null) return;
      setProfStatus('Guardando...');
      try {
        const res  = await fetch(`${getApiBaseUrl()}/saveProfile`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ devId: selectedDevId }),
        });
        const text = await res.text();
        setProfStatus(text.includes('success') ? 'Guardado ✓' : 'Error al guardar');
      } catch { setProfStatus('Error de red'); }
      setTimeout(() => setProfStatus(''), 3000);
    });

    btnLoadProf?.addEventListener('click', async () => {
      if (selectedDevId === null) return;
      setProfStatus('Cargando...');
      try {
        const res  = await fetch(`${getApiBaseUrl()}/loadProfile`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ devId: selectedDevId }),
        });
        const text = await res.text();
        if (text.includes('success') || text.includes('loaded')) {
          await exposure.getExposureMode();
          await led.getLedMode();
          await isp.refreshISPValues(metering);
          await metering.loadMeteringRegion();
          setProfStatus('Cargado ✓');
        } else {
          setProfStatus('Error al cargar');
        }
      } catch { setProfStatus('Error de red'); }
      setTimeout(() => setProfStatus(''), 3000);
    });
  }

  // Heat coil
  document.getElementById('btn-get-heatcoil-status')?.addEventListener('click', () => heat.getHeatCoilStatus());
  document.getElementById('btn-apply-heatcoil')?.addEventListener('click',      () => heat.applyHeatCoilParams());
  document.getElementById('heatcoil-mode-select')?.addEventListener('change', () => heat.updateHeatCoilUI());

  const heatOnceSlider = document.getElementById('heatcoil-once-time-slider') as HTMLInputElement | null;
  const heatOnceValue  = document.getElementById('heatcoil-once-time-value')  as HTMLInputElement | null;
  if (heatOnceSlider && heatOnceValue) {
    heatOnceSlider.addEventListener('input',  () => { heatOnceValue.value  = heatOnceSlider.value; });
    heatOnceValue.addEventListener('change',  () => { heatOnceSlider.value = heatOnceValue.value; });
  }

  const heatCoilDetails = document.getElementById('heatcoil-details') as HTMLDetailsElement | null;
  heatCoilDetails?.addEventListener('toggle', () => {
    if (heatCoilDetails.open && stream.isStreamActive) {
      heat.getHeatCoilStatus();
    }
    heat.manageHeatCoilPolling();
  });

  // RTSP URL display
  const rtspSpan = document.getElementById('display-rtsp-url') as HTMLElement | null;
  if (rtspSpan && window.appConfig?.stream?.url) {
    rtspSpan.textContent = window.appConfig.stream.url;
  }

  // ============================================================
  // Initial state
  // ============================================================

  enableControls(false);

  // Enable start stream button regardless
  const startBtn = document.getElementById('btn-start-stream') as HTMLButtonElement | null;
  if (startBtn) {
    startBtn.disabled = false;
    startBtn.style.opacity = '1';
    startBtn.style.pointerEvents = 'auto';
  }

  // Show no-stream text
  const noStreamText = document.querySelector<HTMLElement>('.no-stream');
  if (noStreamText) noStreamText.style.display = 'block';

  // Initialize LED + automatics UI
  led.updateLedControlsUI();
  led.refreshAllLedValues();
  led.updateLedLoopUI();
  led.startPulseWidthPolling();
  automatics.updateUI();

  // Initial camera connect (non-blocking — fails gracefully if no stream yet)
  lens.initializeCamera().catch(() => {
    // initializeCamera handles its own error status
  });

  roi.resize();
  metering.resizeMeteringCanvas();
}

// ============================================================
// Export / import config (simple file download/upload)
// ============================================================

function exportConfig(devId: number): void {
  const filePaths: Record<number, string> = {
    0: 'Host_Parameters.ini',
    1: 'Camera_Parameters.ini',
  };
  const filePath = filePaths[devId] ?? '';
  const url = filePath
    ? `/command/exportConfig?file=${encodeURIComponent(filePath)}&devId=${devId}`
    : `/command/exportConfig?devId=${devId}`;
  window.open(url, '_blank');
}

function importConfig(devId: number): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.ini,.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('devId', String(devId));
    try {
      const res = await fetch('/command/importConfig', { method: 'POST', body: formData });
      if (!res.ok) {
        console.error('Error importing config:', await res.text());
      }
    } catch (err) {
      console.error('Error importing config:', err);
    }
  };
  input.click();
}

// ============================================================
// Entry — expone bootstrap para que el inline script lo llame
// DESPUÉS de que window.appConfig esté disponible.
// ============================================================

(window as Window & typeof globalThis & { __roseekBootstrap?: () => void }).__roseekBootstrap = bootstrap;
