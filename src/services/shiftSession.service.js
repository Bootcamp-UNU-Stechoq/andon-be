import { UniqueConstraintError } from 'sequelize';
import { sequelize, ShiftSession, WorkOrder, ProductionCycle } from '../models/index.js';
import * as userRepo from '../repositories/user.repository.js';
import * as workOrderService from './workOrder.service.js';
import { WO_STATUS_LABELS } from '../constants.js';
import { AppError, parsePagination, parseWith } from '../utils/helpers.js';
import { startSessionSchema } from '../validators/index.js';

// Sesi shift (P6): start shift → Shoot berulang → finish shift.
//   start/finish lewat REST (jarang, butuh jawaban lengkap)
//   Shoot lewat Socket.IO /production (sering), diproses recordShoot di bawah
//
// Operator hanya boleh menjalankan mesin yang dipegangnya (user_machines).
// Sesi mesin lain dijawab 404, sama seperti work order.

// Toleransi selisih jam tablet dan server untuk occurredAt
export const CLOCK_SKEW_MS = 60_000;

const STATE_LABELS = { IDLE: 'Idle', RUNNING: 'Produksi', STOP: 'Abnormality', BREAK: 'Break', SETUP: 'Dandori' };

async function present(session, { transaction } = {}) {
  const { id, workOrderId, machineId, operatorId, startedAt, finishedAt, state, stateSince, output } = session;
  return {
    id, workOrderId, machineId, operatorId, startedAt, finishedAt, state, stateSince, output,
    workOrder: await workOrderService.reload(workOrderId, { transaction }),
  };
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

export async function start(actor, body) {
  const { workOrderId } = parseWith(startSessionSchema, body);

  try {
    return await sequelize.transaction(async (transaction) => {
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
      }, { transaction });

      await workOrder.update({ status: 'IN_PROGRESS' }, { transaction });
      await workOrderService.recordHistory(workOrder, { action: 'START', fromStatus: 'APPROVED', userId: actor.sub }, { transaction });
      return present(session, { transaction });
    });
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

export async function finish(actor, id) {
  return sequelize.transaction(async (transaction) => {
    const session = await findOwn(actor.sub, id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.finishedAt) throw sessionClosed();

    const now = new Date();
    await session.update({ finishedAt: now, state: 'IDLE', stateSince: now }, { transaction });

    const workOrder = await WorkOrder.findByPk(session.workOrderId, { transaction, lock: transaction.LOCK.UPDATE });
    if (workOrder.status === 'IN_PROGRESS') {
      await workOrder.update({ status: 'FINISHED' }, { transaction });
      await workOrderService.recordHistory(workOrder, { action: 'FINISH', fromStatus: 'IN_PROGRESS', userId: actor.sub }, { transaction });
    }
    return present(session, { transaction });
  });
}

export async function getById(actor, id) {
  return present(await findOwn(actor.sub, id));
}

/** ?open=true: sesi yang belum diakhiri di mesin pengguna (memulihkan Playground, P7). */
export async function list(actor, query = {}) {
  const pagination = parsePagination(query);
  const where = { machineId: await userRepo.findMachineIds(actor.sub) };
  if (query.open === 'true') where.finishedAt = null;

  const { rows, count } = await ShiftSession.findAndCountAll({
    where, order: [['startedAt', 'DESC']], limit: pagination.limit, offset: pagination.offset,
  });
  return {
    rows: await Promise.all(rows.map((row) => present(row))),
    meta: { page: pagination.page, limit: pagination.limit, total: count },
  };
}

// ---------------------------------------------------------------------------
// Dipakai Socket.IO /production
// ---------------------------------------------------------------------------

/** Error yang dijawab lewat ack { ok: false, error: { code, message } }. */
export class AckError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function loadForEvent(machineIds, shiftSessionId, { transaction, lock } = {}) {
  const session = await ShiftSession.findOne({ where: { id: shiftSessionId, machineId: machineIds }, transaction, lock });
  if (!session) throw new AckError('NOT_FOUND', 'Sesi shift tidak ditemukan');
  if (session.finishedAt) throw new AckError('SESSION_CLOSED', 'Sesi shift sudah diakhiri');
  return session;
}

/** join: sesi masih terbuka dan milik mesin pengguna → keadaan terkini untuk layar. */
export async function joinInfo(machineIds, shiftSessionId) {
  const session = await loadForEvent(machineIds, shiftSessionId);
  return { session, output: session.output, state: session.state, since: session.stateSince };
}

/**
 * Simpan satu Shoot. Mengembalikan { output, duplicate? }.
 *
 *   - Idempoten terhadap messageId: kiriman ulang dijawab dengan output
 *     setelah kiriman pertama, tanpa menyimpan lagi (juga bila sesi sudah
 *     ditutup, agar antrean P7 bisa dikosongkan).
 *   - SELECT ... FOR UPDATE pada baris sesi membuat Shoot satu mesin diproses
 *     bergiliran, walau datang bersamaan dari beberapa koneksi.
 *   - output disimpan di shift_sessions dan selalu sama dengan jumlah baris
 *     production_cycles sesi itu.
 */
export async function recordShoot(machineIds, { messageId, shiftSessionId, occurredAt }) {
  const duplicateOf = async (transaction) => {
    const existing = await ProductionCycle.findOne({ where: { messageId }, attributes: ['outputAfter'], transaction });
    return existing && { output: existing.outputAfter, duplicate: true };
  };

  const earlier = await duplicateOf();
  if (earlier) return earlier;

  try {
    return await sequelize.transaction(async (transaction) => {
      const session = await loadForEvent(machineIds, shiftSessionId, { transaction, lock: transaction.LOCK.UPDATE });
      // Kiriman ganda yang datang bersamaan: yang kedua menunggu kunci di atas
      const raced = await duplicateOf(transaction);
      if (raced) return raced;

      if (session.state !== 'RUNNING') {
        throw new AckError('MACHINE_NOT_RUNNING', `Shoot tidak bisa dicatat saat mesin ${STATE_LABELS[session.state]}`);
      }
      const time = new Date(occurredAt);
      if (time.getTime() > Date.now() + CLOCK_SKEW_MS) throw new AckError('INVALID_TIME', 'Waktu kejadian berada di masa depan');
      // startedAt memakai jam server, occurredAt jam tablet: beri toleransi
      if (time.getTime() < session.startedAt.getTime() - CLOCK_SKEW_MS) {
        throw new AckError('INVALID_TIME', 'Waktu kejadian sebelum shift dimulai');
      }
      // Keadaan yang diubah event Playground (P7) memakai jam tablet juga,
      // jadi dibandingkan langsung
      if (session.stateSince > session.startedAt && time < session.stateSince) {
        throw new AckError('LATE_EVENT', `Kejadian terjadi sebelum mesin ${STATE_LABELS[session.state]} sejak ${session.stateSince.toISOString()}`);
      }

      const last = session.lastCycleAt;
      const ctSec = last && time > last ? Math.round((time - last) / 10) / 100 : null;
      const output = session.output + 1;
      await ProductionCycle.create({ shiftSessionId, messageId, occurredAt: time, outputAfter: output, ctSec }, { transaction });
      await session.update({ output, lastCycleAt: last && last > time ? last : time }, { transaction });
      return { output };
    });
  } catch (err) {
    // messageId sama dipakai untuk sesi lain (atau balapan yang lolos): tetap
    // jawab sebagai kiriman ganda, bukan error server
    if (err instanceof UniqueConstraintError) {
      const existing = await duplicateOf();
      if (existing) return existing;
    }
    throw err;
  }
}
