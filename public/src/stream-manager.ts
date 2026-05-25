/**
 * stream-manager.ts
 * Gestiona el ciclo de vida del stream de vídeo:
 *  - WebRTC/WHEP (cámara H.264)
 *  - MJPEG fallback (modo axle counter)
 *  - Zoom UI (digital en viewport) y paneo
 *  - Transformaciones CSS del wrapper del stream
 *
 * No tiene dependencias con otros módulos de features.
 * Se comunica hacia afuera exclusivamente via callbacks.
 */

import type { Point, AppConfig, StatusType } from './types/index.js';
import type { RoiManager } from './ui-utils.js';

// ============================================================
// Tipos locales
// ============================================================

export interface StreamManagerCallbacks {
  /** Se llama cuando el stream está activo y tiene resolución. */
  onStreamActive: () => void;
  /** Se llama cuando el stream falla o se detiene. */
  onStreamError: (streamType: string) => void;
  /** Muestra un mensaje de estado en la UI. */
  onStatus: (msg: string, type: StatusType, timeout?: number) => void;
  /** Habilita/deshabilita los controles de cámara. */
  enableControls: (enabled: boolean) => void;
  /** Detiene/arranca el polling de exposición. */
  manageExposureUpdates: () => void;
}

export interface StreamManagerOptions {
  roiManager: RoiManager;
  callbacks: StreamManagerCallbacks;
}

// ============================================================
// StreamManager
// ============================================================

export class StreamManager {
  // --- DOM ---
  private mjpegStream:          HTMLImageElement | null;
  private h264Stream:           HTMLVideoElement | null;
  private streamViewport:       HTMLElement | null;
  private streamTransformWrapper: HTMLElement | null;
  private noStreamText:         HTMLElement | null;
  private startStreamBtn:       HTMLButtonElement | null;
  private stopStreamBtn:        HTMLButtonElement | null;
  private roiCanvas:            HTMLCanvasElement | null;

  // --- WebRTC ---
  private pc: RTCPeerConnection | null = null;

  // --- Estado público (leído por otros módulos) ---
  public isStreamActive       = false;
  public activeStreamElement: HTMLImageElement | HTMLVideoElement | null = null;
  public streamWidth          = 0;
  public streamHeight         = 0;

  // --- Estado de zoom/pan ---
  public currentZoomLevel = 1.0;
  public panOffset: Point  = { x: 0, y: 0 };
  private isPanning        = false;
  private lastPanPosition: Point = { x: 0, y: 0 };

  // --- Dependencias ---
  private roi:       RoiManager;
  private callbacks: StreamManagerCallbacks;

  constructor(opts: StreamManagerOptions) {
    this.roi       = opts.roiManager;
    this.callbacks = opts.callbacks;

    this.mjpegStream           = document.getElementById('mjpeg-stream')            as HTMLImageElement  | null;
    this.h264Stream            = document.getElementById('h264-stream')             as HTMLVideoElement  | null;
    this.streamViewport        = document.getElementById('stream-viewport')         as HTMLElement       | null;
    this.streamTransformWrapper= document.getElementById('stream-transform-wrapper')as HTMLElement       | null;
    this.noStreamText          = document.querySelector('.no-stream')               as HTMLElement       | null;
    this.startStreamBtn        = document.getElementById('btn-start-stream')        as HTMLButtonElement | null;
    this.stopStreamBtn         = document.getElementById('btn-stop-stream')         as HTMLButtonElement | null;
    this.roiCanvas             = document.getElementById('roi-canvas')              as HTMLCanvasElement | null;

    if (!this.streamViewport)         console.error('FATAL: #stream-viewport not found!');
    if (!this.streamTransformWrapper) console.error('FATAL: #stream-transform-wrapper not found!');
    if (!this.roiCanvas)              console.error('FATAL: #roi-canvas not found!');

    this.attachDomListeners();
  }

  // ============================================================
  // API pública
  // ============================================================

  /** Inicia el stream según la configuración de window.appConfig. */
  startStream(): void {
    console.log('[StreamManager] Starting stream...');
    const streamConfig = window.appConfig?.stream;
    const isAxlecounter = window.appConfig?.isAxlecounter;

    if (!streamConfig?.url || isAxlecounter === undefined) {
      this.callbacks.onStatus('Stream configuration missing.', 'error');
      if (this.noStreamText) this.noStreamText.style.display = 'block';
      return;
    }

    const streamUrl = streamConfig.url;
    this.stopStream();

    if (this.mjpegStream) this.mjpegStream.style.display = 'none';
    if (this.h264Stream)  this.h264Stream.style.display  = 'none';
    if (this.noStreamText) this.noStreamText.style.display = 'block';

    // Reset zoom/pan al iniciar nuevo stream
    this.currentZoomLevel = 1.0;
    this.panOffset        = { x: 0, y: 0 };
    this.syncRoiManagerState();

    if (isAxlecounter) {
      if (this.mjpegStream) {
        this.mjpegStream.src   = streamUrl;
        this.mjpegStream.style.display = 'block';
        this.callbacks.onStatus(`Starting MJPEG stream from ${streamUrl}...`, 'info');
      } else {
        this._onStreamError('MJPEG (element not found)');
      }
      this.callbacks.enableControls(this.isStreamActive);
      this.callbacks.manageExposureUpdates();
    } else {
      if (this.h264Stream) {
        this.h264Stream.style.display = 'block';
        this.initializeWebRTC(streamUrl)
          .then(success => { if (!success) this._onStreamError('WebRTC (init failed)'); })
          .catch(err => this._onStreamError(`WebRTC (${(err as Error).message ?? 'init exception'})`));
      } else {
        this._onStreamError('H264 (element not found)');
        this.isStreamActive = false;
        this.callbacks.enableControls(false);
        this.callbacks.manageExposureUpdates();
      }
    }
  }

  /** Detiene el stream activo y resetea el estado. */
  stopStream(): void {
    console.log('[StreamManager] Stopping stream...');

    if (this.mjpegStream) {
      this.mjpegStream.src           = '';
      this.mjpegStream.style.display = 'none';
    }
    if (this.h264Stream) {
      if (this.pc) { this.pc.close(); this.pc = null; }
      if (this.h264Stream.srcObject) {
        (this.h264Stream.srcObject as MediaStream).getTracks().forEach(t => t.stop());
        this.h264Stream.srcObject = null;
      }
      this.h264Stream.pause();
      this.h264Stream.style.display = 'none';
    }

    this.isStreamActive       = false;
    this.activeStreamElement  = null;

    this.callbacks.enableControls(false);
    this._setStartBtnEnabled(true);
    if (this.noStreamText) this.noStreamText.style.display = 'block';

    // Limpiar canvas ROI
    if (this.roiCanvas) {
      const ctx = this.roiCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.roiCanvas.width, this.roiCanvas.height);
      }
    }
    if (this.streamTransformWrapper) this.streamTransformWrapper.style.transform = '';
    if (this.streamViewport)         this.streamViewport.classList.remove('pannable');

    this.callbacks.onStatus('Stream stopped.', 'info');
    this.callbacks.manageExposureUpdates();
  }

  // ============================================================
  // Zoom UI (digital, en viewport)
  // ============================================================

  setZoom(level: number): void {
    if (!this.isStreamActive) return;
    const mapping = this.getMappingInfo();
    if (!mapping) return;

    const oldLevel = this.currentZoomLevel;
    const newLevel = Math.max(1.0, level);
    if (oldLevel === newLevel) return;

    const vr = this.streamViewport!.getBoundingClientRect();
    const roiSel = this.roi.getSelection();

    let targetX_view: number, targetY_view: number;

    if (roiSel) {
      const cx = (roiSel.start.x + roiSel.end.x) / 2;
      const cy = (roiSel.start.y + roiSel.end.y) / 2;
      const xc = (cx - this.panOffset.x) * oldLevel;
      const yc = (cy - this.panOffset.y) * oldLevel;
      targetX_view = mapping.offsetX + xc * mapping.scale;
      targetY_view = mapping.offsetY + yc * mapping.scale;
    } else {
      targetX_view = vr.width  / 2;
      targetY_view = vr.height / 2;
    }

    this.currentZoomLevel = newLevel;

    if (newLevel === 1.0) {
      this.panOffset = { x: 0, y: 0 };
    } else {
      const xc2 = (targetX_view - mapping.offsetX) / mapping.scale;
      const yc2 = (targetY_view - mapping.offsetY) / mapping.scale;
      const mx  = xc2 / oldLevel + this.panOffset.x;
      const my  = yc2 / oldLevel + this.panOffset.y;
      this.panOffset = {
        x: mx - xc2 / newLevel,
        y: my - yc2 / newLevel,
      };
    }

    this.clampPanOffset();
    this.streamViewport?.classList.toggle('pannable', newLevel > 1.0);
    this.syncRoiManagerState();
    this.applyStreamTransformations();
    this.callbacks.onStatus(`Zoom ${newLevel.toFixed(1)}×`, 'info', 1500);
  }

  // ============================================================
  // Información de mapeo (pública — usada por otros módulos)
  // ============================================================

  getMappingInfo(): { scale: number; offsetX: number; offsetY: number; containerRect: DOMRect } | null {
    if (!this.streamViewport || this.streamWidth === 0 || this.streamHeight === 0) return null;

    const containerRect  = this.streamViewport.getBoundingClientRect();
    const videoRatio     = this.streamWidth  / this.streamHeight;
    const containerRatio = containerRect.width / containerRect.height;

    let scale: number, offsetX: number, offsetY: number;

    if (videoRatio > containerRatio) {
      scale   = containerRect.width / this.streamWidth;
      offsetX = 0;
      offsetY = (containerRect.height - this.streamHeight * scale) / 2;
    } else {
      scale   = containerRect.height / this.streamHeight;
      offsetY = 0;
      offsetX = (containerRect.width - this.streamWidth * scale) / 2;
    }

    return { scale, offsetX, offsetY, containerRect };
  }

  // ============================================================
  // Privado — WebRTC
  // ============================================================

  private async initializeWebRTC(streamUrl: string): Promise<boolean> {
    if (!window.RTCPeerConnection) {
      console.error('[StreamManager] WebRTC not supported');
      this.callbacks.onStatus('WebRTC no soportado en este navegador.', 'error');
      return false;
    }
    try {
      this.pc = new RTCPeerConnection();
      this.pc.ontrack = (event) => {
        if (event.streams?.[0]) {
          if (this.h264Stream) {
            this.h264Stream.srcObject = event.streams[0];
            this.h264Stream.play().catch(e => console.error('[StreamManager] Error al reproducir WebRTC:', e));
            this.isStreamActive      = true;
            this.activeStreamElement = this.h264Stream;
            this.callbacks.onStatus('Stream WebRTC conectado.', 'success');
            this._onStreamActive();
          } else {
            console.error('[StreamManager] h264Stream element is null in ontrack');
          }
        }
      };

      this.pc.addTransceiver('video', { direction: 'recvonly' });
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);

      const signalingUrl = `${streamUrl.replace(/\/$/, '')}/whep`;
      const response = await fetch(signalingUrl, {
        method:  'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body:    offer.sdp,
      });
      if (!response.ok) throw new Error(`Error en señalización: ${await response.text()}`);

      await this.pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
      return true;
    } catch (err) {
      console.error('[StreamManager] Error en WebRTC:', err);
      this.callbacks.onStatus(`Error WebRTC: ${(err as Error).message}`, 'error');
      if (this.pc) { this.pc.close(); this.pc = null; }
      this.isStreamActive = false;
      this.callbacks.enableControls(false);
      return false;
    }
  }

  // ============================================================
  // Privado — ciclo de vida del stream
  // ============================================================

  private _onStreamActive(): void {
    if (!this.activeStreamElement) return;

    this.updateStreamDimensions();
    if (this.noStreamText) this.noStreamText.style.display = 'none';
    this.callbacks.enableControls(true);
    this.roi.resize();
    this.applyStreamTransformations();

    console.log('[StreamManager] Stream active — notifying app.');
    this.callbacks.onStreamActive();
  }

  private _onStreamError(streamType: string): void {
    console.error(`[StreamManager] Error loading stream: ${streamType}`);
    this.callbacks.onStatus(`Error loading the ${streamType} stream`, 'error');
    this.isStreamActive      = false;
    this.activeStreamElement = null;

    this.callbacks.enableControls(false);
    this._setStartBtnEnabled(true);
    if (this.noStreamText) this.noStreamText.style.display = 'block';
    if (this.streamTransformWrapper) this.streamTransformWrapper.style.transform = '';
    if (this.roiCanvas) {
      const ctx = this.roiCanvas.getContext('2d');
      ctx?.clearRect(0, 0, this.roiCanvas.width, this.roiCanvas.height);
    }
    this.callbacks.manageExposureUpdates();
    this.callbacks.onStreamError(streamType);
  }

  private updateStreamDimensions(): void {
    if (!this.activeStreamElement) return;

    const el = this.activeStreamElement;
    const newW = (el as HTMLVideoElement).videoWidth   || (el as HTMLImageElement).naturalWidth  || 0;
    const newH = (el as HTMLVideoElement).videoHeight  || (el as HTMLImageElement).naturalHeight || 0;

    if (newW > 0 && newH > 0 && (this.streamWidth !== newW || this.streamHeight !== newH)) {
      this.streamWidth  = newW;
      this.streamHeight = newH;
      console.log(`[StreamManager] Resolución detectada: ${newW}×${newH}`);

      if (this.streamViewport) {
        this.streamViewport.style.aspectRatio = String(newW / newH);
      }

      this.syncRoiManagerState();
      this.roi.resize();
    }
  }

  // ============================================================
  // Privado — zoom/pan
  // ============================================================

  private clampPanOffset(): void {
    if (!this.streamViewport || this.streamWidth === 0 || !this.isStreamActive) {
      this.panOffset = { x: 0, y: 0 };
      return;
    }
    const mapping = this.getMappingInfo();
    if (!mapping) return;

    const totalScale = this.currentZoomLevel * mapping.scale;

    if (this.streamWidth  * totalScale <= mapping.containerRect.width)  this.panOffset.x = 0;
    if (this.streamHeight * totalScale <= mapping.containerRect.height) this.panOffset.y = 0;

    const visW  = mapping.containerRect.width  / totalScale;
    const visH  = mapping.containerRect.height / totalScale;
    const maxPX = this.streamWidth  - visW;
    const maxPY = this.streamHeight - visH;

    this.panOffset.x = Math.max(0, Math.min(this.panOffset.x, maxPX));
    this.panOffset.y = Math.max(0, Math.min(this.panOffset.y, maxPY));
  }

  private applyStreamTransformations(): void {
    if (!this.streamTransformWrapper || !this.activeStreamElement) return;

    const mapping = this.getMappingInfo();
    if (!mapping) {
      this.streamTransformWrapper.style.transform = '';
      this.roi.draw();
      return;
    }

    const z  = this.currentZoomLevel;
    const sx = -this.panOffset.x * mapping.scale * z;
    const sy = -this.panOffset.y * mapping.scale * z;

    this.streamTransformWrapper.style.transform = `translate(${sx}px, ${sy}px) scale(${z})`;
    this.roi.draw();
  }

  // ============================================================
  // Privado — sincronización con RoiManager
  // ============================================================

  /** Propaga el estado de zoom/pan al RoiManager para que los dibujos sean coherentes. */
  private syncRoiManagerState(): void {
    this.roi.streamWidth      = this.streamWidth;
    this.roi.streamHeight     = this.streamHeight;
    this.roi.currentZoomLevel = this.currentZoomLevel;
    this.roi.panOffset        = { ...this.panOffset };
  }

  // ============================================================
  // Privado — helpers DOM
  // ============================================================

  private _setStartBtnEnabled(enabled: boolean): void {
    if (this.startStreamBtn) {
      this.startStreamBtn.disabled          = !enabled;
      this.startStreamBtn.style.opacity     = enabled ? '1' : '';
      this.startStreamBtn.style.pointerEvents = enabled ? 'auto' : '';
    }
  }

  // ============================================================
  // Privado — event listeners
  // ============================================================

  private attachDomListeners(): void {
    // Botones de stream
    this.startStreamBtn?.addEventListener('click', () => this.startStream());
    this.stopStreamBtn?.addEventListener('click',  () => this.stopStream());

    // MJPEG: el evento 'load' indica stream activo
    if (this.mjpegStream) {
      this.mjpegStream.addEventListener('load', () => {
        console.log('[StreamManager] MJPEG stream loaded.');
        this.isStreamActive      = true;
        this.activeStreamElement = this.mjpegStream;
        this._onStreamActive();
        this.updateStreamDimensions();
      });
      this.mjpegStream.addEventListener('error', () => this._onStreamError('MJPEG'));
    }

    // H.264: actualizar dimensiones en eventos de metadatos
    if (this.h264Stream) {
      this.h264Stream.addEventListener('loadedmetadata', () => {
        console.log('[StreamManager] H.264 metadata loaded.');
        this.updateStreamDimensions();
      });
      this.h264Stream.addEventListener('canplay', () => {
        console.log('[StreamManager] H.264 can play, resizing canvas.');
        this.roi.resize();
      });
    }

    // Redimensionar canvas cuando el viewport cambia de tamaño
    window.addEventListener('resize', () => {
      this.syncRoiManagerState();
      this.roi.resize();
      if (this.isStreamActive) this.applyStreamTransformations();
    });

    // Botones de zoom UI
    document.getElementById('btn-zoom-reset')?.addEventListener('click', () => this.setZoom(1.0));
    document.getElementById('btn-zoom-2x')?.addEventListener('click',    () => this.setZoom(2.0));
    document.getElementById('btn-zoom-4x')?.addEventListener('click',    () => this.setZoom(4.0));

    // Pan: el viewport gestiona mousedown; window gestiona mousemove/mouseup
    if (this.streamViewport) {
      this.streamViewport.addEventListener('mousedown', (e) => this._handleMouseDown(e));
    }
    window.addEventListener('mousemove', (e) => this._handleMouseMove(e));
    window.addEventListener('mouseup',   (e) => this._handleMouseUp(e));
  }

  // ============================================================
  // Privado — handlers de ratón (pan + ROI delegación)
  // ============================================================

  private _handleMouseDown(event: MouseEvent): void {
    if (!this.isStreamActive || event.button !== 0) return;

    // Si el ROI está en modo selección, delegar al RoiManager
    const roiSel = this.roi as unknown as { isSelecting?: boolean };
    if ((roiSel as { isSelecting?: boolean }).isSelecting) {
      // RoiManager maneja su propio estado; solo delegamos el evento
      this.roi.onMouseDown(event);
      return;
    }

    if (this.currentZoomLevel > 1.0) {
      event.preventDefault();
      this.isPanning       = true;
      this.lastPanPosition = { x: event.clientX, y: event.clientY };
      this.streamViewport?.classList.add('panning');
    }
  }

  private _handleMouseMove(event: MouseEvent): void {
    if (!this.isPanning) {
      this.roi.onMouseMove(event);
      return;
    }

    event.preventDefault();
    const mapping = this.getMappingInfo();
    if (!mapping) return;

    const dx = event.clientX - this.lastPanPosition.x;
    const dy = event.clientY - this.lastPanPosition.y;
    const ts = this.currentZoomLevel * mapping.scale;

    this.panOffset.x -= dx / ts;
    this.panOffset.y -= dy / ts;
    this.clampPanOffset();
    this.syncRoiManagerState();
    this.applyStreamTransformations();
    this.lastPanPosition = { x: event.clientX, y: event.clientY };
  }

  private _handleMouseUp(event: MouseEvent): void {
    if (this.isPanning) {
      this.isPanning = false;
      this.streamViewport?.classList.remove('panning');
    } else {
      this.roi.onMouseUp(event);
    }
  }
}
