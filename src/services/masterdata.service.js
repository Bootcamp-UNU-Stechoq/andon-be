import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import crud from './crud.factory.js';
import { shiftsOverlap } from './shiftTime.js';
import * as userRepo from '../repositories/user.repository.js';
import { AppError } from '../utils/helpers.js';
import {
  Shift, Machine, Item, Abnormality, ProductionSetup, Defect, Role, User,
} from '../models/index.js';
import {
  shiftSchema, machineSchema, itemSchema, abnormalitySchema, productionSetupSchema,
  defectSchema, roleSchema, userCreateSchema, userUpdateSchema,
} from '../validators/index.js';

// Delapan masterdata dari satu pola. Kode 409 di bawah sama dengan
// CONFLICT_FIELDS di halaman FE, supaya pesannya menempel ke field yang tepat.
const taken = (code, what) => ({ code, message: (value) => `${what} "${value}" sudah dipakai` });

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
  schema: shiftSchema,
  searchFields: ['name'],
  unique: [{ field: 'name', ...taken('SHIFT_NAME_TAKEN', 'Nama shift') }],
  beforeCreate: (data, t) => assertNoOverlap(data, null, t),
  // data di sini sudah gabungan data lama + baru (lihat crud.factory)
  beforeUpdate: (row, data, t) => assertNoOverlap(data, row.id, t),
});

export const machineService = crud(Machine, {
  label: 'Mesin',
  schema: machineSchema,
  searchFields: ['code', 'name', 'line'],
  unique: [{ field: 'code', ...taken('MACHINE_CODE_TAKEN', 'Kode mesin') }],
});

export const itemService = crud(Item, {
  label: 'Item',
  schema: itemSchema,
  searchFields: ['partNumber', 'partName'],
  unique: [{ field: 'partNumber', ...taken('ITEM_PART_NUMBER_TAKEN', 'Part number') }],
});

export const abnormalityService = crud(Abnormality, {
  label: 'Abnormality',
  schema: abnormalitySchema,
  searchFields: ['code', 'name'],
  unique: [{ field: 'code', ...taken('ABNORMALITY_CODE_TAKEN', 'Kode abnormality') }],
});

export const productionSetupService = crud(ProductionSetup, {
  label: 'Setup produksi',
  schema: productionSetupSchema,
  searchFields: ['code', 'name'],
  unique: [{ field: 'code', ...taken('PRODUCTION_SETUP_CODE_TAKEN', 'Kode setup produksi') }],
});

export const defectService = crud(Defect, {
  label: 'Defect',
  schema: defectSchema,
  searchFields: ['code', 'name'],
  unique: [{ field: 'code', ...taken('DEFECT_CODE_TAKEN', 'Kode defect') }],
});

// ---------------------------------------------------------------------------
// Peran: tidak bisa dinonaktifkan selama masih dipakai pengguna aktif
// ---------------------------------------------------------------------------

export const roleService = crud(Role, {
  label: 'Peran',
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
  name: row.name,
  email: row.email,
  roleId: row.roleId,
  machineIds: (row.machines ?? []).map((machine) => machine.id).sort((a, b) => a - b),
  isActive: row.isActive,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

// Peran dan mesin harus ada. Dijawab 400 dengan path field, bukan 409
// FOREIGN_KEY, supaya pesannya bisa ditampilkan di bawah field form.
async function assertReferences(data, t) {
  const role = await Role.findByPk(data.roleId, { transaction: t });
  const issues = [];
  if (!role) issues.push({ path: ['roleId'], message: 'Peran tidak ditemukan', code: 'custom' });

  const ids = [...new Set(data.machineIds)];
  const found = await Machine.count({ where: { id: ids }, transaction: t });
  if (found !== ids.length) issues.push({ path: ['machineIds'], message: 'Ada mesin yang tidak ditemukan', code: 'custom' });

  if (issues.length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Data tidak valid', issues);
  data.machineIds = ids;
}

async function hashPassword(data) {
  if (data.password) data.passwordHash = await bcrypt.hash(data.password, 10);
  delete data.password;
}

export const userService = crud(User, {
  label: 'Pengguna',
  schema: userCreateSchema,
  updateSchema: userUpdateSchema,
  searchFields: ['name', 'email'],
  filters: { roleId: (value) => ({ roleId: Number(value) || 0 }) },
  unique: [{ field: 'email', ...taken('USER_EMAIL_TAKEN', 'Email') }],
  include: [{ model: Machine, as: 'machines', attributes: ['id'], through: { attributes: [] } }],
  present: presentUser,
  beforeCreate: async (data, t) => {
    await assertReferences(data, t);
    await hashPassword(data);
  },
  beforeUpdate: async (row, data, t) => {
    await assertReferences(data, t);
    await hashPassword(data);
  },
  afterSave: (row, data, t) => userRepo.replaceMachineIds(row.id, data.machineIds, { transaction: t }),
});
