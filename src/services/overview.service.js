import * as overviewRepo from '../repositories/overview.repository.js';
import * as oeeService from './oee.service.js';
import * as hub from '../realtime/hub.js';
import logger from '../logger.js';

// Papan seluruh mesin (P12): satu baris ringkas per mesin untuk halaman Andon,
// beranda, dan TV lini. Layar per mesin tetap memakai keadaan penuh P9
// (andon.service.js). Angka OEE memakai rumus yang sama (oee.calc.js).

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const WIB_MS = 7 * HOUR_MS;

/** Shift dianggap lupa ditutup 2 jam setelah jam selesainya, atau 12 jam setelah mulai. */
const GRACE_MS = 2 * HOUR_MS;
const MAX_SESSION_MS = 12 * HOUR_MS;

/** Jam selesai shift (HH:mm WIB) pertama setelah `startedAt`, dalam ms. Fungsi murni. */
export function shiftEndAfter(startedAt, endTime) {
  const [hours, minutes] = endTime.split(':').map(Number);
  const midnightWib = Math.floor((startedAt + WIB_MS) / DAY_MS) * DAY_MS - WIB_MS;
  const end = midnightWib + hours * HOUR_MS + minutes * 60_000;
  return end > startedAt ? end : end + DAY_MS;
}

/**
 * Sesi yang mungkin lupa di-finish. `suggestedFinishAt` = jam selesai shift,
 * tetapi tidak lebih awal dari kejadian terakhir dan tidak di masa depan.
 */
export function overdueInfo({ startedAt, lastEventAt, shiftEndTime, now }) {
  const shiftEnd = shiftEndTime ? shiftEndAfter(startedAt, shiftEndTime) : null;
  const limit = Math.min(shiftEnd === null ? Infinity : shiftEnd + GRACE_MS, startedAt + MAX_SESSION_MS);
  return {
    overdue: now > limit,
    suggestedFinishAt: new Date(Math.min(now, Math.max(lastEventAt, shiftEnd ?? 0))).toISOString(),
  };
}

const time = (value) => (value ? new Date(value).getTime() : 0);

async function present(row, now) {
  const base = {
    machine: { id: row.machine_id, code: row.code, name: row.name, line: row.line },
    isConnected: row.is_connected,
    lastSeenAt: row.last_seen_at,
  };
  if (!row.session_id) {
    return {
      ...base, state: 'IDLE', since: row.last_finished_at, abnormality: null, session: null, workOrder: null,
      lastCtSec: null, kpi: null,
    };
  }
  const kpi = await oeeService.liveKpi({ id: row.session_id, workOrderId: row.work_order_id }, { now: new Date(now) });
  return {
    ...base,
    state: row.state,
    since: row.state_since,
    abnormality: row.abnormality_code ? { code: row.abnormality_code, name: row.abnormality_name } : null,
    session: {
      id: row.session_id,
      startedAt: row.started_at,
      operatorName: row.operator_name,
      shiftName: row.shift_name,
      output: row.output,
      ng: Number(row.ng),
      ...overdueInfo({
        startedAt: time(row.started_at),
        lastEventAt: Math.max(time(row.started_at), time(row.last_cycle_at), time(row.state_since), time(row.last_ng_at)),
        shiftEndTime: row.shift_end_time,
        now,
      }),
    },
    workOrder: {
      id: row.work_order_id,
      number: row.wo_number,
      partNumber: row.part_number,
      partName: row.part_name,
      plannedQty: row.plan_qty,
      plannedCtSec: Number(row.planned_ct_sec),
    },
    lastCtSec: row.ct_actual_sec === null ? null : Math.round(Number(row.ct_actual_sec) * 100) / 100,
    kpi: {
      oee: kpi.oee,
      availability: kpi.availability,
      performance: kpi.performance,
      quality: kpi.quality,
      downtimeSec: Math.round(kpi.downtimeSec),
      insufficientData: kpi.insufficientData,
    },
  };
}

/** Semua mesin aktif, urut lini lalu kode. */
export async function list({ now = Date.now() } = {}) {
  const rows = await overviewRepo.machines();
  return Promise.all(rows.map((row) => present(row, now)));
}

export async function one(machineId, { now = Date.now() } = {}) {
  const [row] = await overviewRepo.machines({ machineId });
  return row ? present(row, now) : null;
}

// Beberapa perubahan berdekatan di satu mesin (Shoot cepat, state + koneksi)
// digabung menjadi satu kiriman, sehingga query papan tidak ikut secepat Shoot
const COALESCE_MS = 300;
const pending = new Map(); // machineId → timer

/** Mesin ini berubah: kirim baris terbarunya ke papan yang sedang dibuka. */
export function touch(machineId) {
  if (!hub.overviewWatching() || pending.has(machineId)) return;
  const timer = setTimeout(async () => {
    pending.delete(machineId);
    try {
      const row = await one(machineId);
      if (row) hub.overview(row);
    } catch (err) {
      logger.error({ err, event: 'overview', machineId }, 'kiriman papan mesin gagal');
    }
  }, COALESCE_MS);
  timer.unref();
  pending.set(machineId, timer);
}
