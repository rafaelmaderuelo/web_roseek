// Typed interfaces for config/config.json

export interface LensApiConfig {
  host: string;
  port: number;
  isAxlecounter: boolean;
}

export interface StreamConfig {
  url: string;
}

export interface MediamtxConfig {
  url: string;
}

export interface ServerConfig {
  port: number;
}

export interface DavaoConfig {
  enabled: boolean;
}

export interface AppConfig {
  lensApi: LensApiConfig;
  stream: StreamConfig;
  mediamtx?: MediamtxConfig;
  server: ServerConfig;
  davao?: DavaoConfig;
}
