import { Router } from 'express';
import type { Request, Response } from 'express';
import { proxyRequest, buildForwardHeaders, isAbortError } from './proxy.js';

interface RoiBody {
    RoiX: unknown;
    RoiY: unknown;
    RoiCX: unknown;
    RoiCY: unknown;
    streamWidth?: unknown;
    streamHeight?: unknown;
}

interface CameraRouterOptions {
    cameraHost: string;
    cameraPort: number;
    isAxlecounter: boolean;
}

export function createCameraRouter(opts: CameraRouterOptions): Router {
    const { cameraHost, cameraPort, isAxlecounter } = opts;
    const router = Router();

    // ─── Autofocus with ROI ─────────────────────────────────────────────────
    const handleAutofocusWithRoi = async (req: Request, res: Response): Promise<void> => {
        try {
            const { RoiX, RoiY, RoiCX, RoiCY, streamWidth = 1920, streamHeight = 1080 } =
                req.body as RoiBody;

            const safeW = Number.isFinite(Number(streamWidth))  && Number(streamWidth)  > 0
                ? Math.round(Number(streamWidth))  : 1920;
            const safeH = Number.isFinite(Number(streamHeight)) && Number(streamHeight) > 0
                ? Math.round(Number(streamHeight)) : 1080;

            const xRaw  = Number(RoiX);
            const yRaw  = Number(RoiY);
            const cxRaw = Number(RoiCX);
            const cyRaw = Number(RoiCY);

            if (![xRaw, yRaw, cxRaw, cyRaw].every(Number.isFinite)) {
                res.status(400).json({ error: 'ROI inválido: valores no numéricos' });
                return;
            }

            const x  = Math.max(0, Math.min(Math.round(xRaw),  safeW));
            const y  = Math.max(0, Math.min(Math.round(yRaw),  safeH));
            const cx = Math.max(0, Math.min(Math.round(cxRaw), safeW - x));
            const cy = Math.max(0, Math.min(Math.round(cyRaw), safeH - y));

            if (cx === 0 || cy === 0) {
                res.status(400).json({ error: 'ROI inválido: área con ancho o alto nulos' });
                return;
            }

            const backendBase = isAxlecounter ? '/command' : '/camera';
            const targetUrl   = `http://${cameraHost}:${cameraPort}${backendBase}/autofocus`
                              + `?RoiX=${x}&RoiY=${y}&RoiCX=${cx}&RoiCY=${cy}`;
            console.log('[Autofocus] →', targetUrl);

            const result = await proxyRequest(targetUrl, {
                method:  'POST',
                headers: { 'Content-Type': 'text/plain' },
            });
            res.status(result.status).set(result.headers).send(result.body);
        } catch (err) {
            if (isAbortError(err)) {
                res.status(504).json({ error: 'Backend timeout (8s) en autofocus' });
                return;
            }
            const msg = err instanceof Error ? err.message : String(err);
            console.error('[Autofocus] Error:', msg);
            res.status(500).json({ error: 'Error al procesar autofocus con ROI' });
        }
    };

    router.post('/command/autofocusWithRoi', handleAutofocusWithRoi);
    router.post('/camera/autofocusWithRoi',  handleAutofocusWithRoi);

    // ─── Generic proxy for /command and /camera ──────────────────────────────
    const PROXY_PREFIXES = ['/command', '/camera'] as const;

    for (const prefix of PROXY_PREFIXES) {
        router.use(prefix, async (req: Request, res: Response): Promise<void> => {
            // When not in axlecounter mode, /command requests are rewritten to /camera
            // so the C++ backend always receives /camera paths.
            let backendPath = req.originalUrl;
            if (prefix === '/command' && !isAxlecounter) {
                backendPath = req.originalUrl.replace(/^\/command/, '/camera');
                console.log(`[Proxy] Rewrite: ${req.originalUrl} → ${backendPath}`);
            }

            const targetUrl = `http://${cameraHost}:${cameraPort}${backendPath}`;
            console.log(`[Proxy ${prefix}] ${req.method} → ${targetUrl}`);

            const hasBody = ['POST', 'PUT', 'PATCH'].includes(req.method)
                         && req.body !== undefined
                         && Object.keys(req.body as object).length > 0;

            const headers = buildForwardHeaders(req.headers as Record<string, string>);
            if (hasBody) headers['content-type'] = 'application/json';

            try {
                const result = await proxyRequest(targetUrl, {
                    method:  req.method,
                    headers,
                    body:    hasBody ? JSON.stringify(req.body) : undefined,
                });
                res.status(result.status).set(result.headers).send(result.body);
            } catch (err) {
                if (isAbortError(err)) {
                    res.status(504).json({ error: `Backend timeout (8s) en ${prefix}` });
                    return;
                }
                const msg = err instanceof Error ? err.message : String(err);
                console.error(`[Proxy Error] ${prefix} ${req.method} ${targetUrl}: ${msg}`);
                res.status(502).json({ error: `Error proxy en ${prefix}: ${msg}` });
            }
        });
    }

    return router;
}
