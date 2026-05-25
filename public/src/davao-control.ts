/**
 * davao-control.ts
 * Control DAVAO — editor de carriles (polígonos + trip-lines) sobre canvas.
 * Permite configurar el detector de vehículos:
 *  - Cargar snapshot de la cámara como fondo
 *  - Dibujar polígonos y líneas de cruce por carril
 *  - Guardar/cargar configuración en /davao/config
 *  - Habilitar/deshabilitar el detector
 *  - Refrescar estado en tiempo real
 */

// ============================================================
// Tipos internos
// ============================================================

interface DavaoTripLine {
  0: [number, number];
  1: [number, number];
  length: number;
  push: (p: [number, number]) => number;
}

type TripLineArray = [number, number][] ;

interface DavaoLane {
  id:          number;
  label:       string;
  polygon:     [number, number][];
  tripLineIn:  TripLineArray | null;
  tripLineOut: TripLineArray | null;
  distanceM:   number;
}

interface DavaoEditMode {
  type:   'polygon' | 'tripLineIn' | 'tripLineOut';
  laneId: number;
}

// ============================================================
// DavaoController
// ============================================================

export class DavaoController {
  private lanes:        DavaoLane[] = [];
  private nextLaneId:   number = 1;
  private editMode:     DavaoEditMode | null = null;
  private snapshotImg:  HTMLImageElement | null = null;
  private frameWidth  = 2464;
  private frameHeight = 2048;

  private canvas:  HTMLCanvasElement | null = null;
  private ctx:     CanvasRenderingContext2D | null = null;

  constructor() {
    this.init();
  }

  private init(): void {
    this.canvas = document.getElementById('davao-canvas') as HTMLCanvasElement | null;
    this.ctx    = this.canvas ? this.canvas.getContext('2d') : null;

    document.getElementById('btn-davao-toggle-panel')?.addEventListener('click', () => this.togglePanel());
    document.getElementById('btn-davao-load-snapshot')?.addEventListener('click', () => this.loadSnapshot());
    document.getElementById('btn-davao-clear-drawing')?.addEventListener('click', () => this.redraw());
    document.getElementById('btn-davao-add-lane')?.addEventListener('click',  () => this.addLane());
    document.getElementById('btn-davao-save')?.addEventListener('click', () => this.save());
    document.getElementById('btn-davao-refresh-status')?.addEventListener('click', () => this.refreshStatus());

    const enabledCheck = document.getElementById('davao-enabled-check') as HTMLInputElement | null;
    enabledCheck?.addEventListener('change', e => this.setEnabled((e.target as HTMLInputElement).checked));

    if (this.canvas) {
      this.canvas.addEventListener('click', e => this.handleCanvasClick(e as MouseEvent));
      this.canvas.addEventListener('dblclick', () => {
        if (this.editMode?.type === 'polygon') {
          this.editMode = null;
          this.updateEditHint();
          this.renderLanes();
        }
      });
    }

    this.loadConfig();
  }

  // ---- Panel toggle ----

  togglePanel(): void {
    const content = document.getElementById('davao-content') as HTMLElement | null;
    const btn     = document.getElementById('btn-davao-toggle-panel') as HTMLButtonElement | null;
    if (!content) return;
    const visible = content.style.display !== 'none';
    content.style.display = visible ? 'none' : 'block';
    if (btn) btn.textContent = visible ? '▼ Mostrar' : '▲ Ocultar';
  }

  // ---- Config load/save ----

  async loadConfig(): Promise<void> {
    try {
      const res = await fetch('/davao/config');
      if (!res.ok) { console.error('[DAVAO] Config fetch failed:', res.status); return; }
      const data = await res.json() as {
        enabled?: boolean;
        rois_config?: {
          frame_width?: number; frame_height?: number;
          rois?: {
            id: number; label?: string; polygon?: [number,number][];
            trip_line_in?: TripLineArray; trip_line_out?: TripLineArray;
            distance_m?: number;
          }[];
        };
      };

      const check = document.getElementById('davao-enabled-check') as HTMLInputElement | null;
      if (check) check.checked = !!data.enabled;

      if (data.rois_config?.rois) {
        const fw = document.getElementById('davao-frame-width') as HTMLInputElement | null;
        const fh = document.getElementById('davao-frame-height') as HTMLInputElement | null;
        if (fw) fw.value = String(data.rois_config.frame_width ?? 2464);
        if (fh) fh.value = String(data.rois_config.frame_height ?? 2048);
        this.frameWidth  = data.rois_config.frame_width  ?? 2464;
        this.frameHeight = data.rois_config.frame_height ?? 2048;
        this.lanes = data.rois_config.rois.map(r => ({
          id:         r.id,
          label:      r.label ?? `lane_${r.id}`,
          polygon:    r.polygon ?? [],
          tripLineIn:  r.trip_line_in  ?? null,
          tripLineOut: r.trip_line_out ?? null,
          distanceM:  r.distance_m ?? 0,
        }));
        this.nextLaneId = Math.max(0, ...this.lanes.map(l => l.id)) + 1;
      }
      this.renderLanes();
      this.redraw();
    } catch (err) {
      console.error('[DAVAO] Error cargando config:', err);
    }
  }

  // ---- Snapshot ----

  async loadSnapshot(): Promise<void> {
    try {
      const res = await fetch('/davao/snapshot');
      if (!res.ok) { console.warn('[DAVAO] Snapshot no disponible:', res.status); return; }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const img  = new Image();
      img.onload = () => {
        this.snapshotImg = img;
        this.redraw();
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        console.error('[DAVAO] Snapshot JPEG inválido');
      };
      img.src = url;
    } catch (err) {
      console.error('[DAVAO] Error cargando snapshot:', err);
    }
  }

  // ---- Draw ----

  redraw(): void {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (this.snapshotImg) {
      ctx.drawImage(this.snapshotImg, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#1a1a2e';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#888';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Sin snapshot — pulsa "Cargar Snapshot"', w / 2, h / 2);
    }

    const scaleX = w / (this.frameWidth  || 2464);
    const scaleY = h / (this.frameHeight || 2048);
    const colors = ['#e63946', '#457b9d', '#2a9d8f', '#e9c46a', '#f4a261'];

    this.lanes.forEach((lane, i) => {
      const color = colors[i % colors.length];
      if (lane.polygon && lane.polygon.length >= 2) {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        lane.polygon.forEach(([px, py], idx) => {
          const sx = px * scaleX, sy = py * scaleY;
          if (idx === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        if (lane.polygon.length >= 3) ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = color + '33';
        ctx.fill();
        if (lane.polygon.length > 0) {
          const cx = lane.polygon.reduce((s, p) => s + p[0], 0) / lane.polygon.length * scaleX;
          const cy = lane.polygon.reduce((s, p) => s + p[1], 0) / lane.polygon.length * scaleY;
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 13px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(lane.label, cx, cy);
        }
      }
      if (lane.tripLineIn)  this.drawLine(ctx, lane.tripLineIn,  '#00ff88', scaleX, scaleY, 'ENTRADA');
      if (lane.tripLineOut) this.drawLine(ctx, lane.tripLineOut, '#ff6600', scaleX, scaleY, 'SALIDA');
    });
  }

  private drawLine(
    ctx: CanvasRenderingContext2D,
    line: TripLineArray,
    color: string,
    scaleX: number, scaleY: number,
    label: string,
  ): void {
    if (!line || line.length < 2) return;
    const [[x1, y1], [x2, y2]] = line;
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 3]);
    ctx.moveTo(x1 * scaleX, y1 * scaleY);
    ctx.lineTo(x2 * scaleX, y2 * scaleY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x1 * scaleX + 4, y1 * scaleY - 4);
  }

  // ---- Canvas click ----

  private handleCanvasClick(e: MouseEvent): void {
    if (!this.editMode || !this.canvas) return;
    const rect   = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    const cx = (e.clientX - rect.left) * scaleX;
    const cy = (e.clientY - rect.top)  * scaleY;
    const fx = Math.round(cx / this.canvas.width  * (this.frameWidth  || 2464));
    const fy = Math.round(cy / this.canvas.height * (this.frameHeight || 2048));

    const lane = this.lanes.find(l => l.id === this.editMode!.laneId);
    if (!lane) return;

    if (this.editMode.type === 'polygon') {
      lane.polygon.push([fx, fy]);
    } else if (this.editMode.type === 'tripLineIn') {
      if (!lane.tripLineIn) lane.tripLineIn = [];
      if (lane.tripLineIn.length < 2) lane.tripLineIn.push([fx, fy]);
      if (lane.tripLineIn.length === 2) this.editMode = null;
    } else if (this.editMode.type === 'tripLineOut') {
      if (!lane.tripLineOut) lane.tripLineOut = [];
      if (lane.tripLineOut.length < 2) lane.tripLineOut.push([fx, fy]);
      if (lane.tripLineOut.length === 2) this.editMode = null;
    }

    this.renderLanes();
    this.redraw();
    this.updateEditHint();
  }

  // ---- Edit hint ----

  private updateEditHint(): void {
    const hint = document.getElementById('davao-edit-hint') as HTMLElement | null;
    if (!hint) return;
    if (!this.editMode) {
      hint.textContent = 'Selecciona carril y modo para dibujar';
      return;
    }
    const typeNames: Record<string, string> = { polygon: 'polígono', tripLineIn: 'línea entrada', tripLineOut: 'línea salida' };
    const lane = this.lanes.find(l => l.id === this.editMode!.laneId);
    const extraHint = this.editMode.type === 'polygon' ? ' Doble clic para terminar.' : '';
    hint.textContent = `Dibujando ${typeNames[this.editMode.type]} en ${lane?.label ?? 'carril'}. Haz clic en el canvas.${extraHint}`;
  }

  // ---- Lane management ----

  addLane(): void {
    const id = this.nextLaneId++;
    this.lanes.push({ id, label: `lane_${id}`, polygon: [], tripLineIn: null, tripLineOut: null, distanceM: 0 });
    this.renderLanes();
    this.redraw();
  }

  removeLane(id: number): void {
    this.lanes = this.lanes.filter(l => l.id !== id);
    if (this.editMode?.laneId === id) this.editMode = null;
    this.renderLanes();
    this.redraw();
  }

  startEdit(laneId: number, type: DavaoEditMode['type']): void {
    const lane = this.lanes.find(l => l.id === laneId);
    if (!lane) return;
    if (type === 'polygon')      lane.polygon    = [];
    else if (type === 'tripLineIn')  lane.tripLineIn  = [];
    else if (type === 'tripLineOut') lane.tripLineOut = [];
    this.editMode = { type, laneId };
    this.updateEditHint();
  }

  renderLanes(): void {
    const esc = (s: string) => String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const container = document.getElementById('davao-lanes-list') as HTMLElement | null;
    if (!container) return;
    container.innerHTML = '';
    this.lanes.forEach(lane => {
      const card = document.createElement('div');
      card.className = 'davao-lane-card';
      card.innerHTML = `
        <div class="davao-lane-title">
          <input type="text" class="davao-lane-label" value="${esc(lane.label)}"
                 data-lane-id="${lane.id}" placeholder="Nombre carril">
          <button class="btn-danger btn-small" data-remove-lane="${lane.id}">✕</button>
        </div>
        <div class="davao-lane-actions">
          <button class="btn-secondary btn-small" data-edit="${lane.id}" data-type="polygon">
            Dibujar polígono (${lane.polygon.length} pts)
          </button>
          <button class="btn-secondary btn-small" data-edit="${lane.id}" data-type="tripLineIn">
            Línea entrada ${lane.tripLineIn ? '✓' : '—'}
          </button>
          <button class="btn-secondary btn-small" data-edit="${lane.id}" data-type="tripLineOut">
            Línea salida ${lane.tripLineOut ? '✓' : '—'}
          </button>
        </div>
        <div class="davao-lane-distance">
          <label>Distancia entre líneas (m):
            <input type="number" class="davao-distance-input" min="0" step="0.1"
                   value="${esc(String(lane.distanceM))}" data-dist-lane="${lane.id}">
          </label>
        </div>`;
      container.appendChild(card);
    });

    container.querySelectorAll<HTMLButtonElement>('[data-remove-lane]').forEach(btn => {
      btn.addEventListener('click', () => this.removeLane(Number(btn.dataset.removeLane)));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => this.startEdit(Number(btn.dataset.edit), btn.dataset.type as DavaoEditMode['type']));
    });
    container.querySelectorAll<HTMLInputElement>('.davao-lane-label').forEach(inp => {
      inp.addEventListener('change', e => {
        const target = e.target as HTMLInputElement;
        const lane = this.lanes.find(l => l.id === Number(target.dataset.laneId));
        if (lane) { lane.label = target.value; this.redraw(); }
      });
    });
    container.querySelectorAll<HTMLInputElement>('.davao-distance-input').forEach(inp => {
      inp.addEventListener('change', e => {
        const target = e.target as HTMLInputElement;
        const lane = this.lanes.find(l => l.id === Number(target.dataset.distLane));
        if (lane) lane.distanceM = parseFloat(target.value) || 0;
      });
    });
  }

  // ---- Save config ----

  async save(): Promise<void> {
    const saveStatus = document.getElementById('davao-save-status') as HTMLElement | null;
    const fwEl = document.getElementById('davao-frame-width')  as HTMLInputElement | null;
    const fhEl = document.getElementById('davao-frame-height') as HTMLInputElement | null;
    const fw = parseInt(fwEl?.value ?? '2464', 10);
    const fh = parseInt(fhEl?.value ?? '2048', 10);

    const payload = {
      frame_width:  fw,
      frame_height: fh,
      rois: this.lanes.map(lane => {
        const roi: Record<string, unknown> = { id: lane.id, label: lane.label, polygon: lane.polygon };
        if (lane.tripLineIn  && lane.tripLineIn.length  === 2) roi['trip_line_in']  = lane.tripLineIn;
        if (lane.tripLineOut && lane.tripLineOut.length === 2) roi['trip_line_out'] = lane.tripLineOut;
        if (lane.distanceM > 0) roi['distance_m'] = lane.distanceM;
        return roi;
      }),
    };

    if (saveStatus) saveStatus.textContent = 'Guardando...';
    try {
      const res = await fetch('/davao/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json() as { status?: string; message?: string; requires_restart?: boolean };
      if (!res.ok || data.status === 'error') {
        if (saveStatus) saveStatus.textContent = `✗ Error: ${data.message ?? res.status}`;
        return;
      }
      if (data.requires_restart) {
        if (saveStatus) {
          saveStatus.innerHTML = '✓ Guardado. <button id="btn-davao-do-restart" class="btn-primary btn-small">Reiniciar ahora</button> <button id="btn-davao-skip-restart" class="btn-secondary btn-small">Más tarde</button>';
          document.getElementById('btn-davao-do-restart')?.addEventListener('click', async () => {
            if (saveStatus) saveStatus.textContent = 'Reiniciando...';
            await fetch('/camera/stop');
            await new Promise<void>(r => setTimeout(r, 500));
            await fetch('/camera/start');
            if (saveStatus) saveStatus.textContent = '✓ Reiniciado correctamente.';
          });
          document.getElementById('btn-davao-skip-restart')?.addEventListener('click', () => {
            if (saveStatus) saveStatus.textContent = '✓ Guardado (reinicio pendiente).';
          });
        }
      } else {
        if (saveStatus) saveStatus.textContent = '✓ Guardado.';
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[DAVAO] Error guardando config:', msg);
      if (saveStatus) saveStatus.textContent = `✗ Error de red: ${msg}`;
    }
  }

  // ---- Enable/disable ----

  async setEnabled(enabled: boolean): Promise<void> {
    try {
      const res = await fetch('/davao/setEnabled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) { console.error('[DAVAO] setEnabled failed:', res.status); return; }
      const data = await res.json() as Record<string, unknown>;
      const status = document.getElementById('davao-status-text') as HTMLElement | null;
      if (status) status.textContent = enabled ? 'Habilitado (reinicio req.)' : 'Deshabilitado (reinicio req.)';
      console.log('[DAVAO] setEnabled:', enabled, data);
    } catch (err) {
      console.error('[DAVAO] Error setEnabled:', err);
    }
  }

  // ---- Status ----

  async refreshStatus(): Promise<void> {
    try {
      const res = await fetch('/davao/status');
      if (!res.ok) { console.error('[DAVAO] Status fetch failed:', res.status); return; }
      const data = await res.json() as { vdetActive?: boolean; roisLoaded?: boolean; enabled?: boolean };
      const badge = document.getElementById('davao-status-text') as HTMLElement | null;
      if (badge) {
        const active = data.vdetActive ? '🟢 Activo' : '⚫ Inactivo';
        const rois   = data.roisLoaded  ? 'ROIs OK'   : 'Sin ROIs';
        badge.textContent = `${active} | ${rois}`;
      }
      const check = document.getElementById('davao-enabled-check') as HTMLInputElement | null;
      if (check) check.checked = !!data.enabled;
    } catch (err) {
      console.error('[DAVAO] Error status:', err);
    }
  }
}
