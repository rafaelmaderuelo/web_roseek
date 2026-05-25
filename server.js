import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fetch from 'node-fetch';
import fs from 'fs';

const app = express();

// Middleware for CORS
app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    next();
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDocker = process.env.IS_DOCKER || false;
const configPath = isDocker
    ? '/app/config/config.json'
    : path.join(__dirname, 'config/config.json');

let config;
try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    console.log('Configuración cargada correctamente desde', configPath);
} catch (error) {
    console.error('Error al cargar config.json:', error.message);
    console.error('Asegúrate de que config.json exista en /app/config/ dentro del contenedor.');
    process.exit(1);
}

const requiredFields = {
    'lensApi.host': config.lensApi?.host,
    'lensApi.port': config.lensApi?.port,
    'stream.url': config.stream?.url,
    'server.port': config.server?.port,
    'lensApi.isAxlecounter': config.lensApi?.isAxlecounter
};
const missingFields = Object.entries(requiredFields)
    .filter(([_, value]) => value === undefined || value === null)
    .map(([key]) => key);

if (missingFields.length > 0) {
    console.error('Faltan campos esenciales en config.json:', missingFields.join(', '));
    process.exit(1);
}

const PORT = process.env.PORT || config.server.port;
const CAMERA_HOST = config.lensApi.host;
const CAMERA_PORT = config.lensApi.port;
const STREAM_URL = config.stream.url;
const IS_AXLECOUNTER = config.lensApi.isAxlecounter;
const MEDIAMTX_URL = config.mediamtx?.url || null;
const DAVAO_ENABLED = config.davao?.enabled || false;

app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => {
    console.log('[Server] Sirviendo index.html');
    res.sendFile(path.join(__dirname, 'public/index.html'));
});

app.use(express.json());

app.get('/config', (req, res) => {
    console.log('[Server] Enviando configuración:', { stream: { url: STREAM_URL }, isAxlecounter: IS_AXLECOUNTER, davaoEnabled: DAVAO_ENABLED });
    res.json({
        stream: {
            url: STREAM_URL
        },
        isAxlecounter: IS_AXLECOUNTER,
        davaoEnabled: DAVAO_ENABLED
    });
});

const handleAutofocusWithRoi = async (req, res) => {
    try {
        console.log('[Autofocus] Solicitud recibida:', req.body);
        const { RoiX, RoiY, RoiCX, RoiCY, streamWidth = 1920, streamHeight = 1080 } = req.body;
        const safeStreamWidth = Number.isFinite(Number(streamWidth)) && Number(streamWidth) > 0
            ? Math.round(Number(streamWidth)) : 1920;
        const safeStreamHeight = Number.isFinite(Number(streamHeight)) && Number(streamHeight) > 0
            ? Math.round(Number(streamHeight)) : 1080;

        const xRaw = Number(RoiX);
        const yRaw = Number(RoiY);
        const cxRaw = Number(RoiCX);
        const cyRaw = Number(RoiCY);
        if (![xRaw, yRaw, cxRaw, cyRaw].every(Number.isFinite)) {
            console.log('[Autofocus] ROI inválido (NaN/Inf):', { RoiX, RoiY, RoiCX, RoiCY });
            return res.status(400).send('ROI inválido: valores no numéricos');
        }

        const x = Math.max(0, Math.min(Math.round(xRaw), safeStreamWidth));
        const y = Math.max(0, Math.min(Math.round(yRaw), safeStreamHeight));
        const cx = Math.max(0, Math.min(Math.round(cxRaw), safeStreamWidth - x));
        const cy = Math.max(0, Math.min(Math.round(cyRaw), safeStreamHeight - y));

        if (cx === 0 || cy === 0) {
            console.log('[Autofocus] ROI inválido: cx=', cx, 'cy=', cy);
            return res.status(400).send('ROI inválido: el área debe tener ancho y alto no nulos');
        }

        const queryParams = `RoiX=${x}&RoiY=${y}&RoiCX=${cx}&RoiCY=${cy}`;
        const backendBase = IS_AXLECOUNTER ? '/command' : '/camera';
        const targetUrl = `http://${CAMERA_HOST}:${CAMERA_PORT}${backendBase}/autofocus?${queryParams}`;
        console.log('[Autofocus] Enviando solicitud a:', targetUrl);

        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' }
        });
        const text = await response.text();
        console.log('[Autofocus] Respuesta recibida:', response.status, text);

        res.status(response.status).set('content-type', response.headers.get('content-type') || 'text/plain').send(text);
    } catch (err) {
        console.error('[Autofocus] Error:', err.message);
        res.status(500).send('Error al procesar autofocus con ROI');
    }
};

app.post('/command/autofocusWithRoi', handleAutofocusWithRoi);
app.post('/camera/autofocusWithRoi', handleAutofocusWithRoi);

// WHEP proxy: evita problemas de CORS redirigiendo la señalización WebRTC a través del servidor Node.js
// El frontend llama a /mediamtx-stream/:streamPath/whep, que aquí se reenvía a MediaMTX
if (MEDIAMTX_URL) {
    app.options('/mediamtx-stream/:streamPath/whep', (_req, res) => {
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        res.status(204).end();
    });

    app.post('/mediamtx-stream/:streamPath/whep',
        express.text({ type: ['application/sdp', 'text/*'] }),
        async (req, res) => {
            const { streamPath } = req.params;
            const targetUrl = `${MEDIAMTX_URL}/${streamPath}/whep`;
            console.log(`[WHEP Proxy] Reenviando señalización a: ${targetUrl}`);
            try {
                const response = await fetch(targetUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/sdp' },
                    body: req.body
                });
                const text = await response.text();
                console.log(`[WHEP Proxy] Respuesta de MediaMTX: ${response.status}`);
                res.status(response.status);
                const ct = response.headers.get('content-type');
                if (ct) res.set('content-type', ct);
                const location = response.headers.get('location');
                if (location) res.set('location', location);
                res.set('Access-Control-Allow-Origin', '*');
                res.send(text);
            } catch (err) {
                console.error('[WHEP Proxy Error]:', err.message);
                res.status(502).send('Error al proxiar WHEP: ' + err.message);
            }
        }
    );
}

const proxyPaths = ['/command', '/camera'];
proxyPaths.forEach(prefix => {
    app.use(prefix, async (req, res) => {
        console.log(`[Proxy] Solicitud entrante para el prefijo '${prefix}': ${req.method} ${req.originalUrl}`);

        let backendPath = req.originalUrl;
        const originalIncomingPath = req.originalUrl;

        if (prefix === '/command' && !IS_AXLECOUNTER) {
            backendPath = originalIncomingPath.replace(/^\/command/, '/camera');
            console.log(`[Proxy] Reescribiendo ruta (para backend C++): De '${originalIncomingPath}' a '${backendPath}'`);
        }

        const targetUrl = `http://${CAMERA_HOST}:${CAMERA_PORT}${backendPath}`;
        console.log(`[Proxy] Enviando solicitud a backend: ${req.method} ${targetUrl}`);

        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);

            const forwardBody = ['POST', 'PUT', 'PATCH'].includes(req.method) && req.body && Object.keys(req.body).length > 0;
            const headers = { ...req.headers };
            delete headers.host;
            delete headers['content-length'];
            if (forwardBody) {
                headers['content-type'] = 'application/json';
            }

            const options = {
                method: req.method,
                headers,
                body: forwardBody ? JSON.stringify(req.body) : undefined,
                signal: controller.signal
            };
            const response = await fetch(targetUrl, options);
            clearTimeout(timer);
            const text = await response.text();
            console.log(`[Proxy] Respuesta recibida para ${req.method} ${targetUrl}: ${response.status}`);

            res.status(response.status);
            for (const [key, value] of response.headers.entries()) {
                res.set(key, value);
            }
            res.send(text);
        } catch (err) {
            if (err.name === 'AbortError') {
                console.error(`[Proxy Timeout] ${req.method} ${targetUrl} — 8s timeout exceeded`);
                return res.status(504).json({ error: `Backend timeout (8s) en ${prefix}` });
            }
            console.error(`[Proxy Error] Prefijo '${prefix}', Solicitud Original: ${req.method} ${originalIncomingPath}, Ruta Backend: ${backendPath}, TargetURL: ${targetUrl}. Error: ${err.message}`);
            res.status(502).json({ error: `Error proxy en ${prefix}: ${err.message}` });
        }
    });
});

// ─── DAVAO Vehicle Detector routes ─────────────────────────────────────────

app.get('/davao/config', async (req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(`http://${CAMERA_HOST}:${CAMERA_PORT}/davao/config`, { signal: controller.signal });
        clearTimeout(timer);
        const text = await response.text();
        res.status(response.status).set('content-type', 'application/json').send(text);
    } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') return res.status(504).json({ error: 'Backend timeout' });
        console.error('[DAVAO] Error GET /davao/config:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.put('/davao/config', async (req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(`http://${CAMERA_HOST}:${CAMERA_PORT}/davao/config`, {
            signal: controller.signal,
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req.body)
        });
        clearTimeout(timer);
        const text = await response.text();
        res.status(response.status).set('content-type', 'application/json').send(text);
    } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') return res.status(504).json({ error: 'Backend timeout' });
        console.error('[DAVAO] Error PUT /davao/config:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/davao/setEnabled', async (req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(`http://${CAMERA_HOST}:${CAMERA_PORT}/davao/setEnabled`, {
            signal: controller.signal,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req.body)
        });
        clearTimeout(timer);
        const text = await response.text();
        res.status(response.status).set('content-type', 'application/json').send(text);
    } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') return res.status(504).json({ error: 'Backend timeout' });
        console.error('[DAVAO] Error POST /davao/setEnabled:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/davao/snapshot', async (req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(`http://${CAMERA_HOST}:${CAMERA_PORT}/davao/snapshot`, { signal: controller.signal });
        clearTimeout(timer);
        if (!response.ok) {
            return res.status(response.status).json({ error: 'Snapshot no disponible' });
        }
        const buffer = await response.arrayBuffer();
        res.set('Content-Type', 'image/jpeg');
        res.set('Access-Control-Allow-Origin', '*');
        res.send(Buffer.from(buffer));
    } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') return res.status(504).json({ error: 'Backend timeout' });
        console.error('[DAVAO] Error GET /davao/snapshot:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/davao/status', async (req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(`http://${CAMERA_HOST}:${CAMERA_PORT}/davao/status`, { signal: controller.signal });
        clearTimeout(timer);
        const text = await response.text();
        res.status(response.status).set('content-type', 'application/json').send(text);
    } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') return res.status(504).json({ error: 'Backend timeout' });
        console.error('[DAVAO] Error GET /davao/status:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.listen(PORT, () => {
    console.log(`Servidor iniciado en puerto ${PORT}`);
});