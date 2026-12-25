import { Op, UniqueConstraintError } from 'sequelize';
import { sequelize, ShiftSession, WorkOrder, Defect, DefectLog } from '../models/index.js';
import * as userRepo from '../repositories/user.repository.js';
import * as workOrderService from './workOrder.service.js';
import { openFirstLog, closeSessionLogs, sessionTotals, reportContext, wibDate } from './machineState.js';
import * as oeeService from './oee.service.js';
import { publishState as publishAndonState, publishHourly } from './andon.service.js';
import { WO_STATUS_LABELS } from '../constants.js';
import { AppError, parsePagination, parseWith } from '../utils/helpers.js';
import logger from '../logger.js';
import * as oeeRepo from '../repositories/oee.repository.js';
import { startSessionSchema, defectReportSchema, forceFinishSchema } from '../validators/index.js';

// Sesi shift: start shift → Shoot dan perubahan keadaan → finish shift.
//   start/finish dan input NG lewat REST (jarang, butuh jawaban lengkap)
//   Shoot dan event `state` lewat Socket.IO /production
//     (src/realtime/production.js → src/services/handlers/*.handler.js)
//
// Operator hanya boleh menjalankan mesin yang dipegangnya (user_machines).
// Sesi mesin lain dijawab 404, sama seperti work order.

export { CLOCK_SKEW_MS } from './machineState.js';

/**
 * Bentuk sesi untuk FE. `ng` dan `totals` (detik STOP/BREAK/SETUP yang sudah
 * selesai) dipakai Playground untuk memulihkan panel ringkasan setelah muat ulang.
 */
async function present(session, { transaction } = {}) {
  const { id, workOrderId, machineId, operatorId, startedAt, finishedAt, state, stateSince, output } = session;
  const workOrder = await workOrderService.reload(workOrderId, { transaction });
  const { ng, totals } = await sessionTotals(id, { transaction });
  return { id, workOrderId, machineId, operatorId, startedAt, finishedAt, state, stateSince, output, ng, totals, workOrder };
}

/** Sesi yang boleh disentuh pengguna ini; 404 bila tidak ada atau mesin lain. */
async function findOwn(userId, id, { transaction, lock } = {}) {
  const machineIds = await userRepo.findMachineIds(userId, { transaction });
  const session = await ShiftSession.findOne({ where: { id, machineId: machineIds }, transaction, lock });
  if (!session) throw new AppError(404, 'NOT_FOUND', 'Sesi shift tidak ditemukan');
  return session;
}

const sessionClosed = () => new AppError(409, 'SESSION_CLOSED', 'Sesi shift sudah diakhiri');

async function machineBusy(machineId, transaction) {
  const open = await ShiftSession.findOne({ where: { machineId, finishedAt: null }, attributes: ['id'], transaction });
  return new AppError(409, 'MACHINE_BUSY', 'Mesin masih punya sesi shift yang belum diakhiri',
    open ? { shiftSessionId: open.id } : null);
}

/** Layar Andon diberi tahu setelah COMMIT; keadaan penuh berikutnya memuat WO/sesi baru. */
const publishState = (session) => publishAndonState({
  machineId: session.machineId, state: session.state, since: session.stateSince,
});

export async function start(actor, body) {
  const { workOrderId } = parseWith(startSessionSchema, body);

  try {
    const started = await sequelize.transaction(async (transaction) => {
      const machineIds = await userRepo.findMachineIds(actor.sub, { transaction });
      const workOrder = await WorkOrder.findOne({
        where: { id: workOrderId, machineId: machineIds }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!workOrder) throw new AppError(404, 'NOT_FOUND', 'Work order tidak ditemukan');
      if (workOrder.status !== 'APPROVED') {
        throw new AppError(409, 'INVALID_TRANSITION',
          `Work order berstatus ${WO_STATUS_LABELS[workOrder.status]} tidak bisa dimulai; hanya work order Disetujui`,
          { status: workOrder.status, action: 'start' });
      }
      const open = await ShiftSession.findOne({ where: { machineId: workOrder.machineId, finishedAt: null }, transaction });
      if (open) throw await machineBusy(workOrder.machineId, transaction);

      const now = new Date();
      const session = await ShiftSession.create({
        workOrderId,
        machineId: workOrder.machineId,
        operatorId: actor.sub,
        startedAt: now,
        state: 'RUNNING', // keadaan awal setelah start shift: Shoot langsung bisa dikirim
        stateSince: now,
        // Konteks laporan P10: tanggal produksi = tanggal mulai dalam WIB (sama dengan oee_shift)
        productionDate: wibDate(now),
        shiftId: workOrder.shiftId,
        itemId: workOrder.itemId,
      }, { transaction });
      await openFirstLog(session, { transaction });

      await workOrder.update({ status: 'IN_PROGRESS' }, { transaction });
      await workOrderService.recordHistory(workOrder, { action: 'START', fromStatus: 'APPROVED', userId: actor.sub }, { transaction });
      return present(session, { transaction });
    });
    publishState(started);
    return started;
  } catch (err) {
    // Dua start shift bersamaan di mesin yang sama: indeks unik sesi terbuka
    // per mesin menolak yang kedua
    if (err instanceof UniqueConstraintError) {
      const workOrder = await WorkOrder.findByPk(workOrderId, { attributes: ['machineId'] });
      throw await machineBusy(workOrder?.machineId);
    }
    throw err;
  }
}

/** Tutup sesi pada waktu `at`, kunci KPI, selesaikan WO. Baris sesi sudah dikunci pemanggil. */
async function close(session, { at, actor, action, reason = null }, transaction) {
  // Keadaan dan jeda yang masih berjalan (misalnya finish saat Break) ditutup di sini
  await session.update({ finishedAt: at, state: 'IDLE', stateSince: at }, { transaction });
  await closeSessionLogs(session.id, at, { transaction });
  // KPI final dikunci di transaksi yang sama (P9): oee_hourly terakhir,
  // oee_shift dengan locked_at, oee_daily tanggal produksi itu
  await oeeService.lockShift(session, { transaction });

  const workOrder = await WorkOrder.findByPk(session.workOrderId, { transaction, lock: transaction.LOCK.UPDATE });
  if (workOrder.status === 'IN_PROGRESS') {
    await workOrder.update({ status: 'FINISHED' }, { transaction });
    await workOrderService.recordHistory(workOrder, { action, fromStatus: 'IN_PROGRESS', reason, userId: actor.sub }, { transaction });
  }
  return present(session, { transaction });
}

/** Kejadian terakhir sesi (Shoot, perpindahan keadaan, NG), batas paling awal waktu selesai. */
async function lastEventAt(session, transaction) {
  const lastNg = await DefectLog.max('occurredAt', { where: { shiftSessionId: session.id }, transaction });
  return new Date(Math.max(...[session.startedAt, session.stateSince, session.lastCycleAt, lastNg].map((at) => (at ? new Date(at).getTime() : 0))));
}

/**
 * Akhiri paksa (P12) oleh Supervisor: shift yang lupa di-finish menahan mesin
 * (MACHINE_BUSY) dan terus menambah waktu berhenti. Berbeda dari membatalkan
 * WO, hasil produksinya tetap sah: WO menjadi Selesai dan KPI dikunci.
 * `finishedAt` boleh mundur sampai kejadian terakhir, agar jam kosong setelah
 * operator pulang tidak ikut dihitung.
 */
export async function forceFinish(actor, id, body) {
  const { reason, finishedAt } = parseWith(forceFinishSchema, body);
  if (!reason) throw new AppError(400, 'REASON_REQUIRED', 'Alasan wajib diisi');

  const finished = await sequelize.transaction(async (transaction) => {
    const session = await ShiftSession.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session) throw new AppError(404, 'NOT_FOUND', 'Sesi shift tidak ditemukan');
    if (session.finishedAt) throw sessionClosed();

    const now = new Date();
    const at = finishedAt ? new Date(finishedAt) : now;
    const earliest = await lastEventAt(session, transaction);
    if (at > now || at < earliest) {
      throw new AppError(422, 'INVALID_TIME', 'Waktu selesai harus di antara kejadian terakhir di mesin dan sekarang',
        { earliest: earliest.toISOString(), latest: now.toISOString() });
    }
    // Cron sudah menulis baris jam setelah waktu selesai yang dimundurkan
    await oeeRepo.deleteHourlyFrom(session.id, at, { transaction });
    return close(session, { at, actor, action: 'FORCE_FINISH', reason }, transaction);
  });
  logger.warn({ event: 'shift:force-finish', shiftSessionId: finished.id, machineId: finished.machineId, userId: actor.sub, reason }, 'shift diakhiri paksa');
  publishState(finished);
  return finished;
}

export async function finish(actor, id) {
  const finished = await sequelize.transaction(async (transaction) => {
    const session = await findOwn(actor.sub, id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.finishedAt) throw sessionClosed();
    return close(session, { at: new Date(), actor, action: 'FINISH' }, transaction);
  });
  logger.info({ event: 'shift:finish', shiftSessionId: finished.id, machineId: finished.machineId, output: finished.output }, 'shift selesai, KPI dikunci');
  publishState(finished);
  return finished;
}

export async function getById(actor, id) {
  return present(await findOwn(actor.sub, id));
}

/**
 * Sesi di mesin pengguna, terbaru dulu.
 *   ?open=true   belum diakhiri (memulihkan Playground, P7)
 *   ?open=false  sudah diakhiri
 *   ?mine=true   hanya yang dimulai pengguna ini (riwayat di halaman Operator, P12)
 */
export async function list(actor, query = {}) {
  const pagination = parsePagination(query);
  const where = { machineId: await userRepo.findMachineIds(actor.sub) };
  if (query.open === 'true') where.finishedAt = null;
  if (query.open === 'false') where.finishedAt = { [Op.ne]: null };
  if (query.mine === 'true') where.operatorId = actor.sub;

  const { rows, count } = await ShiftSession.findAndCountAll({
    where, order: [['startedAt', 'DESC']], limit: pagination.limit, offset: pagination.offset,
  });
  return {
    rows: await Promise.all(rows.map((row) => present(row))),
    meta: { page: pagination.page, limit: pagination.limit, total: count },
  };
}

/**
 * Input NG (P7): POST /shift-sessions/:id/defects { defectId, qty, note? }.
 * Lewat REST, bukan antrean, karena aturan "NG tidak melebihi actual" harus
 * bisa ditolak seketika di depan operator. Baris sesi dikunci, sehingga dua
 * laporan NG bersamaan tidak sama-sama lolos pemeriksaan.
 */
export async function reportDefect(actor, id, body) {
  const { defectId, qty, note } = parseWith(defectReportSchema, body);

  let machineId;
  const reported = await sequelize.transaction(async (transaction) => {
    const session = await findOwn(actor.sub, id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.finishedAt) throw sessionClosed();
    machineId = session.machineId;

    const defect = await Defect.findOne({ where: { id: defectId, isActive: true }, attributes: ['id', 'code', 'name'], transaction });
    if (!defect) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Jenis defect tidak ditemukan atau nonaktif',
        [{ path: ['defectId'], message: 'Jenis defect tidak ditemukan atau nonaktif' }]);
    }

    const actual = session.output;
    const ng = (await DefectLog.sum('qty', { where: { shiftSessionId: session.id }, transaction })) || 0;
    if (ng + qty > actual) {
      const maxQty = Math.max(0, actual - ng);
      throw new AppError(422, 'NG_EXCEEDS_ACTUAL',
        `NG melebihi actual. NG maksimal ${maxQty} pcs (actual ${actual}, NG tercatat ${ng})`, { actual, ng, maxQty });
    }

    const row = await DefectLog.create({
      ...reportContext(session),
      shiftSessionId: session.id, defectId, qty, note, reportedBy: actor.sub, occurredAt: new Date(),
    }, { transaction });
    return {
      id: row.id, shiftSessionId: row.shiftSessionId, defectId, qty, note, occurredAt: row.occurredAt, createdAt: row.createdAt,
      ngTotal: ng + qty, defect: defect.get({ plain: true }),
    };
  });
  // NG mengubah kolom NG dan Quality di tabel per jam Andon: kirim seketika,
  // tanpa menunggu cron
  publishHourly(machineId);
  return reported;
}

// ---------------------------------------------------------------------------
// Dipakai Socket.IO /production
// ---------------------------------------------------------------------------

/**
 * Sesi untuk event socket: ada, milik mesin pengguna, dan belum ditutup.
 * Sesi yang sudah ditutup tidak dapat dibuka kembali (aturan 2.10).
 */
export async function assertOpen(machineIds, shiftSessionId) {
  const session = await ShiftSession.findOne({ where: { id: shiftSessionId, machineId: machineIds } });
  if (!session) throw new AppError(404, 'NOT_FOUND', 'Sesi shift tidak ditemukan');
  if (session.finishedAt) throw sessionClosed();
  return session;
}

/** join: keadaan terkini untuk layar Playground (juga setelah muat ulang). */
export async function joinInfo(session) {
  const { ng, totals } = await sessionTotals(session.id);
  return { output: session.output, ng, state: session.state, since: session.stateSince, totals };
}
