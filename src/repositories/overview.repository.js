import { QueryTypes } from 'sequelize';
import { sequelize } from '../models/index.js';

/**
 * Satu baris per mesin aktif beserta sesi yang sedang berjalan (bila ada).
 * Satu query untuk semua mesin; `machineId` membatasi ke satu mesin.
 */
export function machines({ machineId = null } = {}) {
  return sequelize.query(`
    SELECT m.id AS machine_id, m.code, m.name, m.line,
           COALESCE(mc.is_connected, FALSE) AS is_connected, mc.last_seen_at,
           ss.id AS session_id, ss.work_order_id, ss.started_at, ss.state, ss.state_since, ss.output, ss.last_cycle_at,
           u.name AS operator_name, sh.name AS shift_name, sh.end_time AS shift_end_time,
           wo.number AS wo_number, wo.plan_qty, wo.planned_ct_sec, i.part_number, i.part_name,
           ng.qty AS ng, ng.last_at AS last_ng_at, ct.ct_actual_sec,
           ab.code AS abnormality_code, ab.name AS abnormality_name,
           last.finished_at AS last_finished_at
    FROM machines m
    LEFT JOIN machine_connections mc ON mc.machine_id = m.id
    LEFT JOIN shift_sessions ss ON ss.machine_id = m.id AND ss.finished_at IS NULL
    LEFT JOIN work_orders wo ON wo.id = ss.work_order_id
    LEFT JOIN items i ON i.id = wo.item_id
    LEFT JOIN shifts sh ON sh.id = wo.shift_id
    LEFT JOIN users u ON u.id = ss.operator_id
    LEFT JOIN downtime_logs d ON d.shift_session_id = ss.id AND d.ended_at IS NULL AND d.type = 'ABNORMALITY'
    LEFT JOIN abnormalities ab ON ab.id = d.abnormality_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(qty), 0) AS qty, MAX(occurred_at) AS last_at FROM defect_logs WHERE shift_session_id = ss.id
    ) ng ON TRUE
    LEFT JOIN LATERAL (
      SELECT ct_actual_sec FROM v_cycle_ct WHERE shift_session_id = ss.id ORDER BY occurred_at DESC, id DESC LIMIT 1
    ) ct ON TRUE
    LEFT JOIN LATERAL (
      SELECT finished_at FROM shift_sessions
      WHERE ss.id IS NULL AND machine_id = m.id ORDER BY finished_at DESC LIMIT 1
    ) last ON TRUE
    WHERE m.is_active AND (CAST(:machineId AS integer) IS NULL OR m.id = :machineId)
    ORDER BY m.line, m.code`, { replacements: { machineId }, type: QueryTypes.SELECT });
}
