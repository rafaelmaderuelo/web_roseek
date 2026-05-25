import express from 'express';
import path from 'path';
import config from './config.js';
import { createCameraRouter } from './routes/camera.js';
import { createWhepRouter }   from './routes/whep.js';
import { createDavaoRouter }  from './routes/davao.js';

// ─── Constants from config ────────────────────────────────────────────────────

// process.cwd() is stable in all runtime contexts:
//   Docker (WORKDIR /app, node dist/server.cjs) → /app/public   ✓
//   Dev    (tsx watch from project root)         → .../public    ✓
//   PM2    (started from project root)           → .../public    ✓
const publicDir      = path.resolve(process.cwd(), 'public');

const PORT           = process.env.PORT ? Number(process.env.PORT) : config.server.port;
const CAMERA_HOST    = config.lensApi.host;
const CAMERA_PORT    = config.lensApi.port;
const STREAM_URL     = config.stream.url;
const IS_AXLECOUNTER = config.lensApi.isAxlecounter;
const MEDIAMTX_URL   = config.mediamtx?.url ?? null;
const DAVAO_ENABLED  = config.davao?.enabled ?? false;

// ─── App setup ────────────────────────────────────────────────────────────────
const app = express();

// CORS — same-origin + LAN access
app.use((_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    next();
});

// Static files (public/) — registered before json middleware so we don't
// accidentally try to parse binary requests.
app.use(express.static(publicDir));

app.use(express.json());

// ─── Routes ───────────────────────────────────────────────────────────────────

// Frontend config endpoint — exposes only what the browser needs to know
app.get('/config', (_req, res) => {
    console.log('[Server] GET /config');
    res.json({
        stream:        { url: STREAM_URL },
        isAxlecounter: IS_AXLECOUNTER,
        davaoEnabled:  DAVAO_ENABLED,
    });
});

// Lens / camera control (proxy to C++ backend)
app.use(createCameraRouter({
    cameraHost:    CAMERA_HOST,
    cameraPort:    CAMERA_PORT,
    isAxlecounter: IS_AXLECOUNTER,
}));

// WebRTC WHEP signaling proxy (only when MediaMTX is configured)
if (MEDIAMTX_URL) {
    app.use('/mediamtx-stream', createWhepRouter(MEDIAMTX_URL));
}

// DAVAO vehicle detector routes (always registered; visibility driven by config flag)
app.use('/davao', createDavaoRouter(CAMERA_HOST, CAMERA_PORT));

// Fallback: serve index.html for the root
app.get('/', (_req, res) => {
    console.log('[Server] Serving index.html');
    res.sendFile(path.join(publicDir, 'index.html'));
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
    const env = process.env.NODE_ENV ?? 'development';
    console.log(`[Server] Listening on port ${PORT} (${env})`);
    console.log(`[Server] Camera backend : http://${CAMERA_HOST}:${CAMERA_PORT} | axlecounter=${IS_AXLECOUNTER}`);
    console.log(`[Server] Stream URL     : ${STREAM_URL}`);
    if (MEDIAMTX_URL)  console.log(`[Server] MediaMTX       : ${MEDIAMTX_URL}`);
    if (DAVAO_ENABLED) console.log('[Server] DAVAO vehicle detector: enabled');
});
