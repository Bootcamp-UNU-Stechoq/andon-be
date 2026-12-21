import cron from 'node-cron';
import { ShiftSession } from '../models/index.js';
import * as oeeService from '../services/oee.service.js';
import { publishHourly } from '../services/andon.service.js';
import { markAggregation } from '../services/health.service.js';
import logger from '../logger.js';

// Cron agregasi OEE (P9): setiap 5 menit, untuk setiap sesi shift yang masih
// berjalan, query per jam (repositories/sql/hourly.sql) dijalankan, hasilnya
// di-upsert ke oee_hourly, lalu dikirim ke layar Andon sebagai `hourly`.
//
// 5 menit dipilih agar baris jam berjalan di tabel KPI tidak tertinggal lama;
// output dan cycle time tetap didorong seketika oleh handler Shoot. Sesi yang
// sudah selesai dikunci di finish shift, jadi tidak disentuh lagi di sini.
//
// Cron hanya boleh berjalan di SATU instance; kalau tidak, hasilnya ditulis
// berulang. Set OEE_CRON=off di instance lain (atau saat menjalankan tes).

export const SCHEDULE = '*/5 * * * *';

/** Satu putaran agregasi; diekspor agar bisa dipanggil tes tanpa menunggu jadwal. */
export async function aggregateOnce() {
  const started = Date.now();
  const sessions = await ShiftSession.findAll({ where: { finishedAt: null } });
  let failed = 0;
  for (const session of sessions) {
    try {
      const rows = await oeeService.refreshHourly(session);
      await publishHourly(session.machineId, { rows });
    } catch (err) {
      // Satu sesi gagal tidak menghentikan sesi lain
      failed += 1;
      logger.error({ err, event: 'aggregation', shiftSessionId: session.id, machineId: session.machineId }, 'agregasi OEE sesi gagal');
    }
  }
  // Putaran selesai (walau ada sesi yang gagal, yang sudah dicatat di atas):
  // /ready memakai waktu ini untuk tahu cron masih hidup
  markAggregation();
  logger.info({ event: 'aggregation', sessions: sessions.length, failed, durationMs: Date.now() - started }, 'agregasi OEE selesai');
  return sessions.length;
}

/** Putaran yang gagal total (misalnya basis data putus) dicatat, tidak menjatuhkan proses. */
async function safeAggregate() {
  try {
    await aggregateOnce();
  } catch (err) {
    logger.error({ err, event: 'aggregation' }, 'putaran agregasi OEE gagal');
  }
}

/**
 * Jadwalkan cron, dan jalankan satu putaran segera: tanpa itu /ready
 * melaporkan stale sampai jadwal pertama (paling lama 5 menit setelah rilis).
 */
export function startAggregator() {
  const task = cron.schedule(SCHEDULE, safeAggregate, { name: 'oee-hourly', timezone: 'Asia/Jakarta', noOverlap: true });
  safeAggregate();
  return task;
}
