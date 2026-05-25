/**
 * ui-utils.ts
 * Utilidades de DOM puras y gestión del canvas ROI.
 * Sin dependencias de otros módulos de features.
 */

import type { Point, StatusType } from './types/index.js';

// ============================================================
// Funciones puras — helpers de DOM
// ============================================================

/**
 * Obtiene un elemento del DOM por ID, tipado.
 * Devuelve null si no existe.
 */
export function getEl<T extends Element>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

/**
 * Obtiene un elemento del DOM por ID, lanza error si no existe.
 * Útil en inicialización donde la ausencia del elemento es un fallo grave.
 */
export function requireEl<T extends Element>(id: string): T {
  const el = document.getElementById(id) as T | null;
  if (!el) throw new Error(`FATAL: #${id} not found in DOM`);
  return el;
}

/**
 * Capitaliza la primera letra de un string.
 */
export function capitalize(str: string): string {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Crea una versión con debounce de una función.
 */
export function debounce<T extends (...args: unknown[]) => unknown>(
  fn: T,
  ms: number
): (...args: Parameters<T>) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...args: Parameters<T>) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      fn(...args);
      timer = null;
    }, ms);
  };
}

/**
 * Muestra un mensaje de estado en el elemento statusMessage.
 * @param el     - El elemento HTML donde se muestra el mensaje
 * @param msg    - Texto del mensaje
 * @param type   - Tipo: 'success' | 'error' | 'warning' | 'info'
 * @param timeout - ms antes de ocultar (0 = permanente)
 */
export function showStatus(
  el: HTMLElement,
  msg: string,
  type: StatusType = 'info',
  timeout = 5000
): ReturnType<typeof setTimeout> | null {
  el.textContent = msg;
  el.className = `status-message ${type}`;
  el.classList.remove('hidden');
  if (timeout > 0) {
    return setTimeout(() => el.classList.add('hidden'), timeout);
  }
  return null;
}

// ============================================================
// RoiManager — gestión del canvas de selección de ROI
// ============================================================

export interface RoiMappingInfo {
  scale:        number;
  offsetX:      number;
  offsetY:      number;
  containerRect: DOMRect;
}

export class RoiManager {
  private canvas:      HTMLCanvasElement;
  private viewport:    HTMLElement;

  // Estado de selección
  private roiStart:     Point | null = null;
  private roiEnd:       Point | null = null;
  private isSelecting   = false;
  private isDragging    = false;

  // Estado externo que RoiManager necesita para calcular coordenadas
  public streamWidth    = 0;
  public streamHeight   = 0;
  public currentZoomLevel = 1.0;
  public panOffset: Point = { x: 0, y: 0 };

  // Callbacks
  private onRoiConfirmed?: (start: Point, end: Point) => void;
  private onStatusMsg?:    (msg: string, type: StatusType) => void;

  constructor(
    canvas:   HTMLCanvasElement,
    viewport: HTMLElement,
    opts?: {
      onRoiConfirmed?: (start: Point, end: Point) => void;
      onStatusMsg?:    (msg: string, type: StatusType) => void;
    }
  ) {
    this.canvas   = canvas;
    this.viewport = viewport;
    this.onRoiConfirmed = opts?.onRoiConfirmed;
    this.onStatusMsg    = opts?.onStatusMsg;
  }

  // --- API pública ---

  /** Activa/desactiva el modo de selección de ROI. */
  toggleSelection(btn?: HTMLButtonElement): void {
    this.isSelecting = !this.isSelecting;

    if (this.isSelecting) {
      if (btn) btn.textContent = 'Cancelar Selección';
      this.viewport.style.cursor = 'crosshair';
      this.onStatusMsg?.('Haz clic y arrastra en el vídeo para seleccionar un área.', 'info');
    } else {
      if (btn) btn.textContent = 'Seleccionar ROI';
      this.viewport.style.cursor = this.currentZoomLevel > 1.0 ? 'grab' : 'default';
      if (this.isDragging) {
        this.isDragging = false;
        this.clear();
      }
    }
  }

  /** Borra el ROI del canvas y resetea el estado. */
  clear(clearBtn?: HTMLButtonElement): void {
    const ctx = this.canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.roiStart   = null;
    this.roiEnd     = null;
    this.isDragging = false;
    if (clearBtn) clearBtn.disabled = true;
    this.onStatusMsg?.('ROI cleared.', 'info');
  }

  /** Devuelve el ROI actual en coordenadas de stream (píxeles). Null si no hay ROI. */
  getSelection(): { start: Point; end: Point } | null {
    if (!this.roiStart || !this.roiEnd) return null;
    return { start: this.roiStart, end: this.roiEnd };
  }

  /** Redimensiona el canvas para que coincida con el viewport y redibuja. */
  resize(): void {
    if (!this.viewport || this.streamWidth === 0) return;
    const rect = this.viewport.getBoundingClientRect();
    this.canvas.width  = rect.width;
    this.canvas.height = rect.height;
    this.draw();
  }

  // --- Eventos de ratón (conectar en el módulo consumidor) ---

  onMouseDown(event: MouseEvent): void {
    if (!this.isSelecting || event.button !== 0) return;
    const coords = this.getCoordsOnOriginalStream(event);
    if (!coords) return;
    this.roiStart   = coords;
    this.roiEnd     = coords;
    this.isDragging = true;
    this.canvas.style.pointerEvents = 'auto';
    this.draw();
  }

  onMouseMove(event: MouseEvent): void {
    if (!this.isDragging) return;
    const coords = this.getCoordsOnOriginalStream(event);
    if (coords) {
      this.roiEnd = coords;
      this.draw();
    }
  }

  onMouseUp(event: MouseEvent, clearBtn?: HTMLButtonElement): void {
    if (!this.isDragging) return;
    this.isDragging = false;
    this.canvas.style.pointerEvents = 'none';

    if (this.roiStart && this.roiEnd) {
      const w = Math.abs(this.roiStart.x - this.roiEnd.x);
      const h = Math.abs(this.roiStart.y - this.roiEnd.y);

      if (w >= 10 && h >= 10) {
        if (clearBtn) clearBtn.disabled = false;
        this.onStatusMsg?.('ROI seleccionado. Haz clic en "Autofocus" para usarlo.', 'success');
        this.onRoiConfirmed?.(this.roiStart, this.roiEnd);
      } else {
        this.onStatusMsg?.('ROI demasiado pequeño.', 'warning');
        this.clear(clearBtn);
      }
    }
    this.toggleSelection();
  }

  // --- Dibujo ---

  draw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    if (!this.roiStart || !this.roiEnd) return;

    const mapping = this.getMappingInfo();
    if (!mapping) return;

    const panX1 = this.roiStart.x - this.panOffset.x;
    const panY1 = this.roiStart.y - this.panOffset.y;
    const panX2 = this.roiEnd.x   - this.panOffset.x;
    const panY2 = this.roiEnd.y   - this.panOffset.y;

    const s = this.currentZoomLevel * mapping.scale;
    const x1 = panX1 * s + mapping.offsetX;
    const y1 = panY1 * s + mapping.offsetY;
    const x2 = panX2 * s + mapping.offsetX;
    const y2 = panY2 * s + mapping.offsetY;

    ctx.strokeStyle = 'red';
    ctx.lineWidth   = 2;
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  }

  // --- Utilidades internas ---

  getMappingInfo(): RoiMappingInfo | null {
    if (this.streamWidth === 0 || this.streamHeight === 0) return null;

    const containerRect = this.viewport.getBoundingClientRect();
    const videoRatio    = this.streamWidth / this.streamHeight;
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

  /**
   * Convierte las coordenadas del evento de ratón en coordenadas del stream original
   * (sin zoom ni pan aplicados), en píxeles del stream.
   * Devuelve null si el clic cae fuera del área de vídeo.
   */
  getCoordsOnOriginalStream(event: MouseEvent): Point | null {
    const mapping = this.getMappingInfo();
    if (!mapping) return null;

    const { scale, offsetX, offsetY, containerRect } = mapping;

    // Coordenadas relativas al viewport
    const clickX = event.clientX - containerRect.left;
    const clickY = event.clientY - containerRect.top;

    // Restar offset de letterbox
    const relX = clickX - offsetX;
    const relY = clickY - offsetY;

    // Dimensiones del vídeo renderizado (sin zoom)
    const videoW = this.streamWidth  * scale;
    const videoH = this.streamHeight * scale;

    // Fuera del área de vídeo
    if (relX < 0 || relY < 0 || relX > videoW || relY > videoH) return null;

    // Coordenadas en el modelo del stream (teniendo en cuenta zoom y pan)
    const streamX = relX / (scale * this.currentZoomLevel) + this.panOffset.x;
    const streamY = relY / (scale * this.currentZoomLevel) + this.panOffset.y;

    // Clamp a los límites del stream
    return {
      x: Math.min(Math.max(0, streamX), this.streamWidth),
      y: Math.min(Math.max(0, streamY), this.streamHeight),
    };
  }
}
