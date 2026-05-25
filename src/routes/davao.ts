import { Router } from 'express';
import type { Request, Response as ExpressResponse } from 'express';
import { isAbortError } from './proxy.js';

// Alias for the Web API fetch Response to avoid collision with Express Response
type FetchResponse = Awaited<ReturnType<typeof fetch>>;

const TIMEOUT_MS = 8_000;

/** Wraps fetch with a hard timeout. Throws AbortError on timeout. */
async function timedFetch(url: string, options?: RequestInit): Promise<FetchResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(timer);
        return res;
    } catch (err) {
        clearTimeout(timer);
        throw err;
    }
}

/** Centralised error responder for DAVAO route handlers. */
function handleError(res: ExpressResponse, err: unknown, route: string): void {
    if (isAbortError(err)) {
        res.status(504).json({ error: 'Backend timeout (8s)' });
        return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[DAVAO] Error ${route}:`, msg);
    res.status(500).json({ error: msg });
}

export function createDavaoRouter(cameraHost: string, cameraPort: number): Router {
    const router = Router();
    const base = `http://${cameraHost}:${cameraPort}/davao`;

    // GET /davao/config
    router.get('/config', async (_req: Request, res: ExpressResponse): Promise<void> => {
        try {
            const r = await timedFetch(`${base}/config`);
            const text = await r.text();
            res.status(r.status).set('content-type', 'application/json').send(text);
        } catch (err) { handleError(res, err, 'GET /config'); }
    });

    // PUT /davao/config
    router.put('/config', async (req: Request, res: ExpressResponse): Promise<void> => {
        try {
            const r = await timedFetch(`${base}/config`, {
                method:  'PUT',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify(req.body),
            });
            const text = await r.text();
            res.status(r.status).set('content-type', 'application/json').send(text);
        } catch (err) { handleError(res, err, 'PUT /config'); }
    });

    // POST /davao/setEnabled
    router.post('/setEnabled', async (req: Request, res: ExpressResponse): Promise<void> => {
        try {
            const r = await timedFetch(`${base}/setEnabled`, {
                method:  'POST',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify(req.body),
            });
            const text = await r.text();
            res.status(r.status).set('content-type', 'application/json').send(text);
        } catch (err) { handleError(res, err, 'POST /setEnabled'); }
    });

    // GET /davao/snapshot  — binary response (image/jpeg)
    router.get('/snapshot', async (_req: Request, res: ExpressResponse): Promise<void> => {
        try {
            const r = await timedFetch(`${base}/snapshot`);
            if (!r.ok) {
                res.status(r.status).json({ error: 'Snapshot no disponible' });
                return;
            }
            const buffer = await r.arrayBuffer();
            res.set('Content-Type', 'image/jpeg')
               .set('Access-Control-Allow-Origin', '*')
               .send(Buffer.from(buffer));
        } catch (err) { handleError(res, err, 'GET /snapshot'); }
    });

    // GET /davao/status
    router.get('/status', async (_req: Request, res: ExpressResponse): Promise<void> => {
        try {
            const r = await timedFetch(`${base}/status`);
            const text = await r.text();
            res.status(r.status).set('content-type', 'application/json').send(text);
        } catch (err) { handleError(res, err, 'GET /status'); }
    });

    return router;
}
