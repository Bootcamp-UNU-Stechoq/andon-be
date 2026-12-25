import { sequelize, IngestError, MachineConnection } from '../models/index.js';
import logger from '../logger.js';

// Status koneksi Playground per mesin (P7). Durasi terputus TIDAK masuk
// downtime_logs: terputus adalah masalah koneksi tablet, bukan mesin berhenti.
// Di P9 status ini dipakai sebagai penanda data tidak mutakhir di Andon.

export async function markConnected(machineId) {
  await sequelize.query(`
    INSERT INTO machine_connections (machine_id, is_connected, last_seen_at)
    VALUES (:machineId, TRUE, now())
    ON CONFLICT (machine_id) DO UPDATE SET is_connected = TRUE, last_seen_at = now()
  `, { replacements: { machineId } });
}

export async function markDisconnected(machineId) {
  await sequelize.query(
    'UPDATE machine_connections SET is_connected = FALSE, last_seen_at = now() WHERE machine_id = :machineId',
    { replacements: { machineId } },
  );
}

/**
 * Saat server menyala belum ada socket yang tersambung. Baris yang masih TRUE
 * adalah sisa proses sebelumnya (mati mendadak, atau basis data tertutup lebih
 * dulu); Playground yang masih hidup menandainya lagi lewat `join`.
 * `last_seen_at` tidak diubah: itulah terakhir kali mesin benar-benar terlihat.
 */
export async function resetAll() {
  await sequelize.query('UPDATE machine_connections SET is_connected = FALSE WHERE is_connected');
}

export async function isConnected(machineId) {
  const row = await MachineConnection.findByPk(machineId, { attributes: ['isConnected'] });
  return row?.isConnected ?? false;
}

/**
 * Event yang ditolak dicatat apa adanya agar QA bisa menelusurinya. Gagal
 * mencatat tidak boleh menggagalkan ack ke Playground.
 */
export async function logIngestError(event, payload, err, userId) {
  try {
    const stored = payload === undefined ? null : (typeof payload === 'object' ? payload : { value: payload });
    await IngestError.create({ event, payload: stored, code: err.code, message: err.message, userId });
  } catch (logErr) {
    logger.error({ err: logErr, event, code: err.code }, 'gagal mencatat ingest_errors');
  }
}
