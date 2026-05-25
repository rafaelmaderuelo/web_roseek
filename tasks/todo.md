# WEB_LENS_ROSEEK — Task State

## Status: Phase 3 COMPLETADA — desplegada en pre-producción

---

## Completado

### Phase 1 — Environment cleanup ✓
- [x] Dockerfile: node:22-alpine, tini, sin npm en runtime
- [x] ecosystem.config.cjs, package.json v2.0.0, .dockerignore
- [x] vendor/adapter.js local (sin CDN), index.html limpio
- [x] ROSEEKWEB_UP/DOWN.sh, roseek_web.yml con healthcheck

### Phase 2 — Backend TypeScript ✓
- [x] src/types/config.ts, src/config.ts (process.cwd())
- [x] src/routes/proxy.ts, camera.ts, whep.ts, davao.ts
- [x] src/server.ts — typecheck 0 errores, dist/server.cjs (1.1 MB)
- [x] Docker validado en target

### Phase 3 — Frontend TypeScript (Vite IIFE) ✓
- [x] Paso 1: Vite + vite.config.ts (IIFE → public/dist/main.js), tsconfig.frontend.json
- [x] Paso 2: public/src/types/index.ts — interfaces compartidas
- [x] Paso 3: public/src/ui-utils.ts — helpers DOM + RoiManager
- [x] Paso 4: public/src/stream-manager.ts — WebRTC/WHEP + zoom/pan
- [x] Paso 5: public/src/lens-control.ts — iris/zoom/focus
- [x] Paso 6: public/src/exposure-control.ts — auto/manual, polling
- [x] Paso 7: public/src/led-control.ts — LED modes/intensidad/pulso
- [x] Paso 8: public/src/isp-control.ts — MeteringManager + IspController + AdvancedController
- [x] Paso 9: public/src/device-control.ts + heat-control.ts + davao-control.ts
- [x] Paso 10: public/src/main.ts — entry point, wiring de callbacks
- [x] Typecheck: 0 errores; build: public/dist/main.js (143 kB)
- [x] public/index.html: src="dist/main.js", init via window.__roseekBootstrap
- [x] roseek_web.yml: volume mount ./public/dist/main.js
- [x] Desplegada en PC de pre-producción

---

## Pendiente — Phase 4: Validación funcional + limpieza

### Verificación en pre-producción (manual) ✓
- [x] Validado sin problemas aparentes de lógica y funcionamiento

### Limpieza post-validación ✓
- [x] public/app.js → public/app.js.bak (archivado, ya no referenciado)
- [x] roseek_web.yml no monta app.js (confirmado)
- [x] Migración completa — DONE

---

## Key Technical Decisions

| Decision | Reason |
|---|---|
| `--format=cjs` (bundles express) | Docker Desktop en Windows: npm registry unreachable dentro del contenedor |
| `process.cwd()` en lugar de `__dirname` | `import.meta.url` vacío en bundle CJS |
| Sin pm2 en Docker | `restart: unless-stopped` + tini suficiente; pm2 añade ~200 MB |
| Vite IIFE para frontend | Un solo archivo JS autocontenido, sin módulos ES en browser |
| `window.__roseekBootstrap` | Inicialización diferida: config debe estar lista antes de bootstrap |
| StreamManager owns mouse events | Pan + ROI ya wired en constructor; main.ts no duplica |


---

## Completed (this session)

### Phase 1 — Environment cleanup
- [x] Dockerfile: node:18 → node:22-alpine
- [x] ecosystem.config.cjs: watch/instances/comments fixed
- [x] package.json: scripts, version 2.0.0, engines, removed fluent-ffmpeg
- [x] .dockerignore: created
- [x] public/vendor/adapter.js: downloaded locally (no CDN)
- [x] public/index.html: removed CDN + Cloudflare script
- [x] ROSEEKWEB_UP/DOWN.sh: shebang + relative paths
- [x] roseek_web.yml: no version:, healthcheck added, no command: override

### Phase 2 — TypeScript backend migration
- [x] Toolchain: typescript, esbuild, tsx, @types/express, @types/node
- [x] src/types/config.ts — AppConfig interfaces
- [x] src/config.ts — typed config loader (uses process.cwd())
- [x] src/routes/proxy.ts — unified proxyRequest()
- [x] src/routes/camera.ts — /command, /camera, autofocusWithRoi
- [x] src/routes/whep.ts — WebRTC WHEP proxy
- [x] src/routes/davao.ts — 5 vehicle detector endpoints
- [x] src/server.ts — clean entry point (uses process.cwd())
- [x] tsconfig.json: strict, noEmit, moduleResolution: bundler
- [x] typecheck: 0 errors; build: dist/server.cjs (1.1MB, express bundled)

### Docker fix (last action this session)
- [x] Switched from --format=esm --packages=external → --format=cjs (bundles express)
- [x] Removed npm ci from Dockerfile (zero network needed in Docker build)
- [x] Fixed import.meta.url → process.cwd() in server.ts and config.ts
- [x] Smoke test: dist/server.cjs starts, GET /config returns correct JSON
- [x] Docker build validado en target: web arranca correctamente

---

## Phase 3 — Frontend TypeScript migration (IN PROGRESS)

### Completado
- [x] Paso 1: Vite instalado + vite.config.ts (IIFE output → public/dist/main.js)
- [x] Paso 1b: tsconfig.frontend.json separado (DOM lib, bundler moduleResolution)
- [x] Paso 1c: package.json: scripts build:frontend + typecheck:frontend
- [x] Paso 2: public/src/types/index.ts — interfaces completas (Point, Rect, LensValues, IspValues, LedValues, AppConfig, etc.)
- [x] Paso 3: public/src/ui-utils.ts — getEl, requireEl, capitalize, debounce, showStatus, RoiManager class
- [x] Typecheck: 0 errores en todos los módulos creados

---

## Next: Docker build verification

```bash
# Must run before anything else in next session:
docker build -t roseek-web .
# Expected: completes in ~15-30s (no npm, just tini + file copies)

# Then smoke test the container:
docker run --rm \
  -v ${PWD}/config:/app/config \
  -v ${PWD}/public:/app/public \
  -p 3000:3000 \
  roseek-web
# Expected: server starts, GET http://localhost:3000/config returns JSON

# Transfer to target (no internet on target):
docker save roseek-web | gzip > roseek-web.tar.gz
```

---

### Pendiente (en orden)
- [ ] Paso 4: public/src/stream-manager.ts — WebRTC/WHEP + zoom/pan (líneas 346–1086)
- [ ] Paso 5: public/src/lens-control.ts — iris/zoom/focus (líneas 1605–1965)
- [ ] Paso 6: public/src/exposure-control.ts (líneas 2013–2183)
- [ ] Paso 7: public/src/led-control.ts (líneas 2184–2670)
- [ ] Paso 8: public/src/isp-control.ts — metering + ISP + advanced (líneas 1395–3201)
- [ ] Paso 9: public/src/device-control.ts + heat-control.ts (líneas 2671–4407)
- [ ] Paso 10: public/src/main.ts — entry point, reemplaza public/app.js
- [ ] Actualizar roseek_web.yml: volume mount ./public/dist:/app/public/dist
- [ ] Actualizar public/index.html: script src → ./dist/main.js

### Target module structure (actualizado)
```
public/src/
  types/index.ts        ✓ — interfaces compartidas
  ui-utils.ts           ✓ — DOM helpers, debounce, RoiManager
  stream-manager.ts        — WebRTC/WHEP stream + zoom/pan
  lens-control.ts          — iris, zoom, focus
  exposure-control.ts      — exposición/ganancia
  led-control.ts           — LED control
  isp-control.ts           — ISP + metering + advanced
  device-control.ts        — device info, perfiles (NUEVO)
  heat-control.ts          — heat coil control (NUEVO)
  main.ts                  — entry point
```

---

## Key Technical Decisions (do not reverse)

| Decision | Reason |
|---|---|
| `--format=cjs` (bundles express) | Docker Desktop on Windows: npm registry unreachable inside container, build hangs |
| `process.cwd()` instead of `__dirname` | `import.meta.url` empty in CJS bundle; `cwd()` is stable in Docker (WORKDIR /app) and dev (run from project root) |
| No pm2 in Docker | `restart: unless-stopped` + tini as PID 1 is sufficient; pm2 added ~200MB image size |
| `--packages=external` REMOVED | Was the root cause of the Docker npm problem |
| Vite for frontend build | HMR for dev, optimized bundle for prod; simpler than raw esbuild for multi-file TS |

---

## Critical File Map

| File | Role |
|---|---|
| `src/server.ts` | Entry point |
| `src/config.ts` | Config loader (reads config/config.json via process.cwd()) |
| `src/routes/camera.ts` | /command, /camera, /focus with ROI transform |
| `src/routes/whep.ts` | WHEP WebRTC proxy → MediaMTX |
| `src/routes/davao.ts` | 5 vehicle detector endpoints |
| `src/routes/proxy.ts` | Shared proxyRequest() helper |
| `src/types/config.ts` | AppConfig interfaces |
| `dist/server.cjs` | Compiled output (express bundled in, 1.1MB) |
| `Dockerfile` | Single-stage, copies dist/ only, zero npm |
| `roseek_web.yml` | Docker Compose, volumes for config+public |
| `public/app.js` | Frontend monolith (4613 lines) — Phase 3 target |
| `config/config.json` | Runtime config (camera IP, ports, flags) |
