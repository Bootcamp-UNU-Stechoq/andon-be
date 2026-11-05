import { describe, it, expect, vi, afterEach } from 'vitest';

// Bawaan COOKIE_SECURE: Secure di produksi bila variabelnya lupa diisi.
const original = { ...process.env };

async function loadConfig(vars) {
  vi.resetModules();
  // DOTENV_CONFIG_PATH ke berkas yang tidak ada: .env di laptop tidak ikut terbaca
  Object.assign(process.env, {
    DOTENV_CONFIG_PATH: '/tidak-ada/.env', DATABASE_URL: 'postgres://x', JWT_ACCESS_SECRET: 'x',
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
