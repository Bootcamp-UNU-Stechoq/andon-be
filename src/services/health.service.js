import { sequelize } from '../models/index.js';
import config from '../config/env.js';
import * as hub from '../realtime/hub.js';

// Kesehatan layanan (P11).
//   /health  apakah proses hidup?           selalu 200 bila proses berjalan
//   /ready   apakah ketergantungan siap?    basis data + cron OEE terakhir; 503 bila ada yang gagal
//
// Cron memanggil markAggregation() setiap putaran selesai. Bila putaran
// terakhir lebih tua dari dua kali jadwal (10 menit), agregasi dianggap
// berhenti: /ready melaporkan `stale`. Instance dengan OEE_CRON=off memang
// tidak menjalankan cron, jadi dilaporkan `off` dan tidak dianggap gagal.

export const STALE_AFTER_MS = 10 * 60 * 1000;
const DB_TIMEOUT_MS = 3000;

let lastAggregationAt = null;

export function markAggregation(at = new Date()) {
  lastAggregationAt = at;
}

/** Hanya untuk tes: kembalikan ke keadaan baru menyala. */
export function resetAggregation() {
  lastAggregationAt = null;
}

async function checkDatabase() {
  let timer;
  try {
    await Promise.race([
      sequelize.query('SELECT 1'),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), DB_TIMEOUT_MS); }),
    ]);
    return 'ok';
  } catch {
    return 'fail';
  } finally {
    clearTimeout(timer);
  }
}

function checkAggregation(now) {
  if (!config.oeeCron) return 'off';
  return lastAggregationAt && now - lastAggregationAt < STALE_AFTER_MS ? 'ok' : 'stale';
}

/**
 * { healthy, body }. Jumlah Playground tersambung hanya informasi, bukan
 * syarat sehat: pabrik yang sedang tidak produksi tetap sehat.
 */
export async function readiness({ now = Date.now() } = {}) {
  const checks = { database: await checkDatabase(), aggregation: checkAggregation(now) };
  const healthy = checks.database === 'ok' && checks.aggregation !== 'stale';
  return {
    healthy,
    body: {
      status: healthy ? 'ok' : 'degraded',
      checks,
      lastAggregationAt: lastAggregationAt?.toISOString() ?? null,
      playgrounds: await hub.playgroundCount(),
    },
  };
}
