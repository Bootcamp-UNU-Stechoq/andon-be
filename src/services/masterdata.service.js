import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import crud from './crud.factory.js';
import { shiftsOverlap } from './shiftTime.js';
import * as userRepo from '../repositories/user.repository.js';
import * as machineRepo from '../repositories/machine.repository.js';
import * as tokenService from './token.service.js';
import * as hub from '../realtime/hub.js';
import { AppError } from '../utils/helpers.js';
import {
  Shift, Machine, Item, Abnormality, ProductionSetup, Defect, Role, User, ShiftSession,
} from '../models/index.js';
import {
  shiftSchema, machineSchema, itemSchema, abnormalitySchema, productionSetupSchema,
  defectSchema, roleSchema, userCreateSchema, userUpdateSchema,
} from '../validators/index.js';

// Delapan masterdata dari satu pola. Kode 409 di bawah sama dengan
// CONFLICT_FIELDS di halaman FE, supaya pesannya menempel ke field yang tepat.
const taken = (code, what) => ({ code, message: (value) => `${what} "${value}" sudah dipakai` });

// Rujukan (peran, mesin, item) harus ada. Dijawab 400 dengan path field, bukan
// 409 FOREIGN_KEY, supaya pesannya bisa ditampilkan di bawah field form.
const issue = (field, message) => ({ path: [field], message, code: 'custom' });

async function missingIds(Model, ids, transaction) {
  const found = await Model.count({ where: { id: ids }, transaction });
  return found !== ids.length;
}

function throwIfIssues(issues) {
  if (issues.length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Data tidak valid', issues);
}

// ---------------------------------------------------------------------------
// Shift: jam antarshift aktif tidak boleh bertumpang tindih
// ---------------------------------------------------------------------------

async function assertNoOverlap(shift, selfId, transaction) {
  if (!shift.isActive) return; // shift nonaktif tidak dianggap bentrok
  const others = await Shift.findAll({
    where: { isActive: true, ...(selfId ? { id: { [Op.ne]: selfId } } : {}) },
    transaction,
  });
  const clash = others.find((other) => shiftsOverlap(shift, other));
  if (clash) {
    throw new AppError(409, 'SHIFT_OVERLAP',
      `Jam shift bertumpang tindih dengan shift ${clash.name} (${clash.startTime}–${clash.endTime})`);
  }
}

export const shiftService = crud(Shift, {
  label: 'Shift',
  entity: 'shifts',
  schema: shiftSchema,
  searchFields: ['name'],
  unique: [{ field: 'name', ...taken('SHIFT_NAME_TAKEN', 'Nama shift') }],
  beforeCreate: (data, t) => assertNoOverlap(data, null, t),
  // data di sini sudah gabungan data lama + baru (lihat crud.factory)
  beforeUpdate: (row, data, t) => assertNoOverlap(data, row.id, t),
});

// ---------------------------------------------------------------------------
// Mesin: daftar item yang boleh diproduksi disimpan di machine_items
// ---------------------------------------------------------------------------

const presentMachine = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  line: row.line,
  itemIds: (row.items ?? []).map((item) => item.id).sort((a, b) => a - b),
  isActive: row.isActive,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

async function assertItems(data, t) {
  data.itemIds = [...new Set(data.itemIds)];
  throwIfIssues(await missingIds(Item, data.itemIds, t) ? [issue('itemIds', 'Ada item yang tidak ditemukan')] : []);
}

export const machineService = crud(Machine, {
  label: 'Mesin',
  entity: 'machines',
  schema: machineSchema,
  searchFields: ['code', 'name', 'line'],
  unique: [{ field: 'code', ...taken('MACHINE_CODE_TAKEN', 'Kode mesin') }],
  include: [{ model: Item, as: 'items', attributes: ['id'], through: { attributes: [] } }],
  present: presentMachine,
  beforeCreate: (data, t) => assertItems(data, t),
  beforeUpdate: (row, data, t) => assertItems(data, t),
  // Mesin nonaktif hilang dari papan Andon, padahal sesinya masih menerima Shoot
  beforeDeactivate: async (row, t) => {
    const open = await ShiftSession.count({ where: { machineId: row.id, finishedAt: null }, transaction: t });
    if (open > 0) throw new AppError(409, 'MACHINE_IN_USE', 'Mesin sedang menjalankan shift. Akhiri shift lebih dulu');
  },
  afterSave: (row, data, t) => machineRepo.replaceItemIds(row.id, data.itemIds, { transaction: t }),
});

export const itemService = crud(Item, {
  label: 'Item',
  entity: 'items',
  schema: itemSchema,
  searchFields: ['partNumber', 'partName'],
  unique: [{ field: 'partNumber', ...taken('ITEM_PART_NUMBER_TAKEN', 'Part number') }],
});

export const abnormalityService = crud(Abnormality, {
  label: 'Abnormality',
  entity: 'abnormalities',
  schema: abnormalitySchema,
  searchFields: ['code', 'name'],
  unique: [{ field: 'code', ...taken('ABNORMALITY_CODE_TAKEN', 'Kode abnormality') }],
});

export const productionSetupService = crud(ProductionSetup, {
  label: 'Setup produksi',
  entity: 'production-setups',
  schema: productionSetupSchema,
  searchFields: ['code', 'name'],
  unique: [{ field: 'code', ...taken('PRODUCTION_SETUP_CODE_TAKEN', 'Kode setup produksi') }],
});

export const defectService = crud(Defect, {
  label: 'Defect',
  entity: 'defects',
  schema: defectSchema,
  searchFields: ['code', 'name'],
  unique: [{ field: 'code', ...taken('DEFECT_CODE_TAKEN', 'Kode defect') }],
});

// ---------------------------------------------------------------------------
// Peran: tidak bisa dinonaktifkan selama masih dipakai pengguna aktif
// ---------------------------------------------------------------------------

export const roleService = crud(Role, {
  label: 'Peran',
  entity: 'roles',
  schema: roleSchema,
  searchFields: ['name'],
  unique: [{ field: 'name', ...taken('ROLE_NAME_TAKEN', 'Nama peran') }],
  beforeDeactivate: async (role, t) => {
    const used = await User.count({ where: { roleId: role.id, isActive: true }, transaction: t });
    if (used > 0) throw new AppError(409, 'ROLE_IN_USE', `Peran masih dipakai ${used} pengguna aktif`);
  },
});

// ---------------------------------------------------------------------------
// Pengguna: kata sandi di-hash, daftar mesin disimpan di user_machines
// ---------------------------------------------------------------------------

// Bentuk keluaran sesuai kontrak FE; passwordHash tidak pernah dikirim
const presentUser = (row) => ({
  id: row.id,
  nik: row.nik,
  name: row.name,
  email: row.email,
  roleId: row.roleId,
  machineIds: (row.machines ?? []).map((machine) => machine.id).sort((a, b) => a - b),
  isActive: row.isActive,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

async function assertReferences(data, t) {
  data.machineIds = [...new Set(data.machineIds)];
  const issues = [];
  if (!await Role.findByPk(data.roleId, { transaction: t })) issues.push(issue('roleId', 'Peran tidak ditemukan'));
  if (await missingIds(Machine, data.machineIds, t)) issues.push(issue('machineIds', 'Ada mesin yang tidak ditemukan'));
  throwIfIssues(issues);
}

async function hashPassword(data) {
  if (data.password) data.passwordHash = await bcrypt.hash(data.password, 10);
  delete data.password;
}

export const userService = crud(User, {
  label: 'Pengguna',
  entity: 'users',
  schema: userCreateSchema,
  updateSchema: userUpdateSchema,
  searchFields: ['nik', 'name', 'email'],
  filters: { roleId: (value) => ({ roleId: Number(value) || 0 }) },
  unique: [
    { field: 'nik', ...taken('USER_NIK_TAKEN', 'NIK') },
    { field: 'email', ...taken('USER_EMAIL_TAKEN', 'Email') },
  ],
  include: [{ model: Machine, as: 'machines', attributes: ['id'], through: { attributes: [] } }],
  present: presentUser,
  beforeCreate: async (data, t) => {
    await assertReferences(data, t);
    await hashPassword(data);
  },
  beforeUpdate: async (row, data, t, actor) => {
    // Admin tidak bisa mengunci dirinya sendiri di luar: selalu tersisa
    // setidaknya satu admin aktif, yaitu yang sedang melakukan perubahan
    if (actor?.sub === row.id && (!data.isActive || data.roleId !== row.roleId)) {
      throw new AppError(409, 'SELF_LOCKOUT', 'Anda tidak bisa menonaktifkan akun atau mengubah peran Anda sendiri');
    }
    await assertReferences(data, t);
    await hashPassword(data);
  },
  afterSave: async (row, data, t) => {
    await userRepo.replaceMachineIds(row.id, data.machineIds, { transaction: t });
    // Kata sandi diganti: semua sesi lama dicabut, sehingga siapa pun yang
    // memegang refresh token lama harus login dengan kata sandi baru
    if (data.passwordHash) await tokenService.revokeAllForUser(row.id, { transaction: t });
  },
  // Izin socket hanya diperiksa saat menyambung. Putuskan agar diperiksa ulang;
  // akun nonaktif ditolak, yang lain tersambung kembali dengan izin baru
  afterCommit: (row, data, changes) => {
    if (changes.some(({ field }) => ['isActive', 'roleId', 'password'].includes(field))) hub.disconnectUser(row.id);
  },
});
