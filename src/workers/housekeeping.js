import cron from 'node-cron';
import { Op } from 'sequelize';
import { RefreshToken, IngestError } from '../models/index.js';
import config from '../config/env.js';
import logger from '../logger.js';

// Pembersihan harian (P12). Dua tabel ini tumbuh terus tanpa pernah dibaca lagi:
//   refresh_tokens  satu baris setiap 15 menit per pengguna yang aktif. Dihapus
//                   30 hari setelah kedaluwarsa; sebelum itu tetap disimpan
//                   agar pemakaian ulang token curian masih terdeteksi.
//   ingest_errors   event socket yang ditolak, INGEST_ERROR_RETENTION_DAYS (90 hari)
// Data produksi, KPI, riwayat WO, dan audit_logs tidak pernah dihapus.

const DAY_MS = 86_400_000;
const TOKEN_GRACE_DAYS = 30;

export const SCHEDULE = '30 2 * * *'; // 02.30 WIB

/** Satu putaran; diekspor agar bisa dipanggil tes. */
export async function cleanOnce(now = Date.now()) {
  const before = (days) => new Date(now - days * DAY_MS);
  const refreshTokens = await RefreshToken.destroy({ where: { expiresAt: { [Op.lt]: before(TOKEN_GRACE_DAYS) } } });
  const ingestErrors = await IngestError.destroy({ where: { createdAt: { [Op.lt]: before(config.ingestErrorRetentionDays) } } });
  logger.info({ event: 'housekeeping', refreshTokens, ingestErrors }, 'pembersihan harian selesai');
  return { refreshTokens, ingestErrors };
}

export function startHousekeeping() {
  return cron.schedule(SCHEDULE, () => cleanOnce().catch((err) => {
    logger.error({ err, event: 'housekeeping' }, 'pembersihan harian gagal');
  }), { name: 'housekeeping', timezone: 'Asia/Jakarta', noOverlap: true });
}
