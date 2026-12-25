import 'dotenv/config';

// Semua variabel lingkungan dibaca di satu tempat. Bila ada yang wajib
// belum diisi, server berhenti saat menyala, bukan saat request pertama.
const env = process.env.NODE_ENV ?? 'development';
const isTest = env === 'test';
const databaseUrl = isTest ? process.env.DATABASE_URL_TEST : process.env.DATABASE_URL;

const required = {
  [isTest ? 'DATABASE_URL_TEST' : 'DATABASE_URL']: databaseUrl,
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
};
// Produksi (P11): CORS_ORIGIN wajib (bawaan localhost tidak berlaku di host)
if (env === 'production') required.CORS_ORIGIN = process.env.CORS_ORIGIN;
const missing = Object.entries(required).filter(([, value]) => !value).map(([key]) => key);
if (missing.length > 0) {
  throw new Error(`Variabel lingkungan belum diisi: ${missing.join(', ')}`);
}
// Rahasia pendek mudah ditebak; di produksi minimal 32 karakter acak
if (env === 'production' && process.env.JWT_ACCESS_SECRET.length < 32) {
  throw new Error('JWT_ACCESS_SECRET produksi minimal 32 karakter acak');
}

/** Angka ≥ 0 dari variabel lingkungan; kosong atau bukan angka = bawaan. */
const number = (name, fallback) => {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) && value >= 0 ? value : fallback;
};
const onOff = (name, fallback) => (process.env[name] ? process.env[name] === 'on' : fallback);

const config = {
  env,
  port: Number(process.env.PORT) || 3000,
  databaseUrl,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 7,
  // Bawaan: Secure di produksi/staging (HTTPS), tidak di laptop (http://localhost).
  // COOKIE_SECURE=true|false menimpa bawaan ini.
  cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : env === 'production',
  // CORS dengan credentials wajib menyebut origin satu per satu; '*' ditolak peramban
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  // Jumlah proxy tepercaya di depan aplikasi (P12). Dipakai Express untuk
  // membaca IP klien dari X-Forwarded-For (batas percobaan login, log).
  // Host seperti Railway/Render punya satu; 0 di laptop.
  trustProxy: number('TRUST_PROXY', env === 'production' ? 1 : 0),
  // Produksi memeriksa sertifikat basis data (P12). DB_SSL_VERIFY=off hanya
  // untuk server dengan sertifikat buatan sendiri di jaringan tertutup.
  dbSslVerify: onOff('DB_SSL_VERIFY', true),
  // Query yang lebih lama dari ini dianggap gagal, agar satu laporan berat
  // tidak menahan koneksi selamanya
  dbQueryTimeoutMs: number('DB_QUERY_TIMEOUT_MS', 30_000),
  // Swagger UI di /api/docs: mati di produksi kecuali API_DOCS=on
  apiDocs: onOff('API_DOCS', env !== 'production'),
  // Login gagal yang diizinkan per email+IP dalam 15 menit
  loginMaxAttempts: number('LOGIN_MAX_ATTEMPTS', 10) || 10,
  // Catatan event yang ditolak dihapus setelah sekian hari
  ingestErrorRetentionDays: number('INGEST_ERROR_RETENTION_DAYS', 90) || 90,
  // Cron agregasi OEE per jam (P9). Hanya boleh berjalan di satu instance:
  // OEE_CRON=off di instance lain
  oeeCron: process.env.OEE_CRON !== 'off',
  // Target OEE di kartu laporan (P10), pecahan 0–1. Bawaan 0,85 (kelas dunia)
  oeeTarget: Number(process.env.OEE_TARGET) || 0.85,
  // Level log pino (P11). Tes diam kecuali LOG_LEVEL diisi
  logLevel: process.env.LOG_LEVEL || (isTest ? 'silent' : 'info'),
};

export default config;
