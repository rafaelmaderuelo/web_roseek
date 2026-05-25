/**
 * device-control.ts
 * Información del dispositivo.
 */

import type { StatusType } from './types/index.js';

// ============================================================
// Tipos locales
// ============================================================

interface ModelMappings {
  productFamily: Record<string, string>;
  sensor:        Record<string, string>;
  color:         Record<string, string>;
  filter:        Record<string, string>;
  lens:          Record<string, string>;
  frontPanel:    Record<string, string>;
  beamAngle:     Record<string, string>;
  ledStrobe:     Record<string, string>;
  jetson:        Record<string, string>;
  ssd:           Record<string, string>;
  heating:       Record<string, string>;
  power:         Record<string, string>;
  wifi:          Record<string, string>;
  gnss:          Record<string, string>;
  lte:           Record<string, string>;
  os:            Record<string, string>;
  reserved:      Record<string, string>;
}

// ============================================================
// Callbacks
// ============================================================

export interface DeviceControlCallbacks {
  onStatus:      (msg: string, type: StatusType, timeout?: number) => void;
  getApiBaseUrl: () => string;
}

// ============================================================
// DeviceController
// ============================================================

export class DeviceController {
  // --- DOM ---
  private devInfoSpan:       HTMLElement | null;
  private devModelSpan:      HTMLElement | null;
  private devSnSpan:         HTMLElement | null;
  private temperatureSpan:   HTMLElement | null;
  private opticalSensorSpan: HTMLElement | null;
  private uniqueNumsSpan:    HTMLElement | null;

  private cb: DeviceControlCallbacks;

  constructor(cb: DeviceControlCallbacks) {
    this.cb = cb;

    this.devInfoSpan       = document.getElementById('dev-info')       as HTMLElement | null;
    this.devModelSpan      = document.getElementById('dev-model')      as HTMLElement | null;
    this.devSnSpan         = document.getElementById('dev-sn')         as HTMLElement | null;
    this.temperatureSpan   = document.getElementById('temperature')    as HTMLElement | null;
    this.opticalSensorSpan = document.getElementById('optical-sensor') as HTMLElement | null;
    this.uniqueNumsSpan    = document.getElementById('unique-nums')    as HTMLElement | null;
  }

  // ---- Device Info ----

  async fetchDeviceInfo(devId: number): Promise<boolean> {
    console.log(`Fetching device information for DevID ${devId}...`);
    const apiBaseUrl = this.cb.getApiBaseUrl();
    if (!apiBaseUrl) return false;

    this.cb.onStatus('Obteniendo información del dispositivo...', 'info');
    [this.devInfoSpan, this.devModelSpan, this.devSnSpan, this.temperatureSpan, this.opticalSensorSpan, this.uniqueNumsSpan]
      .forEach(span => { if (span) span.textContent = 'Loading...'; });

    let success = true;
    try {
      const endpoints: { url: string; span: HTMLElement | null; parse: (text: string) => string }[] = [
        { url: `getDevModel?devId=${devId}`,            span: this.devModelSpan,      parse: t => t.replace(/Device Model:\s*/i, '') },
        { url: `getDevSN?devId=${devId}`,               span: this.devSnSpan,         parse: t => t.replace(/Serial Number:\s*/i, '') },
        { url: `getTemperature?devId=${devId}`,         span: this.temperatureSpan,   parse: t => t.replace(/Temperature:\s*/i, '') },
        { url: `getOpticalSensorValue?devId=${devId}`,  span: this.opticalSensorSpan, parse: t => t.replace(/Optical Sensor Value:\s*/i, '') },
        { url: `getUniqueNums?devId=${devId}`,          span: this.uniqueNumsSpan,    parse: t => t.replace(/Unique Numbers:\s*/i, '') },
      ];

      const results = await Promise.all(
        endpoints.map(async ({ url, span, parse }) => {
          if (!span) return true;
          try {
            const response = await fetch(`${apiBaseUrl}/${url}`, { method: 'GET', mode: 'cors' });
            if (response.ok) {
              span.textContent = parse((await response.text()).trim());
              return true;
            } else {
              span.textContent = `Err ${response.status}`;
              console.error(`Failed to fetch ${url}: ${response.status}`);
              return false;
            }
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error(`Error fetching ${url}:`, msg);
            span.textContent = 'FetchErr';
            return false;
          }
        }),
      );

      success = results.every(r => r);
      this.cb.onStatus(
        success ? 'Información del dispositivo obtenida.' : 'Información del dispositivo obtenida con errores.',
        success ? 'success' : 'warning',
        4000,
      );

      // Parse model string for human-readable description
      const model = this.devModelSpan?.textContent ?? '';
      if (model && !['Loading...', 'Err', 'FetchErr'].some(s => model.includes(s))) {
        this._parseAndDisplayModel(model);
      } else if (this.devInfoSpan) {
        this.devInfoSpan.textContent = 'Modelo no disponible';
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Error al obtener información del dispositivo:', msg);
      this.cb.onStatus(`Error obteniendo información: ${msg}`, 'error');
      [this.devInfoSpan, this.devModelSpan, this.devSnSpan, this.temperatureSpan, this.opticalSensorSpan, this.uniqueNumsSpan]
        .forEach(span => { if (span) span.textContent = 'Error'; });
      success = false;
    }
    return success;
  }

  private _parseAndDisplayModel(model: string): void {
    const mappings: ModelMappings = {
      productFamily: { 'RSWF1': 'Fox series all-in-one smart camera, 3ª generación' },
      sensor: {
        '30': 'IMX265, 3.2MP, máx. 55.6 fps', '51': 'IMX537, 5MP, máx. 62.6 fps',
        '80': 'IMX267, 8.9MP, máx. 32.2 fps', 'G0': 'IMX542, 16MP, máx. 17.7 fps',
      },
      color:  { 'S': 'Color', 'M': 'Mono' },
      filter: {
        'C': 'Filtro fijo, filtro IR-cut', 'P': 'Filtros intercambiables, IR-cut y polarizador',
        'K': 'Filtros intercambiables, día/noche (Figura 5-2)', 'G': 'Filtros intercambiables, día/noche (Figura 5-3)',
      },
      lens: {
        'B5': '11-50 mm, resolución 8MP, tamaño 1/1.7"', '3F': '3.8-16 mm, resolución 8MP, tamaño 1/1.8"',
        'G4': '16-40 mm, resolución 12MP, tamaño 1.1"',
      },
      frontPanel: { 'A': 'Tipo A (con 8 LEDs)',  'B': 'Tipo B (con 20 LEDs)' },
      beamAngle:  { '2': '20° (cubre 2 carriles a 30 m)', '4': '40° (cubre 3 carriles a 20 m)' },
      ledStrobe: {
        'N08': 'NIR 850nm, 8 LEDs, carcasa A', 'W08': 'Blanco 6000K, 8 LEDs, carcasa A',
        'K08': 'Rojo lejano 740nm, 8 LEDs, carcasa A', 'B08': 'Azul 450nm, 8 LEDs, carcasa A',
        'N20': 'NIR 850nm, 20 LEDs, carcasa B', 'W20': 'Blanco 6000K, 20 LEDs, carcasa B',
        'K20': 'Rojo lejano 740nm, 20 LEDs, carcasa B', 'B20': 'Azul 450nm, 20 LEDs, carcasa B',
      },
      jetson:   { 'B': 'Jetson Orin NX 8GB' },
      ssd:      { 'C': '256GB preinstalado', 'D': '512GB preinstalado', 'E': '1TB preinstalado' },
      heating:  { 'N': 'Ninguno', 'S': 'Sí, una resistencia instalada (8.6W)' },
      power:    { 'N': 'Normal (22–52VDC)' },
      wifi:     { 'N': 'Ninguno', 'W': 'Módulo Wi-Fi 2.4GHz incrustado' },
      gnss:     { 'N': 'Ninguno', 'G': 'Módulo GNSS incrustado' },
      lte: {
        'N': 'Ninguno', 'A': 'AT&T Norteamérica', 'V': 'Verizon Norteamérica',
        'E': 'Europa/Medio Oriente/África/Corea/Tailandia', 'S': 'NZ/Australia/Sudamérica',
        'C': 'China', 'J': 'Japón',
      },
      os:       { 'U': 'Ubuntu 20.04.1 Intel IoT' },
      reserved: { 'N': 'Ninguno' },
    };

    try {
      const parts = model.split('-');
      if (parts.length < 5 || parts.length > 6) throw new Error('Formato de cadena de modelo inválido');
      const [part1, part2, part3, part4, part5, part6] = parts;
      const bb = part2.slice(0,2); const c = part2.slice(2,3); const d = part2.slice(3,4); const ee = part2.slice(4,6);
      const f = part3.slice(0,1); const g = part3.slice(1,2); const hhh = part3.slice(2,5);
      const j = part4.slice(0,1); const k = part4.slice(1,2); const l = part4.slice(2,3); const m = part4.slice(3,4);
      const n = part5.slice(0,1); const p = part5.slice(1,2); const q = part5.slice(2,3); const r = part5.slice(3,4);
      const s = part5.slice(4,5); const t = part5.slice(5,6);
      const uu = parts.length === 6 ? part6 : '';

      const lu = (map: Record<string,string>, key: string) => map[key] ?? 'Desconocido';
      const description = [
        `${part1} → Familia de producto: ${lu(mappings.productFamily, part1)}`,
        `${bb} → Sensor: ${lu(mappings.sensor, bb)}`,
        `${c} → Color: ${lu(mappings.color, c)}`,
        `${d} → Filtro: ${lu(mappings.filter, d)}`,
        `${ee} → Lente: ${lu(mappings.lens, ee)}`,
        `${f} → Panel frontal: ${lu(mappings.frontPanel, f)}`,
        `${g} → Ángulo de haz del flash: ${lu(mappings.beamAngle, g)}`,
        `${hhh} → Estroboscopio: ${lu(mappings.ledStrobe, hhh)}`,
        `${j} → Jetson: ${lu(mappings.jetson, j)}`,
        `${k} → SSD: ${lu(mappings.ssd, k)}`,
        `${l} → Calefactor: ${lu(mappings.heating, l)}`,
        `${m} → Fuente de alimentación: ${lu(mappings.power, m)}`,
        `${n} → Módulo Wi-Fi: ${lu(mappings.wifi, n)}`,
        `${p} → GNSS: ${lu(mappings.gnss, p)}`,
        `${q} → 4G/LTE: ${lu(mappings.lte, q)}`,
        `${r} → SSOO: ${lu(mappings.os, r)}`,
        `${s} → Reservado: ${lu(mappings.reserved, s)}`,
        `${t} → Reservado: ${lu(mappings.reserved, t)}`,
        uu ? `Código personalizado: ${uu}` : 'Producto estándar',
      ].join('\n');

      if (this.devInfoSpan) this.devInfoSpan.textContent = description;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn('Error parsing model string:', msg);
      if (this.devInfoSpan) this.devInfoSpan.textContent = `Descripción no disponible: ${msg}`;
    }
  }

}

// ============================================================
// Standalone config save / load (sin nombre de perfil)
// ============================================================

export async function saveConfig(
  apiBaseUrl: string,
  onStatus: (msg: string) => void
): Promise<void> {
  onStatus('Guardando...');
  try {
    const res = await fetch(`${apiBaseUrl}/saveProfile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devId: 1 }),
    });
    const text = await res.text();
    onStatus(text.includes('success') ? 'Guardado ✓' : 'Error al guardar');
  } catch {
    onStatus('Error de red');
  }
  setTimeout(() => onStatus(''), 3000);
}

export async function loadConfig(
  apiBaseUrl: string,
  onStatus: (msg: string) => void,
  onLoaded: () => Promise<void>
): Promise<void> {
  onStatus('Cargando...');
  try {
    const res = await fetch(`${apiBaseUrl}/loadProfile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devId: 1 }),
    });
    const text = await res.text();
    if (text.includes('success') || text.includes('loaded')) {
      await onLoaded();
      onStatus('Cargado ✓');
    } else {
      onStatus('Error al cargar');
    }
  } catch {
    onStatus('Error de red');
  }
  setTimeout(() => onStatus(''), 3000);
}
