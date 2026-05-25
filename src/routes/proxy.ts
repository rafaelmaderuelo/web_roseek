/**
 * Generic HTTP proxy helper.
 * - Applies a configurable timeout via AbortController.
 * - Filters hop-by-hop response headers that must not be forwarded to clients.
 */

const PROXY_TIMEOUT_MS = 8_000;

/** Hop-by-hop headers that should never be forwarded to downstream clients. */
const BLOCKED_RESPONSE_HEADERS = new Set([
    'transfer-encoding',
    'connection',
    'keep-alive',
    'upgrade',
    'trailer',
    'proxy-authenticate',
    'proxy-authorization',
]);

export interface ProxyResult {
    status: number;
    headers: Record<string, string>;
    body: string;
}

/**
 * Forward an HTTP request to `targetUrl` and return the proxied response.
 * Throws `AbortError` on timeout, or any `fetch` error on network failure.
 */
export async function proxyRequest(
    targetUrl: string,
    options: {
        method: string;
        headers?: Record<string, string>;
        body?: string;
    },
): Promise<ProxyResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

    try {
        const response = await fetch(targetUrl, {
            method:  options.method,
            headers: options.headers,
            body:    options.body,
            signal:  controller.signal,
        });
        clearTimeout(timer);

        const body = await response.text();

        const headers: Record<string, string> = {};
        for (const [key, value] of response.headers.entries()) {
            if (!BLOCKED_RESPONSE_HEADERS.has(key.toLowerCase())) {
                headers[key] = value;
            }
        }

        return { status: response.status, headers, body };
    } catch (err) {
        clearTimeout(timer);
        throw err;
    }
}

/**
 * Build the headers to forward to the upstream backend.
 * Strips headers that would confuse the upstream server.
 */
export function buildForwardHeaders(
    incoming: Record<string, string | string[] | undefined>,
): Record<string, string> {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(incoming)) {
        if (!value) continue;
        const k = key.toLowerCase();
        if (k === 'host' || k === 'content-length') continue;
        headers[key] = Array.isArray(value) ? value.join(', ') : value;
    }
    return headers;
}

/** Returns true if the error is an AbortController timeout. */
export function isAbortError(err: unknown): boolean {
    return err instanceof Error && err.name === 'AbortError';
}
