import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import {
  sequelize, Machine, Item, Shift, User, Role, UserMachine, WorkOrder, ShiftSession, DefectLog, MonthlyPlan,
} from '../../src/models/index.js';
import * as shiftSessionService from '../../src/services/shiftSession.service.js';
import * as workOrderService from '../../src/services/workOrder.service.js';
import * as monthlyPlanService from '../../src/services/monthlyPlan.service.js';
import * as permissionRepo from '../../src/repositories/permission.repository.js';
import { overdueInfo } from '../../src/services/overview.service.js';
import { shiftWindow } from '../../src/services/planning.js';
import { shiftsOverlap } from '../../src/services/shiftTime.js';
import { buildTemplate } from '../../src/services/planWorkbook.js';
import { wibDate } from '../../src/services/machineState.js';
import { createWorkOrder, generateReportData, removeReportData, workOrderNumber } from './dataLaporan.js';

// Kondisi awal demo, sama setiap kali dijalankan:
//   - tidak ada shift yang lupa ditutup, tidak ada WO lampau yang menggantung
//   - riwayat 14 hari terkunci (Analitik, tren beranda), termasuk shift hari ini yang sudah selesai
//   - rencana bulanan terisi, WO besok menunggu persetujuan
//   - MC-01 dan MC-02 kosong dengan WO siap dimulai; MC-03 sedang berjalan
//
// Data tiruan ditandai nomor WO `DEMO-…` dan dibuat ulang setiap kali. Yang
// lain diubah lewat layanan yang sama dengan API, jadi riwayatnya tercatat.

export const PREFIX = 'DEMO';
const DAY_MS = 86_400_000;
// Dua kali 7 hari, agar Analitik punya periode sebelumnya sebagai pembanding
const HISTORY_DAYS = 14;
const RUNNING_MACHINE = 'MC-03';
export const SECOND_OPERATOR = { nik: '10005', name: 'Dewi Operator', email: 'operator2@contoh.id' };

// CT pendek agar auto-shoot terasa dan target tercapai dalam 10 menit
const READY = [
  { machine: 'MC-01', item: 'P-001', planQty: 200, plannedCtSec: 3 },
  { machine: 'MC-02', item: 'P-002', planQty: 120, plannedCtSec: 5 },
];
const TOMORROW = [
  { machine: 'MC-01', item: 'P-001', planQty: 800, status: 'WAITING_APPROVAL' },
  { machine: 'MC-02', item: 'P-002', planQty: 500, status: 'WAITING_APPROVAL' },
  { machine: 'MC-03', item: 'P-003', planQty: 6000, status: 'DRAFT' },
];
// Kolom: mesin, part, shift, rencana, CT, dandori (sama dengan docs/contoh)
const PLAN = [
  ['MC-01', 'P-001', 'Pagi', 800, 30, 15],
  ['MC-02', 'P-002', 'Pagi', 500, 45, 15],
  ['MC-03', 'P-003', 'Malam', 6000, 4, 10],
];

const byKey = (rows, key) => new Map(rows.map((row) => [row[key], row]));

/** Shift aktif yang sedang berjalan pada `now` (tanggal produksi hari ini atau kemarin), atau null. */
export function currentShift(shifts, now) {
  for (const productionDate of [wibDate(now), wibDate(now - DAY_MS)]) {
    for (const shift of shifts) {
      const { start, end } = shiftWindow(productionDate, shift);
      if (start <= now && now < end) return { shift, productionDate };
    }
  }
  return null;
}

/** Shift 14.00–22.00 mengisi celah seeder, agar demo sore punya shift yang berjalan. */
async function ensureAfternoonShift() {
  const values = { startTime: '14:00', endTime: '22:00' };
  const active = await Shift.findAll({ where: { isActive: true } });
  if (active.some((shift) => shiftsOverlap(shift, values))) return null;
  const [shift, created] = await Shift.findOrCreate({ where: { name: 'Siang' }, defaults: { ...values, breakMinutes: 60 } });
  return created ? shift : null;
}

/** Operator kedua untuk MC-03: tanpa ini tidak ada yang bisa menjalankan mesin itu. */
async function ensureSecondOperator() {
  const machine = await Machine.findOne({ where: { code: RUNNING_MACHINE } });
  const role = await Role.findOne({ where: { name: 'Operator' } });
  let user = await User.findOne({ where: { email: SECOND_OPERATOR.email } });
  const created = !user;
  if (created) {
    user = await User.create({ ...SECOND_OPERATOR, roleId: role.id, passwordHash: await bcrypt.hash('password123', 10) });
  }
  await UserMachine.findOrCreate({ where: { userId: user.id, machineId: machine.id } });
  return created;
}

/** Shift yang masih terbuka diakhiri pada kejadian terakhirnya (lupa ditutup: pada jam selesai shift). */
async function closeOpenSessions(actor, now) {
  const sessions = await ShiftSession.findAll({ where: { finishedAt: null } });
  for (const session of sessions) {
    const workOrder = await WorkOrder.findByPk(session.workOrderId, { include: [{ model: Shift, as: 'shift' }] });
    const lastNg = await DefectLog.max('occurredAt', { where: { shiftSessionId: session.id } });
    const lastEventAt = Math.max(...[session.startedAt, session.stateSince, session.lastCycleAt, lastNg].map((at) => (at ? +new Date(at) : 0)));
    const { overdue, suggestedFinishAt } = overdueInfo({
      startedAt: +session.startedAt, lastEventAt, shiftEndTime: workOrder.shift?.endTime, now,
    });
    const finishedAt = overdue ? suggestedFinishAt : new Date(lastEventAt).toISOString();
    await shiftSessionService.forceFinish(actor, session.id, { reason: 'Shift belum ditutup, dirapikan saat menyiapkan demo', finishedAt });
  }
  return sessions.length;
}

/** WO lebih lama dari kemarin yang tidak pernah dijalankan: dibatalkan, bukan dihapus. */
async function cancelStaleOrders(actor, now) {
  const permissions = await permissionRepo.findForUser(actor.sub);
  const rows = await WorkOrder.findAll({
    where: { productionDate: { [Op.lt]: wibDate(now - DAY_MS) }, status: ['DRAFT', 'WAITING_APPROVAL', 'APPROVED'] },
  });
  for (const row of rows) {
    await workOrderService.transition(actor, permissions, row.id, 'cancel', { reason: 'Tanggal produksi sudah lewat dan tidak dijalankan' });
  }
  return rows.length;
}

/** Rencana bulan ini (dan bulan depan bila sudah dekat) lewat alur unggah; bulan yang sudah berisi tidak ditimpa. */
async function fillMonthlyPlans(actor, now) {
  const filled = [];
  for (const month of new Set([wibDate(now).slice(0, 7), wibDate(now + 7 * DAY_MS).slice(0, 7)])) {
    if (await MonthlyPlan.count({ where: { month } })) continue;
    const [year, index] = month.split('-').map(Number);
    const rows = [];
    for (let day = 1; day <= new Date(Date.UTC(year, index, 0)).getUTCDate(); day += 1) {
      const date = new Date(Date.UTC(year, index - 1, day));
      if (date.getUTCDay() !== 0) rows.push(...PLAN.map((plan) => [date, ...plan]));
    }
    await monthlyPlanService.commit(actor, { originalname: `rencana-${month}.xlsx`, buffer: Buffer.from(await buildTemplate(rows)) }, { month });
    filled.push(month);
  }
  return filled;
}

async function createOrders(rows, { productionDate, shift, status, at, userId, suffix = '' }) {
  const machines = byKey(await Machine.findAll(), 'code');
  const items = byKey(await Item.findAll(), 'partNumber');
  await sequelize.transaction(async (transaction) => {
    for (const row of rows) {
      const machine = machines.get(row.machine);
      const item = items.get(row.item);
      await createWorkOrder({
        number: workOrderNumber(PREFIX, productionDate, machine, shift) + suffix,
        productionDate,
        shiftId: shift.id,
        machineId: machine.id,
        itemId: item.id,
        planQty: row.planQty,
        plannedCtSec: row.plannedCtSec ?? item.plannedCtSec,
        status: row.status ?? status,
      }, { at, userId, transaction });
    }
  });
}

export async function prepareDemo({ now = Date.now(), historyDays = HISTORY_DAYS } = {}) {
  const supervisor = await User.findOne({ where: { email: 'supervisor@contoh.id' } });
  if (!supervisor) throw new Error('Akun demo belum ada. Jalankan npm run db:migrate lalu npm run db:seed lebih dulu');
  const actor = { sub: supervisor.id };
  const lines = [];

  // Data tiruan lama dihapus lebih dulu, sehingga yang ditutup dan dibatalkan
  // di bawah hanya data yang bukan buatan skrip ini
  await removeReportData(PREFIX);
  const closed = await closeOpenSessions(actor, now);
  if (closed) lines.push(`${closed} shift yang belum ditutup sudah diakhiri`);
  const cancelled = await cancelStaleOrders(actor, now);
  if (cancelled) lines.push(`${cancelled} work order lampau yang tidak dijalankan sudah dibatalkan`);

  if (await ensureAfternoonShift()) lines.push('shift Siang 14.00–22.00 ditambahkan');
  if (await ensureSecondOperator()) lines.push(`akun ${SECOND_OPERATOR.email} (${RUNNING_MACHINE}) ditambahkan`);

  const shifts = await Shift.findAll({ where: { isActive: true }, order: [['startTime', 'ASC']] });
  const current = currentShift(shifts, now)
    // Di luar jam semua shift: nomornya diberi akhiran agar tidak sama dengan riwayat shift itu
    ?? { shift: shifts[0], productionDate: wibDate(now), suffix: '-S' };
  const machines = PLAN.map(([code]) => code);
  const history = await generateReportData({
    from: wibDate(now - historyDays * DAY_MS),
    days: historyDays + 1,
    machines,
    shifts: shifts.map((shift) => shift.name),
    prefix: PREFIX,
    now,
    running: [RUNNING_MACHINE],
  });
  lines.push(`${history.sessions} shift dan ${history.cycles} Shoot dalam ${historyDays} hari terakhir sampai sekarang`);
  const running = await ShiftSession.count({ where: { finishedAt: null } });
  if (running) lines.push(`${RUNNING_MACHINE} sedang menjalankan shift ${current.shift.name}`);

  const months = await fillMonthlyPlans(actor, now);
  if (months.length) lines.push(`rencana bulanan ${months.join(' dan ')} diisi`);

  await createOrders(READY, { ...current, status: 'APPROVED', at: now - DAY_MS / 4, userId: supervisor.id });
  lines.push(`work order siap dimulai: ${READY.map((row) => row.machine).join(', ')} (shift ${current.shift.name})`);
  await createOrders(TOMORROW, {
    productionDate: wibDate(now + DAY_MS), shift: shifts[0], at: now - DAY_MS / 8, userId: supervisor.id,
  });
  lines.push('work order besok: 2 menunggu persetujuan, 1 draf');
  return { lines, history, current };
}
