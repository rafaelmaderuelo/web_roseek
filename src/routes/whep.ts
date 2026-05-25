import { Router } from 'express';
import type { Request, Response } from 'express';
import express from 'express';
import { isAbortError } from './proxy.js';

const WHEP_TIMEOUT_MS = 8_000;

export function createWhepRouter(mediamtxUrl: string): Router {
    const router = Router();

    // Preflight — browsers send OPTIONS before the WebRTC WHEP POST
    router.options('/:streamPath/whep', (_req: Request, res: Response) => {
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        res.status(204).end();
    });

    router.post(
        '/:streamPath/whep',
        express.text({ type: ['application/sdp', 'text/*'] }),
        async (req: Request, res: Response): Promise<void> => {
            const { streamPath } = req.params;
            const targetUrl = `${mediamtxUrl}/${streamPath}/whep`;
            console.log(`[WHEP] Forwarding signaling → ${targetUrl}`);

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), WHEP_TIMEOUT_MS);

            try {
                const response = await fetch(targetUrl, {
                    method:  'POST',
                    headers: { 'Content-Type': 'application/sdp' },
                    body:    req.body as string,
                    signal:  controller.signal,
                });
                clearTimeout(timer);

                const text = await response.text();
                res.status(response.status);

                const ct = response.headers.get('content-type');
                if (ct) res.set('content-type', ct);

                const location = response.headers.get('location');
                if (location) res.set('location', location);

                res.set('Access-Control-Allow-Origin', '*');
                res.send(text);
            } catch (err) {
                clearTimeout(timer);
                if (isAbortError(err)) {
                    res.status(504).json({ error: 'WHEP signaling timeout (8s)' });
                    return;
                }
                const msg = err instanceof Error ? err.message : String(err);
                console.error('[WHEP] Error:', msg);
                res.status(502).json({ error: 'Error al proxiar WHEP: ' + msg });
            }
        },
    );

    return router;
}
