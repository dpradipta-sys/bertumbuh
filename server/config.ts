import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  databasePath: string;
  privateUploadDir: string;
  sessionSecret: string;
  sessionTtlHours: number;
  appTimezone: string;
  appOrigin: string;
  maxUploadBytes: number;
  externalChannels: {
    whatsappConfigured: boolean;
    emailConfigured: boolean;
    pushConfigured: boolean;
  };
}

function resolvePath(input: string): string {
  return path.isAbsolute(input) ? input : path.resolve(process.cwd(), input);
}

export function loadConfig(): AppConfig {
  const databasePath = resolvePath(process.env.DATABASE_PATH || './data/bertumbuh.sqlite');
  const privateUploadDir = resolvePath(process.env.PRIVATE_UPLOAD_DIR || './storage/private');

  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  fs.mkdirSync(privateUploadDir, { recursive: true });

  const sessionSecret =
    process.env.SESSION_SECRET ||
    crypto.createHash('sha256').update(`bertumbuh-dev-${process.cwd()}`).digest('hex');

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 4000),
    databasePath,
    privateUploadDir,
    sessionSecret,
    sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 168),
    appTimezone: process.env.APP_TIMEZONE || 'Asia/Jakarta',
    appOrigin: process.env.APP_ORIGIN || 'http://localhost:5173',
    maxUploadBytes: 5 * 1024 * 1024, // 5 MB
    externalChannels: {
      whatsappConfigured: Boolean(process.env.WHATSAPP_API_URL && process.env.WHATSAPP_API_TOKEN),
      emailConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM),
      pushConfigured: Boolean(process.env.WEB_PUSH_PUBLIC_KEY && process.env.WEB_PUSH_PRIVATE_KEY),
    },
  };
}

export const config = loadConfig();
