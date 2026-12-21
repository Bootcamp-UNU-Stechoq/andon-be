import pino from 'pino';
import config from './config/env.js';

// Log terstruktur (P11): satu baris JSON per kejadian, bisa disaring per field
// di dasbor host (misalnya semua error dari mesin MC-01).
//
//   logger.error({ err, event, machineId }, 'pesan')   konteks dulu, pesan kemudian
//
// Level (LOG_LEVEL, bawaan info; tes: silent):
//   error  ada yang gagal dan perlu ditangani   (query agregasi gagal, basis data putus)
//   warn   tidak normal, sistem tetap jalan     (event socket ditolak, transisi tidak sah)
//   info   peristiwa penting                    (aplikasi menyala, cron selesai, shift dikunci)
//   debug  detail pengembangan                  (isi event socket); mati di produksi
//
// redact: access token, cookie refresh token, dan kata sandi tidak pernah
// tertulis di log, juga bila ada yang tidak sengaja mencatat req atau body.
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  '*.password',
  '*.passwordHash',
  'token',
  '*.token',
  'accessToken',
  '*.accessToken',
];

export function createLogger(options = {}, destination = undefined) {
  return pino({
    level: config.logLevel,
    redact: REDACT_PATHS,
    base: { service: 'andon-backend', env: config.env },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...options,
  }, destination);
}

const logger = createLogger();
export default logger;
