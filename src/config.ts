import fs from 'fs';
import path from 'path';
import type { AppConfig } from './types/config.js';

// path.resolve() uses process.cwd() which is stable in all runtime contexts:
//   Docker (WORKDIR /app)         → /app/config/config.json          ✓
//   tsx watch (run from proj root) → .../WEB_LENS_ROSEEK/config/...  ✓
//   PM2 bare-metal                 → project directory/config/...     ✓
const configPath = path.resolve(process.cwd(), 'config/config.json');

let config: AppConfig;
try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as AppConfig;
    console.log('[Config] Loaded from', configPath);
} catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[Config] Failed to load config.json:', msg);
    process.exit(1);
}

const REQUIRED: Array<[string, unknown]> = [
    ['lensApi.host',         config.lensApi?.host],
    ['lensApi.port',         config.lensApi?.port],
    ['lensApi.isAxlecounter',config.lensApi?.isAxlecounter],
    ['stream.url',           config.stream?.url],
    ['server.port',          config.server?.port],
];

const missing = REQUIRED
    .filter(([, value]) => value === undefined || value === null)
    .map(([key]) => key);

if (missing.length > 0) {
    console.error('[Config] Missing required fields:', missing.join(', '));
    process.exit(1);
}

export default config;
