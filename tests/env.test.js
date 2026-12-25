import { describe, it, expect, vi, afterEach } from 'vitest';

// Bawaan COOKIE_SECURE: Secure di produksi bila variabelnya lupa diisi.
const original = { ...process.env };

async function loadConfig(vars) {
  vi.resetModules();
  // DOTENV_CONFIG_PATH ke berkas yang tidak ada: .env di laptop tidak ikut terbaca
  Object.assign(process.env, {
    DOTENV_CONFIG_PATH: '/tidak-ada/.env',
    DATABASE_URL: 'postgres://x',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    CORS_ORIGIN: 'https://andon.contoh.id',
  });
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return (await import('../src/config/env.js')).default;
}

afterEach(() => {
  process.env = { ...original };
  vi.resetModules();
});

describe('cookieSecure', () => {
  it('produksi tanpa COOKIE_SECURE: Secure', async () => {
    expect((await loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: undefined })).cookieSecure).toBe(true);
  });

  it('development tanpa COOKIE_SECURE: tidak Secure (http://localhost)', async () => {
    expect((await loadConfig({ NODE_ENV: 'development', COOKIE_SECURE: undefined })).cookieSecure).toBe(false);
  });

  it('COOKIE_SECURE menimpa bawaan', async () => {
    expect((await loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'false' })).cookieSecure).toBe(false);
    expect((await loadConfig({ NODE_ENV: 'development', COOKIE_SECURE: 'true' })).cookieSecure).toBe(true);
  });
});

// P11: konfigurasi gagal cepat di produksi
describe('produksi gagal cepat', () => {
  it('JWT_ACCESS_SECRET kurang dari 32 karakter ditolak di produksi, tidak di development', async () => {
    await expect(loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'pendek' })).rejects.toThrow(/minimal 32 karakter/);
    expect((await loadConfig({ NODE_ENV: 'development', JWT_ACCESS_SECRET: 'pendek' })).jwtAccessSecret).toBe('pendek');
  });

  it('CORS_ORIGIN wajib di produksi', async () => {
    await expect(loadConfig({ NODE_ENV: 'production', CORS_ORIGIN: undefined })).rejects.toThrow(/CORS_ORIGIN/);
    expect((await loadConfig({ NODE_ENV: 'development', CORS_ORIGIN: undefined })).corsOrigins).toEqual(['http://localhost:5173']);
  });

  it('LOG_LEVEL bawaan info; tes diam', async () => {
    expect((await loadConfig({ NODE_ENV: 'production', LOG_LEVEL: undefined })).logLevel).toBe('info');
    expect((await loadConfig({ NODE_ENV: 'development', LOG_LEVEL: 'debug' })).logLevel).toBe('debug');
    expect((await loadConfig({ NODE_ENV: 'test', LOG_LEVEL: undefined, DATABASE_URL_TEST: 'postgres://t' })).logLevel).toBe('silent');
  });
});

// P12: bawaan aman di produksi, longgar di laptop
describe('bawaan P12', () => {
  const clean = { TRUST_PROXY: undefined, DB_SSL_VERIFY: undefined, API_DOCS: undefined };

  it('produksi: satu proxy, sertifikat basis data diperiksa, Swagger mati', async () => {
    const config = await loadConfig({ NODE_ENV: 'production', ...clean });
    expect(config).toMatchObject({ trustProxy: 1, dbSslVerify: true, apiDocs: false });
  });

  it('laptop: tanpa proxy, Swagger menyala; variabel menimpa bawaan', async () => {
    expect(await loadConfig({ NODE_ENV: 'development', ...clean })).toMatchObject({ trustProxy: 0, apiDocs: true });
    expect(await loadConfig({ NODE_ENV: 'production', TRUST_PROXY: '2', DB_SSL_VERIFY: 'off', API_DOCS: 'on' }))
      .toMatchObject({ trustProxy: 2, dbSslVerify: false, apiDocs: true });
  });
});
