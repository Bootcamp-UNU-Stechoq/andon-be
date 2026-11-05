import { UserMachine } from '../models/index.js';

/** ID mesin yang dipegang seorang pengguna (filter baris untuk Operator). */
export async function findMachineIds(userId, { transaction } = {}) {
  const rows = await UserMachine.findAll({ where: { userId }, attributes: ['machineId'], transaction });
  return rows.map((row) => row.machineId).sort((a, b) => a - b);
}

/** Ganti seluruh daftar mesin seorang pengguna. */
export async function replaceMachineIds(userId, machineIds, { transaction } = {}) {
  await UserMachine.destroy({ where: { userId }, transaction });
  if (machineIds.length > 0) {
    await UserMachine.bulkCreate(machineIds.map((machineId) => ({ userId, machineId })), { transaction });
  }
}
