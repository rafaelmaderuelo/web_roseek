// ============================================================
// Tipos compartidos para WEB_LENS_ROSEEK frontend
// ============================================================

// ------ Geometría ------

export interface Point {
  x: number;
  y: number;
}

/** Región en coordenadas del stream (píxeles o porcentaje) */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Región en coordenadas absolutas (usada por WB y Metering API) */
export interface AbsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Resolution {
  w: number;
  h: number;
}

// ------ Lente (iris / zoom / focus) ------

export interface LensValues {
  iris: number;
  zoom: number;
  focus: number;
  zoomMm: number;
  irisFNumber: number;
}

export interface LensMax {
  iris: number;
  zoom: number;
  focus: number;
}

export interface PhysicalRanges {
  irisFNumber: { min: number; max: number };
  zoomMm:      { min: number; max: number };
}

// ------ ISP ------

export interface IspValues {
  gamma:            number;
  hdrMode:          number;
  contrast:         number;
  brightness:       number;
  saturation:       number;
  imageEnhancement: number;
  denoiseMode:      number;
  denoiseLevel:     number;
  wbMode:           number;
  wbR:              number;
  wbG:              number;
  wbB:              number;
  wbRegion:         AbsRect;
  wbAdjustGap:      number;
  fdgMode:          number;
}

// ------ LED ------

export interface LedValues {
  mode:                    number;
  srcMask:                 number;
  strengthContinuous:      number;
  strengthTrigger:         number;
  pulseWidthContinuous:    number;
  pulseWidthTrigger:       number;
}

export interface LedModeInfo {
  name:        string;
  maxStrength: number;
}

export type LedModeMap = Record<number, LedModeInfo>;

export interface LedDriverModes {
  CLOSE:               number;
  KEEPLIGHT:           number;
  SYNCFLASHLAMP_TRIG:  number;
  SYNCFLASHLAMP_FCON:  number;
  SYNCFLASHLAMP_ALL:   number;
  CONFLASHLAMP_FCON:   number;
  CONFLASHLAMP_ALL:    number;
  MAX:                 number;
}

export interface CamWorkModes {
  CONTINUOUS: number;
  TRIGGER:    number;
}

// ------ Perfiles / Device ------

export interface FilePathEntry {
  container: string;
}

export type FilePaths = Record<number, FilePathEntry>;

// ------ Configuración de la aplicación (window.appConfig) ------

export interface StreamConfig {
  url:         string;
  mediamtxUrl: string;
}

export interface AppConfig {
  lensApiHost:     string;
  port:            number;
  axlecounterMode: boolean;
  isAxlecounter:   boolean;
  davaoEnabled:    boolean;
  stream:          StreamConfig;
}

// Ampliar Window para que TypeScript reconozca window.appConfig
declare global {
  interface Window {
    appConfig?: AppConfig;
  }
}

// ------ Zoom / Pan UI ------

export interface ZoomPanState {
  currentZoomLevel: number;
  panOffset:        Point;
  isPanning:        boolean;
  lastPanPosition:  Point;
}

// ------ Status message ------

export type StatusType = 'success' | 'error' | 'warning' | 'info';
