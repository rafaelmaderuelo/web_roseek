# WEB_LENS_ROSEEK — Claude Guide

Web UI for ROSEEK lens control and video streaming.
Communicates with the `CODE/` C++ camera binary via HTTP proxy.

**Independent subsystem** — do not assume `CODE/`, `VES/`, or `OCR_SERVER/` changes are in scope unless explicitly requested.

---

## Quick Reference

| Task | Command |
|---|---|
| Dev server | `npm run dev` (nodemon, auto-reload) |
| Production local | `node server.js` |
| Production PM2 | `pm2 start ecosystem.config.cjs` |
| Docker deploy | `docker-compose -f roseek_web.yml up -d` or `./ROSEEKWEB_UP.sh` |
| Docker stop | `./ROSEEKWEB_DOWN.sh` |
| No build step | `"type": "module"` — Node.js ES modules, served directly |

**Port:** 3000 (configurable in `config/config.json`)

---

## Stack

| Layer | Technology |
|---|---|
| Backend | Node.js + Express.js (ES modules) |
| Frontend | Vanilla JavaScript — `LensController` class |
| Streaming | WebRTC via MediaMTX (WHEP protocol) |
| Process manager | PM2 (`ecosystem.config.cjs`) |
| Container | Docker + Docker Compose (`roseek_web.yml`) |
| No TypeScript | Plain JS, no bundler, no transpilation |

---

## Architecture

```
Browser ──── Express (port 3000)
              │
              ├── GET /command?... ──► proxy → lensApiHost (CODE/ binary)
              ├── GET /camera?...  ──► proxy → lensApiHost (CODE/ binary)
              ├── POST /focus      ──► coordinate transform + proxy (browser % → camera px)
              ├── WebRTC WHEP proxy ──► MediaMTX (mediamtxUrl)
              └── Static files ──► public/ (index.html, app.js, styles.css)
```

**axlecounterMode** (config.json):
- `false` → routes `/camera` to CODE/ backend (default camera mode)
- `true` → routes `/command` (axle counter variant)

---

## Key Files

| File | Size | Purpose |
|---|---|---|
| `server.js` | 210 lines | Express server — all routes, proxying, autofocus ROI logic |
| `public/app.js` | 237 KB | `LensController` class — stream, zoom/pan, sliders, ROI selection |
| `public/index.html` | 44 KB | UI layout — video container, control panels |
| `public/styles.css` | 11 KB | Styling |
| `config/config.json` | ~20 lines | Runtime config (camera host, stream URL, port) |
| `ecosystem.config.cjs` | — | PM2 process configuration |
| `Dockerfile` | — | Docker image definition |
| `roseek_web.yml` | — | Docker Compose service definition |

**Never read:** `node_modules/`, `public/app.min.js`, `public/app_bk.js`
**For `app.js` (237KB):** Grep for method/class name first, then read with `offset+limit`.
**For `server.js` (210 lines):** Safe to read in full.

---

## Configuration (`config/config.json`)

| Key | Example value | Purpose |
|---|---|---|
| `lensApiHost` | `"10.22.58.119:8098"` | Camera C++ backend address |
| `streamUrl` | `"/mediamtx-stream/cam"` | MJPEG/H264 stream path |
| `mediamtxUrl` | `"localhost:8889"` | MediaMTX WebRTC endpoint |
| `port` | `3000` | Express server port |
| `axlecounterMode` | `false` | Route `/camera` vs `/command` |

Config is **volume-mounted** in Docker — modify without rebuilding the image.

---

## Deployment

Target machine has **no internet access** (same rule as CODE/ Docker deploys).

**Arquitectura por target — usar el tarball correcto:**

| Target | Arquitectura | Tarball |
|---|---|---|
| FOX | x86_64 | `roseek-web-amd64.tar.gz` |
| WOLF (Jetson NX) | aarch64 | `roseek-web-arm64.tar.gz` |
| SEAGULL (Rockchip) | aarch64 | `roseek-web-arm64.tar.gz` |

> **IMPORTANTE:** `docker build` sin `--platform` genera una imagen para la arquitectura del
> host de build (normalmente x86_64). Cargada en SEAGULL/WOLF → `exec format error` → restart loop.
> Usar siempre `ROSEEKWEB_BUILD.sh` para generar el tarball correcto.

**Build (en la máquina dev x86 con internet):**
```bash
cd WEB_LENS_ROSEEK
./ROSEEKWEB_BUILD.sh arm64    # solo ARM  (SEAGULL / WOLF)
./ROSEEKWEB_BUILD.sh amd64    # solo x86  (FOX)
./ROSEEKWEB_BUILD.sh both     # ambas arquitecturas
```

**Transferir y desplegar en el target:**
```bash
scp roseek-web-arm64.tar.gz user@target:/home/user/roseek_app_prod/
ssh user@target
gunzip -c roseek-web-arm64.tar.gz | docker load
cd WEB_LENS_ROSEEK && ./ROSEEKWEB_UP.sh   # aborta si arch incorrecta
```

- **No `apt-get`** en Dockerfile para dependencias de runtime
- `node_modules/` está en la imagen — todas las deps deben estar en `package.json`
- Config y ficheros public son volume-mounted — no hace falta rebuild para cambios de UI

---

## JS Development Standards

- **ES modules:** `import`/`export`, not `require()` — `"type": "module"` in package.json
- **No TypeScript:** plain `.js` files, no transpilation
- **No bundler:** files in `public/` are served as-is — import paths must be relative
- **Async:** use `async/await` — no callback pyramid
- **Logging:** `console.log('[WEB_LENS]', ...)` or structured format; never leak credentials in logs
- **No external state:** all server state via `config.json` — no database, no session
- **Spanish UI:** labels and comments are in Spanish — keep consistent
- **Error handling:** always return JSON `{"error": "description"}` from API routes, not HTML error pages

---

## API Routes (server.js)

| Method | Route | Action |
|---|---|---|
| GET | `/command` | Proxy to `lensApiHost/command` (axlecounterMode=true) |
| GET | `/camera` | Proxy to `lensApiHost/camera` (axlecounterMode=false) |
| POST | `/focus` | ROI autofocus — transforms browser % coords to camera pixel coords, then proxy |
| GET | `/stream` | MJPEG/H264 stream proxy or redirect |
| — | WHEP endpoint | WebRTC proxy to MediaMTX |
| GET | `/*` | Static files from `public/` |

**Thread safety:** Node.js is single-threaded — no mutex needed, but avoid blocking the event loop.
**Timeout rule:** proxied requests should have a timeout (don't hang indefinitely on camera backend failure).

---

## Custom Commands

| Command | Purpose |
|---|---|
| `/project:weblens-deploy` | Docker deploy workflow step-by-step |
| `/project:weblens-review` | JS/Node.js code review checklist |
