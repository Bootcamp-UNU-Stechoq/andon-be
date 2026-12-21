import { Writable } from 'node:stream';
import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { createLogger } from '../src/logger.js';
import * as healthService from '../src/services/health.service.js';
import { aggregateOnce } from '../src/workers/aggregator.js';

// Kasus uji P11 (modul "P11 · Pengerasan produksi"):
//   1. /health dan /ready (basis data, kesegaran cron)
//   2. redact log: token, cookie, dan kata sandi tidak tertulis
//   3. reqId per request

const api = request(app);

describe('/health dan /ready', () => {
  afterEach(() => healthService.resetAggregation());

  it('/health selalu 200 tanpa login', async () => {
    const res = await api.get('/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
  });

  it('/ready 503 degraded bila cron belum pernah selesai (baru menyala tanpa putaran pertama)', async () => {
    const res = await api.get('/ready');
    expect(res.status).toBe(503);
    expect(res.body.data).toMatchObject({ status: 'degraded', checks: { database: 'ok', aggregation: 'stale' }, lastAggregationAt: null });
  });

  it('/ready 200 setelah satu putaran agregasi', async () => {
    await aggregateOnce();
    const res = await api.get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.checks).toEqual({ database: 'ok', aggregation: 'ok' });
    expect(Date.parse(res.body.data.lastAggregationAt)).toBeGreaterThan(Date.now() - 60_000);
    // Socket.IO tidak dipasang di tes ini: jumlah Playground tidak diketahui
    expect(res.body.data.playgrounds).toBeNull();
  });

  it('putaran terakhir lebih dari 10 menit lalu → stale, 503', async () => {
    healthService.markAggregation(new Date(Date.now() - 11 * 60_000));
    const { healthy, body } = await healthService.readiness();
    expect(healthy).toBe(false);
    expect(body.checks.aggregation).toBe('stale');

    healthService.markAggregation(new Date(Date.now() - 9 * 60_000));
    expect((await healthService.readiness()).healthy).toBe(true);
  });
});

describe('log terstruktur', () => {
  function capture() {
    const lines = [];
    const stream = new Writable({
      write(chunk, encoding, done) {
        lines.push(JSON.parse(chunk.toString()));
        done();
      },
    });
    return { logger: createLogger({ level: 'info' }, stream), lines };
  }

  it('redact: Authorization, cookie, set-cookie, kata sandi tidak tertulis', () => {
    const { logger, lines } = capture();
    logger.info({
      req: { headers: { authorization: 'Bearer rahasia.jwt', cookie: 'refresh_token=abc' } },
      res: { headers: { 'set-cookie': 'refresh_token=xyz; HttpOnly' } },
      password: 'password123',
      body: { email: 'a@contoh.id', password: 'password123' },
      user: { passwordHash: '$2a$10$hash' },
    }, 'uji redact');
    const text = JSON.stringify(lines[0]);
    for (const secret of ['rahasia.jwt', 'refresh_token=abc', 'refresh_token=xyz', 'password123', '$2a$10$hash']) {
      expect(text).not.toContain(secret);
    }
    expect(lines[0].req.headers.authorization).toBe('[Redacted]');
    expect(lines[0].body.email).toBe('a@contoh.id');
  });

  it('err ikut tercatat dengan stack dan konteks', () => {
    const { logger, lines } = capture();
    logger.error({ err: new Error('basis data putus'), event: 'aggregation', machineId: 1 }, 'agregasi gagal');
    expect(lines[0]).toMatchObject({ level: 50, event: 'aggregation', machineId: 1, msg: 'agregasi gagal' });
    expect(lines[0].err.message).toBe('basis data putus');
    expect(lines[0].err.stack).toContain('Error');
  });

  it('setiap request mendapat reqId (header X-Request-Id)', async () => {
    const [a, b] = [await api.get('/health'), await api.get('/health')];
    expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });
});
