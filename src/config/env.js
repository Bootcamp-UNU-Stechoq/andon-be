import 'dotenv/config';

// Semua variabel lingkungan dibaca di satu tempat. Bila ada yang wajib
// belum diisi, server berhenti saat menyala, bukan saat request pertama.
const isTest = process.env.NODE_ENV === 'test';
const databaseUrl = isTest ? process.env.DATABASE_URL_TEST : process.env.DATABASE_URL;

const required = {
  [isTest ? 'DATABASE_URL_TEST' : 'DATABASE_URL']: databaseUrl,
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
};
const missing = Object.entries(required).filter(([, value]) => !value).map(([key]) => key);
if (missing.length > 0) {
  throw new Error(`Variabel lingkungan belum diisi: ${missing.join(', ')}`);
}

const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT) || 3000,
  databaseUrl,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 7,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  // CORS dengan credentials wajib menyebut origin satu per satu; '*' ditolak peramban
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};

export default config;
