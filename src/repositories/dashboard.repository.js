import { QueryTypes } from 'sequelize';
import { sequelize, WorkOrder } from '../models/index.js';
import { WO_STATUSES } from '../constants.js';

/**
 * Produksi satu tanggal, termasuk shift yang masih berjalan. Rencana = WO
 * bertanggal itu yang sudah disetujui (yang belum mulai ikut dihitung);
 * draft, ditolak, dan batal tidak. Jeda yang masih berjalan dihitung sampai `now`.
 */
export async function production(date, now) {
  const [row] = await sequelize.query(`
    SELECT
      (SELECT COALESCE(SUM(output), 0) FROM shift_sessions WHERE production_date = :date) AS actual,
      (SELECT COUNT(*) FROM shift_sessions WHERE production_date = :date) AS session_count,
      (SELECT COALESCE(SUM(qty), 0) FROM defect_logs WHERE production_date = :date) AS ng,
      (SELECT COALESCE(SUM(plan_qty), 0) FROM work_orders
        WHERE production_date = :date AND status IN ('APPROVED', 'IN_PROGRESS', 'FINISHED')) AS plan,
      d.abnormality_sec, d.setup_sec, d.break_sec
    FROM (
      SELECT COALESCE(SUM(sec) FILTER (WHERE type = 'ABNORMALITY'), 0) AS abnormality_sec,
             COALESCE(SUM(sec) FILTER (WHERE type = 'SETUP'), 0) AS setup_sec,
             COALESCE(SUM(sec) FILTER (WHERE type = 'BREAK'), 0) AS break_sec
      FROM (
        SELECT type, GREATEST(0, EXTRACT(EPOCH FROM COALESCE(ended_at, CAST(:now AS timestamptz)) - started_at)) AS sec
        FROM downtime_logs WHERE production_date = :date
      ) x
    ) d`, { replacements: { date, now }, type: QueryTypes.SELECT });
  return {
    actual: Number(row.actual),
    plan: Number(row.plan),
    ng: Number(row.ng),
    sessionCount: Number(row.session_count),
    abnormalitySec: Math.round(Number(row.abnormality_sec)),
    setupSec: Math.round(Number(row.setup_sec)),
    breakSec: Math.round(Number(row.break_sec)),
  };
}

/** { DRAFT: 0, WAITING_APPROVAL: 2, … } work order bertanggal produksi itu. */
export async function workOrderCounts(productionDate) {
  const rows = await WorkOrder.count({ where: { productionDate }, group: ['status'] });
  return {
    ...Object.fromEntries(WO_STATUSES.map((status) => [status, 0])),
    ...Object.fromEntries(rows.map((row) => [row.status, Number(row.count)])),
  };
}

/** Semua tanggal: rencana yang menunggu keputusan tidak boleh terlewat karena bertanggal besok. */
export const waitingApproval = () => WorkOrder.count({ where: { status: 'WAITING_APPROVAL' } });
